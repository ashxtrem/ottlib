package dev.ottlib.core.presentation.search

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.data.RecentSearches
import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.hidden.withoutHidden
import dev.ottlib.core.presentation.toPosterItem
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class SearchPage(
    val busy: Boolean = false,
    val paused: Boolean = false,
    val hiddenOnly: Boolean = false,
    val error: String? = null,
)

/** Null results mean "nothing typed yet". */
@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class SearchViewModel(
    private val api: OttlibApi,
    hiddenKeys: Flow<Set<String>>,
    private val recentSearches: RecentSearches,
    /** Which server and profile recents belong to (see RecentSearchScope); null while none is active. */
    private val recentScope: Flow<String?>,
) : ViewModel() {
    private val query = MutableStateFlow("")
    val text: StateFlow<String> = query.asStateFlow()
    var lastFocusedId: Long? = null

    private val window = dev.ottlib.core.presentation.CursorWindow()
    private val hidden = hiddenKeys.stateIn(viewModelScope, SharingStarted.Eagerly, emptySet())
    private var request: kotlinx.coroutines.Job? = null
    private var viewer = api.watchViewer()
    private var term = ""
    private val revisions = mutableMapOf<Long, Long>()
    private var raw = emptyList<PosterItem>()
    private var next: String? = null
    private val page = MutableStateFlow(SearchPage())
    val paging = page.asStateFlow()
    private val found = MutableStateFlow<LoadState<List<PosterItem>>?>(null)
    val results = found.asStateFlow()

    private fun publish() {
        if (term.isBlank()) return
        val visible = raw.withoutHidden(hidden.value)
        page.value = page.value.copy(hiddenOnly = visible.isEmpty() && raw.isNotEmpty())
        found.value = LoadState.Loaded(visible)
        if (visible.size < 12) loadMore()
    }

    private fun restart(value: String) {
        request?.cancel()
        viewer = api.watchViewer()
        term = value
        revisions.clear()
        raw = emptyList()
        next = null
        window.reset()
        page.value = SearchPage()
        found.value = if (term.isEmpty()) null else LoadState.Loading
        if (term.isNotEmpty()) fetch(SEARCH_DEBOUNCE_MS)
    }

    fun loadMore() {
        if (next != null && !page.value.busy && page.value.error == null && !page.value.paused) fetch()
    }

    fun retry() {
        if (page.value.busy || (page.value.error == null && !page.value.paused)) return
        window.resume()
        fetch()
    }

    private fun fetch(delayMs: Long = 0) {
        val bound = viewer
        val query = MovieQuery(search = term, limit = 60, cursor = next)
        page.value = page.value.copy(busy = true, error = null, paused = false)
        request = viewModelScope.launch {
            kotlinx.coroutines.delay(delayMs)
            try {
                if (bound != api.watchViewer()) return@launch
                val revision = api.watchedEdits.value.revision
                val response = api.movies(query, bound)
                if (bound != api.watchViewer()) return@launch
                val added = response.items.map {
                    revisions.putIfAbsent(it.id, revision)
                    it.toPosterItem { path -> api.resolve(path, bound) }.withEdits()
                }
                check(window.accept(response.nextCursor, added.withoutHidden(hidden.value).isNotEmpty())) {
                    "The server repeated a page."
                }
                next = response.nextCursor
                raw = (raw + added).distinctBy { it.id }
                page.value = SearchPage(paused = next != null && window.paused)
                publish()
                if (added.withoutHidden(hidden.value).isEmpty()) loadMore()
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Exception) {
                if (bound != api.watchViewer()) return@launch
                page.value = page.value.copy(busy = false, error = error.userMessage())
                if (raw.isEmpty()) found.value = LoadState.Failed(error.userMessage())
            }
        }
    }

    private fun PosterItem.withEdits(): PosterItem {
        val edits = api.watchedEdits.value
        if (edits.viewer != viewer) return this
        val edit = edits.byMovie[id]?.takeIf { it.revision > (revisions[id] ?: 0) } ?: return this
        return copy(watched = edit.watched, resumePositionMs = edit.resumePositionMs)
    }

    /** Recent searches for the current server and profile, newest first. */
    val recents: StateFlow<List<String>> = recentScope
        .flatMapLatest { scope -> if (scope == null) flowOf(emptyList()) else recentSearches.flow(scope) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    init {
        viewModelScope.launch {
            combine(query, recentScope, api.metadataRevision) { text, scope, revision -> Triple(text.trim(), scope, revision) }
                .distinctUntilChanged().collect { restart(it.first) }
        }
        viewModelScope.launch {
            api.watchedEdits.collect { edits ->
                if (raw.isEmpty() || edits.viewer != viewer || viewer != api.watchViewer()) return@collect
                raw = raw.map { it.withEdits() }
                publish()
            }
        }
        viewModelScope.launch {
            api.clearedProgress.collect { (bound, id) ->
                if (bound != viewer || bound != api.watchViewer() || raw.none { it.id == id }) return@collect
                revisions[id] = api.watchedEdits.value.revision
                raw = raw.map { if (it.id == id) it.copy(resumePositionMs = null) else it }
                publish()
            }
        }
        viewModelScope.launch {
            api.removedFiles.collect { (bound, id) ->
                if (bound != viewer || bound != api.watchViewer() || term.isEmpty()) return@collect
                val index = raw.indexOfFirst { it.id == id }
                if (index >= 0) {
                    val visibleIndex = raw.take(index).withoutHidden(hidden.value).size
                    raw = raw.filterNot { it.id == id }
                    if (lastFocusedId == id) {
                        val visible = raw.withoutHidden(hidden.value)
                        lastFocusedId = visible.getOrNull(visibleIndex)?.id ?: visible.lastOrNull()?.id
                    }
                    publish()
                }
                if (page.value.busy) { request?.cancel(); fetch() }
            }
        }
        viewModelScope.launch { hidden.collect { if (raw.isNotEmpty()) publish() } }
        // A query counts as a search once it has stayed put for a while after the results debounce.
        viewModelScope.launch {
            query
                .map { it.trim() }
                .debounce(SEARCH_DEBOUNCE_MS + SAVE_HOLD_MS)
                .filter { it.length >= MIN_SAVED_LENGTH }
                .collect { term -> recentScope.first()?.let { recentSearches.add(it, term) } }
        }
    }

    fun onTextChange(value: String) {
        if (query.value.trim() != value.trim()) request?.cancel()
        query.value = value
        lastFocusedId = null
    }

    /** Runs a recent search again by putting it in the box. */
    fun useRecent(term: String) = onTextChange(term)

    fun removeRecent(term: String) {
        viewModelScope.launch { recentScope.first()?.let { recentSearches.remove(it, term) } }
    }

    private companion object {
        const val SEARCH_DEBOUNCE_MS = 350L
        const val SAVE_HOLD_MS = 1500L
        const val MIN_SAVED_LENGTH = 2
    }
}
