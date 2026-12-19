package dev.ottlib.core.presentation.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.Movie
import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.hidden.withoutHidden
import dev.ottlib.core.presentation.sync.LibrarySync
import dev.ottlib.core.presentation.sync.SyncOutcome
import dev.ottlib.core.presentation.toPosterItem
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job

data class HomeRow(val key: String, val title: String, val items: List<PosterItem>)

/** Which poster had focus, so returning from a movie puts focus back where the user was. */
data class FocusTarget(val rowKey: String, val itemId: Long)

class HomeViewModel(private val api: OttlibApi, sync: LibrarySync, hiddenKeys: Flow<Set<String>> = flowOf(emptySet())) : ViewModel() {
    private val state = MutableStateFlow<LoadState<List<HomeRow>>>(LoadState.Loading)
    /** [state] minus titles hidden on this device; a row left empty disappears. */
    val rows: StateFlow<LoadState<List<HomeRow>>> = combine(state, hiddenKeys) { current, hidden ->
        if (current !is LoadState.Loaded || hidden.isEmpty()) current
        else LoadState.Loaded(current.value.map { it.copy(items = it.items.withoutHidden(hidden)) }.filter { it.items.isNotEmpty() })
    }.stateIn(viewModelScope, SharingStarted.Eagerly, state.value)

    /** The first Continue watching title, else the first unwatched one, from the hidden-filtered [rows]; null when there are none. */
    private val picked: Flow<Pair<PosterItem, Boolean>?> = rows.map { current ->
        val loaded = (current as? LoadState.Loaded)?.value.orEmpty()
        loaded.firstOrNull { it.key == CONTINUE_KEY }?.items?.firstOrNull()?.let { it to true }
            ?: loaded.firstOrNull { it.key == UNWATCHED_KEY }?.items?.firstOrNull()?.let { it to false }
    }
    /** The picked title's full movie; fetched once per id (a refresh that keeps the same pick does not refetch). */
    private val pickedMovie: Flow<Movie?> = picked.map { it?.first?.id }.distinctUntilChanged().transformLatest { id ->
        emit(null)
        if (id != null) emit(try { api.movie(id) } catch (error: CancellationException) { throw error } catch (_: Exception) { null })
    }
    val hero: StateFlow<HeroItem?> = combine(picked, pickedMovie) { pick, movie -> pick?.let { (item, fromContinue) -> heroOf(item, fromContinue, movie, api::resolve) } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    var lastFocus: FocusTarget? = null
    private var resumedOnce = false
    private var loading: Job? = null
    private var loadedViewer: WatchViewer? = null
    private var loadedRevision = 0L

    init {
        load()
        viewModelScope.launch { api.libraryRevision.collect { if (it > 0) load() } }
        viewModelScope.launch {
            api.watchedEdits.collect { edits ->
                if (edits.viewer != loadedViewer || loadedViewer != api.watchViewer() || edits.revision <= loadedRevision) return@collect
                state.update { current ->
                    if (current !is LoadState.Loaded) current else LoadState.Loaded(current.value.map { row ->
                        row.copy(items = row.items.mapNotNull { item ->
                            val change = edits.byMovie[item.id]?.takeIf { it.revision > loadedRevision } ?: return@mapNotNull item
                            if (change.watched && (row.key == CONTINUE_KEY || row.key == UNWATCHED_KEY)) return@mapNotNull null
                            item.copy(watched = change.watched, resumePositionMs = if (change.watched) null else item.resumePositionMs)
                        })
                    }.filter { it.items.isNotEmpty() })
                }
            }
        }
        // A finished sync may have added titles: show them without the viewer having to leave and come back.
        viewModelScope.launch { sync.outcomes.collect { if (it is SyncOutcome.Done) load() } }
    }

    fun load() {
        loading?.cancel()
        loading = viewModelScope.launch {
            if (state.value !is LoadState.Loaded) state.value = LoadState.Loading
            val viewer = api.watchViewer()
            val revision = api.watchedEdits.value.revision
            state.value = try {
                val rows = buildRows()
                loadedViewer = viewer
                loadedRevision = revision
                LoadState.Loaded(rows)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                LoadState.Failed(error.userMessage())
            }
        }
    }

    /** Refresh all rows so watched ticks and the Unwatched row agree with playback. */
    fun onResume() {
        if (!resumedOnce) { resumedOnce = true; return }
        load()
    }

    private suspend fun continueWatchingRow() = HomeRow(CONTINUE_KEY, "Continue watching", api.continueWatching(20).map { it.toPosterItem(api::resolve).let { poster -> if (it.resumePositionMs == 0L) poster.copy(badge = if (it.nextUp == "episode") "Next episode" else "Up next", resumePositionMs = null) else poster } })

    private suspend fun buildRows(): List<HomeRow> = coroutineScope {
        val resolve: (String?) -> String? = api::resolve
        val continueWatching = async { continueWatchingRow() }
        val recent = async { api.movies(MovieQuery(sort = MovieSort.Added, limit = 30)) }
        val unwatched = async { api.movies(MovieQuery(sort = MovieSort.Added, watched = false, limit = 30)) }
        val shelves = async { runCatching { api.shelves() }.getOrDefault(emptyList()) }
        val genres = async { runCatching { api.filterOptions().genres }.getOrDefault(emptyList()) }

        val shelfRows = shelves.await().filter { it.movieCount > 0 }.map { summary ->
            async { runCatching { api.shelf(summary.id) }.getOrNull()?.let { shelf -> HomeRow("shelf-${shelf.id}", shelf.name, shelf.movies.filterNot { it.missing }.map { it.toPosterItem(resolve) }) } }
        }
        val genreRows = homeGenres(genres.await()).map { genre ->
            async { runCatching { api.movies(MovieQuery(genre = genre, sort = MovieSort.Added, limit = 24)) }.getOrNull()?.let { page -> HomeRow("genre-$genre", genre, page.items.map { it.toPosterItem(resolve) }) } }
        }

        listOfNotNull(
            continueWatching.await(),
            HomeRow("recent", "Recently added", recent.await().items.map { it.toPosterItem(resolve) }),
            HomeRow(UNWATCHED_KEY, "Unwatched", unwatched.await().items.map { it.toPosterItem(resolve) }),
        ).plus(shelfRows.awaitAll().filterNotNull()).plus(genreRows.awaitAll().filterNotNull()).filter { it.items.isNotEmpty() }
    }

    companion object {
        const val CONTINUE_KEY = "continue"
        const val UNWATCHED_KEY = "unwatched"
        private val preferredGenres = listOf("Action", "Comedy", "Drama", "Thriller", "Science Fiction", "Animation", "Crime", "Horror", "Romance", "Adventure")

        /** A handful of familiar genre rows, falling back to whatever genres the library has. */
        fun homeGenres(available: List<String>, count: Int = 6): List<String> =
            (preferredGenres.filter { it in available } + available.sorted()).distinct().take(count)
    }
}
