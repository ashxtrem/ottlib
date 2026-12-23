package dev.ottlib.core.presentation.library

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchChanges
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.hidden.withoutHidden
import dev.ottlib.core.presentation.sync.LibrarySync
import dev.ottlib.core.presentation.sync.SyncOutcome
import dev.ottlib.core.presentation.toPosterItem
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LibraryFilters(
    val sort: MovieSort = MovieSort.Title,
    val watched: Boolean? = null,
    val genre: String? = null,
    val mediaType: String? = null,
    val actor: String? = null,
    val collectionId: Long? = null,
)

data class LibraryUiState(
    val filters: LibraryFilters = LibraryFilters(),
    val items: List<PosterItem> = emptyList(),
    val total: Int? = null,
    val loading: Boolean = true,
    val error: String? = null,
    val nextCursor: String? = null,
    val paused: Boolean = false,
    val genres: List<String> = emptyList(),
)

/** The full library as a filterable, cursor-paged grid (same query parameters as the web library). */
class LibraryViewModel(
    private val api: OttlibApi,
    sync: LibrarySync,
    hiddenKeys: Flow<Set<String>> = flowOf(emptySet()),
    private val preset: LibraryPreset? = null,
    viewerChanges: Flow<WatchViewer?> = emptyFlow(),
) : ViewModel() {
    private val state = MutableStateFlow(LibraryUiState(filters = preset?.applyTo(LibraryFilters()) ?: LibraryFilters()))
    private val hidden = hiddenKeys.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())
    /** [state] minus titles hidden on this device; paging still follows the unfiltered [state]. */
    val uiState: StateFlow<LibraryUiState> = combine(state, hidden) { current, hidden -> current.copy(items = current.items.withoutHidden(hidden)) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, state.value)
    private val window = dev.ottlib.core.presentation.CursorWindow()
    private var page: Job? = null
    private var recount: Job? = null
    private var viewer = api.watchViewer()
    private var firstPageRevision = 0L
    private val requestRevisions = mutableMapOf<Long, Long>()
    /** Restores focus to the same poster after returning from a movie. */
    var lastFocusedId: Long? = null
    /** The suggestion whose details were opened from this grid, so TV focus can go back to its card. */
    var openedSuggestion: String? = null

    init {
        loadGenres()
        reload()
        // A page that is mostly hidden would leave nothing to focus on to trigger the next one.
        viewModelScope.launch { uiState.collect { if (it.items.size < MIN_VISIBLE_ITEMS && it.nextCursor != null && !it.loading) loadMore() } }
        viewModelScope.launch {
            api.metadataRevision.collect { if (it > 0) { loadGenres(); reload() } }
        }
        viewModelScope.launch {
            api.watchedEdits.collect { edits ->
                if (edits.viewer != viewer || viewer != api.watchViewer()) return@collect
                if (state.value.filters.watched != null && edits.revision > firstPageRevision) {
                    reload()
                } else {
                    state.update { current ->
                        current.copy(items = current.items.map { poster ->
                            poster.withEdits(edits, requestRevisions.getValue(poster.id))
                        })
                    }
                }
            }
        }
        viewModelScope.launch {
            viewerChanges.collect { active ->
                if (active == viewer) return@collect
                lastFocusedId = null
                state.update { it.copy(genres = emptyList()) }
                reload()
                loadGenres()
            }
        }
        viewModelScope.launch {
            api.clearedProgress.collect { (bound, id) ->
                if (bound != viewer || bound != api.watchViewer()) return@collect
                requestRevisions[id] = api.watchedEdits.value.revision
                state.update { current ->
                    current.copy(items = current.items.map { if (it.id == id) it.copy(resumePositionMs = null) else it })
                }
            }
        }
        viewModelScope.launch {
            api.removedFiles.collect { (bound, id) ->
                if (bound == viewer && bound == api.watchViewer()) removeCopy(id)
            }
        }
        // A finished sync may have added titles (and genres): refresh the grid and the genre choices.
        viewModelScope.launch {
            sync.outcomes.collect {
                if (it is SyncOutcome.Done) {
                    loadGenres()
                    reload()
                }
            }
        }
    }

    private fun removeCopy(id: Long) {
        val current = state.value
        recount?.cancel()
        val visible = current.items.withoutHidden(hidden.value)
        val index = visible.indexOfFirst { it.id == id }
        if (lastFocusedId == id) {
            lastFocusedId = visible.getOrNull(index + 1)?.id ?: visible.getOrNull(index - 1)?.id
        }
        val remaining = current.items.filterNot { it.id == id }
        val loaded = remaining.size != current.items.size
        requestRevisions.remove(id)
        state.value = current.copy(
            items = remaining,
            total = if (loaded) current.total?.let { (it - 1).coerceAtLeast(0) } else current.total,
        )
        if (current.loading) {
            // A stale page may still contain the removed file. Reissue that page with the same keyset cursor.
            page?.cancel()
            fetch(current.nextCursor)
        } else if (!loaded && current.nextCursor != null) {
            // An unloaded candidate may or may not have matched this particular grid's filters.
            val bound = viewer
            recount = viewModelScope.launch {
                try {
                    val count = api.movies(current.filters.query(null).copy(limit = 1), bound).total
                    if (bound == api.watchViewer()) state.update { it.copy(total = count) }
                } catch (error: CancellationException) { throw error }
                catch (_: Exception) { state.update { it.copy(total = null) } }
            }
        }
    }

    private fun loadGenres() {
        val requestedViewer = api.watchViewer()
        viewModelScope.launch {
            runCatching { api.filterOptions(requestedViewer).genres }.onSuccess { genres ->
                if (requestedViewer == api.watchViewer()) state.update { it.copy(genres = genres) }
            }
        }
    }

    fun setFilters(filters: LibraryFilters) {
        val applied = preset?.applyTo(filters) ?: filters
        if (applied == state.value.filters) return
        state.update { it.copy(filters = applied) }
        lastFocusedId = null
        reload()
    }

    fun reload() {
        recount?.cancel()
        window.reset()
        page?.cancel()
        viewer = api.watchViewer()
        requestRevisions.clear()
        state.update { it.copy(items = emptyList(), total = null, nextCursor = null, error = null, paused = false) }
        fetch(cursor = null)
    }

    /** Called as focus nears the end of the loaded items. */
    fun loadMore() {
        val current = state.value
        if (current.loading || current.error != null || current.paused || current.nextCursor == null) return
        if (viewer == api.watchViewer()) fetch(current.nextCursor) else reload()
    }

    fun retry() {
        val current = state.value
        if (current.loading || (current.error == null && !current.paused)) return
        window.resume()
        if (viewer == api.watchViewer()) fetch(current.nextCursor) else reload()
    }

    private fun LibraryFilters.query(cursor: String?) = MovieQuery(
            watched = watched,
            genre = genre,
            mediaType = mediaType,
            sort = sort,
            limit = PAGE_SIZE,
            cursor = cursor,
            actor = actor,
            collection = collectionId,
        )

    private fun fetch(cursor: String?) {
        state.update { it.copy(loading = true, error = null, paused = false) }
        val filters = state.value.filters
        val requestedViewer = viewer
        val query = filters.query(cursor)
        page = viewModelScope.launch {
            val revision = api.watchedEdits.value.revision
            if (cursor == null) firstPageRevision = revision
            try {
                val result = api.movies(query, requestedViewer)
                if (requestedViewer != api.watchViewer()) return@launch
                val hasVisibleItems = result.items.any { dev.ottlib.core.model.hideKeyOf(it.id, it.showKey) !in hidden.value }
                check(window.accept(result.nextCursor, hasVisibleItems)) { "The server repeated a page. Retry to refresh it." }
                val edits = api.watchedEdits.value.takeIf { it.viewer == requestedViewer }
                val posters = result.items.map { item ->
                    requestRevisions[item.id] = revision
                    item.toPosterItem { path -> api.resolve(path, requestedViewer) }
                        .withEdits(edits, revision)
                }
                state.update { it.copy(items = (it.items + posters).distinctBy { item -> item.id }, total = result.total, paused = window.paused && result.nextCursor != null, nextCursor = result.nextCursor, loading = false) }
                if (!hasVisibleItems) loadMore()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (requestedViewer == api.watchViewer()) state.update { it.copy(loading = false, error = error.userMessage()) }
            }
        }
    }

    private fun PosterItem.withEdits(edits: WatchChanges?, revision: Long): PosterItem {
        val change = edits?.byMovie?.get(id)?.takeIf { it.revision > revision } ?: return this
        return copy(watched = change.watched, resumePositionMs = change.resumePositionMs)
    }

    companion object {
        const val PAGE_SIZE = 48
        private const val MIN_VISIBLE_ITEMS = 12
    }
}
