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
import kotlinx.coroutines.sync.withPermit

data class HomeRow(val key: String, val title: String, val items: List<PosterItem>)

/** Which poster had focus, so returning from a movie puts focus back where the user was. */
data class FocusTarget(val rowKey: String, val itemId: Long, val rowIndex: Int = 0, val itemIndex: Int = 0)

private data class HomeRows(
    val viewer: WatchViewer?,
    val load: LoadState<List<HomeRow>> = LoadState.Loading,
    val revision: Long = 0,
    val continueReady: Boolean = false,
)

private data class HeroKey(val viewer: WatchViewer, val id: Long)

private data class HeroPick(val key: HeroKey, val item: PosterItem, val fromContinue: Boolean)

class HomeViewModel(
    private val api: OttlibApi,
    sync: LibrarySync,
    hiddenKeys: Flow<Set<String>> = flowOf(emptySet()),
    viewerChanges: Flow<WatchViewer?> = emptyFlow(),
    pickedHero: Boolean = true,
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
        if (!current.continueReady) return@map null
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
    }.stateIn(viewModelScope, if (pickedHero) SharingStarted.Eagerly else SharingStarted.Lazily, null)

    private val artSlots = kotlinx.coroutines.sync.Semaphore(2)
    private val backdrops = linkedMapOf<Long, String?>()

    /** Called only while a wide card is composed. Older list summaries have portrait art only. */
    suspend fun backdrop(id: Long): String? {
        val viewer = state.value.viewer ?: return null
        if (viewer != api.watchViewer()) return null
        if (backdrops.containsKey(id)) return backdrops[id]
        kotlinx.coroutines.delay(320)
        return artSlots.withPermit {
            if (viewer != api.watchViewer()) return@withPermit null
            try {
                val path = api.movie(id, viewer).backdropUrl
                if (viewer != api.watchViewer()) return@withPermit null
                val url = api.resolve(path, viewer)
                if (backdrops.size >= 24) backdrops.remove(backdrops.keys.first())
                backdrops[id] = url
                url
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { null }
        }
    }

    private val errors = MutableStateFlow<Map<String, String>>(emptyMap())
    val rowErrors: StateFlow<Map<String, String>> = errors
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
            backdrops.clear()
            lastFocus = null
            state.value = HomeRows(viewer)
        } else if (state.value.load !is LoadState.Loaded) {
            state.value = HomeRows(viewer)
        }
        errors.value = emptyMap()
        loading = viewModelScope.launch {
            if (viewer == null) {
                state.value = HomeRows(null, LoadState.Failed("No Ottlib server selected"))
                return@launch
            }
            val old = (state.value.load as? LoadState.Loaded)?.value.orEmpty()
            val rows = old.associateByTo(linkedMapOf()) { it.key }
            var continueReady = state.value.continueReady
            val revision = api.watchedEdits.value.revision
            loadHomeRows(api, viewer, old, onError = { title, message ->
                if (title == "Continue watching") continueReady = true
                if (viewer == api.watchViewer()) errors.update { it + (title to message) }
            }) { order, row, done ->
                if (viewer != api.watchViewer()) return@loadHomeRows
                if (row?.key == CONTINUE_KEY) continueReady = true
                if (row != null) rows[row.key] = row
                val ordered = (if (done) order else (order + rows.keys).distinct())
                    .mapNotNull(rows::get).filter { it.items.isNotEmpty() }
                if (ordered.isNotEmpty() || done) {
                    state.value = HomeRows(viewer, LoadState.Loaded(ordered), revision, continueReady || done).withEdits(api.watchedEdits.value)
                }
            }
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

    companion object {
        const val CONTINUE_KEY = "continue"
        const val UNWATCHED_KEY = "unwatched"
        private val preferredGenres = listOf("Action", "Comedy", "Drama", "Thriller", "Science Fiction", "Animation", "Crime", "Horror", "Romance", "Adventure")

        /** A handful of familiar genre rows, falling back to whatever genres the library has. */
        fun homeGenres(available: List<String>, count: Int = 6): List<String> =
            (preferredGenres.filter { it in available } + available.sorted()).distinct().take(count)
    }
}
