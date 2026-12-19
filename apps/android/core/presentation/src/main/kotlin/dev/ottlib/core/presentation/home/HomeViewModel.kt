package dev.ottlib.core.presentation.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.Movie
import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchChanges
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
import kotlinx.coroutines.flow.emptyFlow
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

private data class HomeRows(
    val viewer: WatchViewer?,
    val load: LoadState<List<HomeRow>> = LoadState.Loading,
    val revision: Long = 0,
)

private data class HeroKey(val viewer: WatchViewer, val id: Long)

private data class HeroPick(val key: HeroKey, val item: PosterItem, val fromContinue: Boolean)

class HomeViewModel(
    private val api: OttlibApi,
    sync: LibrarySync,
    hiddenKeys: Flow<Set<String>> = flowOf(emptySet()),
    viewerChanges: Flow<WatchViewer?> = emptyFlow(),
) : ViewModel() {
    private val state = MutableStateFlow(HomeRows(api.watchViewer()))
    private val visible = combine(state, hiddenKeys) { current, hidden ->
        val load = current.load
        if (load !is LoadState.Loaded || hidden.isEmpty()) current
        else current.copy(load = LoadState.Loaded(load.value.map { it.copy(items = it.items.withoutHidden(hidden)) }.filter { it.items.isNotEmpty() }))
    }

    val rows: StateFlow<LoadState<List<HomeRow>>> = visible.map { it.load }
        .stateIn(viewModelScope, SharingStarted.Eagerly, state.value.load)

    /** The first visible Continue watching title, else the first visible unwatched one. */
    private val picked: Flow<HeroPick?> = visible.map { current ->
        val viewer = current.viewer ?: return@map null
        val loaded = (current.load as? LoadState.Loaded)?.value.orEmpty()
        loaded.firstOrNull { it.key == CONTINUE_KEY }?.items?.firstOrNull()?.let { HeroPick(HeroKey(viewer, it.id), it, true) }
            ?: loaded.firstOrNull { it.key == UNWATCHED_KEY }?.items?.firstOrNull()?.let { HeroPick(HeroKey(viewer, it.id), it, false) }
    }

    private val pickedMovie: Flow<Pair<HeroKey, Movie>?> = picked.map { it?.key }.distinctUntilChanged().transformLatest { key ->
        emit(null)
        if (key != null) {
            val movie = try {
                api.movie(key.id, key.viewer)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                return@transformLatest
            }
            if (key.viewer == api.watchViewer()) emit(key to movie)
        }
    }

    val hero: StateFlow<HeroItem?> = combine(picked, pickedMovie) { pick, detail ->
        pick?.takeIf { it.key.viewer == api.watchViewer() }?.let {
            val movie = detail?.takeIf { result -> result.first == it.key }?.second
            heroOf(it.item, it.fromContinue, movie) { path -> api.resolve(path, it.key.viewer) }
        }
    }.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    var lastFocus: FocusTarget? = null
    private var resumedOnce = false
    private var loading: Job? = null

    init {
        load()
        viewModelScope.launch { api.libraryRevision.collect { if (it > 0) load() } }
        viewModelScope.launch {
            api.watchedEdits.collect { edits ->
                state.update { current -> if (current.viewer == api.watchViewer()) current.withEdits(edits) else current }
            }
        }
        viewModelScope.launch {
            viewerChanges.collect {
                if (api.watchViewer() != state.value.viewer) load()
            }
        }
        // A finished sync may have added titles: show them without the viewer having to leave and come back.
        viewModelScope.launch { sync.outcomes.collect { if (it is SyncOutcome.Done) load() } }
    }

    fun load() {
        loading?.cancel()
        val viewer = api.watchViewer()
        if (viewer != state.value.viewer) {
            lastFocus = null
            state.value = HomeRows(viewer)
        } else if (state.value.load !is LoadState.Loaded) {
            state.value = HomeRows(viewer)
        }
        loading = viewModelScope.launch {
            val revision = api.watchedEdits.value.revision
            val result = try {
                val selected = checkNotNull(viewer) { "No Ottlib server selected" }
                val rows = buildRows(selected)
                HomeRows(viewer, LoadState.Loaded(rows), revision).withEdits(api.watchedEdits.value)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (viewer != api.watchViewer()) return@launch
                HomeRows(viewer, LoadState.Failed(error.userMessage()))
            }
            if (viewer == api.watchViewer()) state.value = result
        }
    }

    /** Refresh all rows so watched ticks and the Unwatched row agree with playback. */
    fun onResume() {
        if (!resumedOnce) { resumedOnce = true; return }
        load()
    }

    private fun HomeRows.withEdits(edits: WatchChanges): HomeRows {
        val loaded = load as? LoadState.Loaded ?: return this
        if (viewer != edits.viewer || edits.revision <= revision) return this
        val rows = loaded.value.map { row ->
            row.copy(items = row.items.mapNotNull { item ->
                val change = edits.byMovie[item.id]?.takeIf { it.revision > revision } ?: return@mapNotNull item
                if (change.watched && row.key == UNWATCHED_KEY) return@mapNotNull null
                if (change.watched && change.resumePositionMs == null && row.key == CONTINUE_KEY) return@mapNotNull null
                item.copy(watched = change.watched, resumePositionMs = change.resumePositionMs)
            })
        }.filter { it.items.isNotEmpty() }
        return copy(load = LoadState.Loaded(rows), revision = edits.revision)
    }

    private suspend fun buildRows(viewer: WatchViewer): List<HomeRow> = coroutineScope {
        val resolve: (String?) -> String? = { api.resolve(it, viewer) }
        val continueWatching = async {
            val items = api.continueWatching(20, viewer).map { item ->
                val poster = item.toPosterItem(resolve)
                if (item.resumePositionMs == 0L) {
                    poster.copy(badge = if (item.nextUp == "episode") "Next episode" else "Up next", resumePositionMs = null)
                } else poster
            }
            HomeRow(CONTINUE_KEY, "Continue watching", items)
        }
        val recent = async { api.movies(MovieQuery(sort = MovieSort.Added, limit = 30), viewer) }
        val unwatched = async { api.movies(MovieQuery(sort = MovieSort.Added, watched = false, limit = 30), viewer) }
        val shelves = async { runCatching { api.shelves(viewer) }.getOrDefault(emptyList()) }
        val genres = async { runCatching { api.filterOptions(viewer).genres }.getOrDefault(emptyList()) }

        val shelfRows = shelves.await().filter { it.movieCount > 0 }.map { summary ->
            async { runCatching { api.shelf(summary.id, viewer) }.getOrNull()?.let { shelf -> HomeRow("shelf-${shelf.id}", shelf.name, shelf.movies.filterNot { it.missing }.map { it.toPosterItem(resolve) }) } }
        }
        val genreRows = homeGenres(genres.await()).map { genre ->
            async { runCatching { api.movies(MovieQuery(genre = genre, sort = MovieSort.Added, limit = 24), viewer) }.getOrNull()?.let { page -> HomeRow("genre-$genre", genre, page.items.map { it.toPosterItem(resolve) }) } }
        }

        listOf(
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
