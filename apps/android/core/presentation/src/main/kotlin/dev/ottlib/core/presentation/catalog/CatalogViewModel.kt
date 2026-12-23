package dev.ottlib.core.presentation.catalog

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.data.current
import dev.ottlib.core.model.*
import dev.ottlib.core.network.*
import dev.ottlib.core.presentation.AppContainer
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collectLatest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString

data class Section(val id: String, val title: String, val path: String, val query: Map<String, String?> = emptyMap())

data class BrowseOptions(
    val rules: FilterRules = FilterRules(), val sort: String = "title", val seek: String? = null,
    val text: String = "", val filterId: String? = null,
) {
    fun sections(screen: String): List<Section> {
        val fields = rules.parameters() + mapOf("sort" to sort, "seek" to seek)
        if (screen == "search") {
            if (text.isBlank()) return emptyList()
            val search = fields + ("q" to text.trim())
            return listOf(Section("suggest", "Suggestions", "search/suggest", search)) +
                listOf("title", "episode", "actor", "director", "collection").map {
                    Section(it, it.replaceFirstChar(Char::uppercase) + "s", "search", search + ("group" to it))
                }
        }
        return listOf(Section(screen, when (screen) {
            "list" -> "My List"
            "movie" -> "Movies"
            "series" -> "Series"
            else -> "Library"
        }, if (screen == "list") "profiles/current/list" else "catalog", fields))
    }
}

class CatalogViewModel(
    private val app: AppContainer, val session: CatalogSession, val screen: String,
    private val key: String? = null,
    private val preferredSeason: Int? = null,
    private val preferredSeasonId: String? = null,
    val playingEpisode: Int? = null,
) : ViewModel() {
    private val api = app.api.catalog
    private val viewer = session.viewer
    private val hiddenTitles = app.hiddenTitles.bind(session.hiddenScope)
    private val recentsKey = session.scope
    private var epoch = 0
    private val jobs = mutableMapOf<String, Job>()
    private val appendConflict = mutableSetOf<String>()
    private val appending = mutableSetOf<String>()
    private val presets = mutableMapOf<String?, BrowseOptions>()
    var options by mutableStateOf(BrowseOptions(FilterRules(kind = screen.takeIf { it == "movie" || it == "series" })))
        private set
    var sections by mutableStateOf(emptyList<Section>())
        private set
    val pages = mutableStateMapOf<String, BrowsePage>()
    val errors = mutableStateMapOf<String, String>()
    val loading = mutableStateMapOf<String, Boolean>()
    var detail by mutableStateOf<TitleDetail?>(null)
    var selected by mutableStateOf<Season?>(null)
    var prefs by mutableStateOf<CatalogPreferences?>(null)
    var filters by mutableStateOf(emptyList<SavedFilter>())
    var recents by mutableStateOf(emptyList<String>())
    var hidden by mutableStateOf<Set<String>?>(null)
    var cached by mutableStateOf<Long?>(null)
    var lastRefresh by mutableLongStateOf(0)
    var undo by mutableStateOf<Pair<String, Boolean>?>(null)
    var busy by mutableStateOf(false)
    var message by mutableStateOf<String?>(null)
    var anchor by mutableStateOf<Pair<String, String>?>(null)
    var anchorIndex = 0
    var anchorRow = 0
    /** The suggestion whose details were opened from this title, so TV focus can go back to its card. */
    var openedSuggestion: String? = null
    private var previewKey by mutableStateOf<Pair<String, String>?>(null)

    fun preview(rowId: String, itemKey: String) {
        previewKey = rowId to itemKey
    }

    /** Resolve against current visibility and keep the source row for playback intent. */
    fun featured(visible: (String) -> List<BrowseItem> = this::visible): Pair<String, BrowseItem>? {
        previewKey?.let { (row, key) ->
            if (sections.any { it.id == row }) {
                visible(row).find { it.key == key }?.let { return row to it }
            }
        }
        return sections.firstNotNullOfOrNull { row ->
            visible(row.id).firstOrNull()?.let { row.id to it }
        }
    }

    private var observedRevision = app.api.libraryRevision.value
    private var cacheRevision = session.capabilities.catalogueRevision
    private var cacheWritesAllowed = true
    val live get() = cached == null && session.scope == app.catalogSession.value?.scope && viewer == app.api.watchViewer()

    init {
        if (!session.protectedMedia) viewModelScope.launch { app.recentSearches.flow(recentsKey).collect { recents = it } }
        viewModelScope.launch {
            hiddenTitles.titles.collect { titles ->
                hidden = titles.flatMap { listOf(it.key, "m:${it.id}") }.toSet()
            }
        }
        refresh()
        viewModelScope.launch { app.librarySync.outcomes.collect { invalidate() } }
        viewModelScope.launch { app.api.progressAccepted.collect { if (it == viewer) invalidate() } }
        viewModelScope.launch {
            var revision = session.capabilities.catalogueRevision
            app.catalogSession.collect { latest ->
                if (latest?.scope == session.scope && latest.viewer == viewer && latest.capabilities.catalogueRevision != revision) {
                    revision = latest.capabilities.catalogueRevision
                    invalidate()
                }
            }
        }
        viewModelScope.launch {
            app.api.libraryRevision.collect {
                if (observedRevision != it) {
                    cacheWritesAllowed = false
                    observedRevision = it
                    invalidate()
                }
            }
        }
    }

    private var resumed = false
    private var hasResumed = false
    private var invalidated = false
    private var refreshJob: Job? = null

    fun resume() {
        resumed = true
        if (hasResumed || invalidated) invalidate()
        hasResumed = true
    }

    fun pause() {
        resumed = false
        refreshJob?.cancel()
    }

    private fun invalidate() {
        invalidated = true
        if (!resumed) return
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            delay(180)
            if (resumed && invalidated && session.scope == app.catalogSession.value?.scope) refresh()
        }
    }

    fun visible(id: String): List<BrowseItem> {
        val excluded = hidden ?: return emptyList()
        return pages[id]?.items.orEmpty().filterNot {
            "m:${it.movieId}" in excluded || it.key in excluded || it.seriesId in excluded || it.showKey in excluded
        }
    }

    fun change(value: BrowseOptions) {
        if (value == options) return
        options = value
        anchor = null
        previewKey = null
        refresh(reset = true)
    }

    fun switchKind(kind: String?) {
        presets[options.rules.kind] = options
        change(presets[kind] ?: BrowseOptions(FilterRules(kind = kind)))
    }

    private fun launchTask(id: String, block: suspend () -> Unit) {
        val ticket = epoch
        jobs[id]?.cancel()
        errors.remove(id)
        loading[id] = true
        jobs[id] = viewModelScope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (ticket == epoch) {
                    if (e is ApiException && e.statusCode == 409 && pages[id]?.nextCursor != null) {
                        appending.remove(id)
                        if (appendConflict.add(id)) refresh() else errors[id] = "The library changed"
                    } else errors[id] = "Could not load this section"
                }
            } finally { if (ticket == epoch && isActive) loading.remove(id) }
        }
    }

    private suspend inline fun <reified T> summary(name: String, crossinline request: suspend () -> T): T {
        val cache = app.catalogSession.value?.takeIf {
            it.viewer == viewer && it.scope == session.scope && it.cacheAllowed && !it.protectedMedia &&
                app.connection.serverInfo.value?.authRequired == false && app.profileSession.state.value.current?.hasPin == false
        }
        val scope = session.scope + cache?.capabilities?.catalogueRevision + "/" + name
        if (cache != null && cacheRevision != cache.capabilities.catalogueRevision) {
            cacheRevision = cache.capabilities.catalogueRevision
            cacheWritesAllowed = true
        }
        val result = try { request() }
        catch (e: java.io.IOException) {
            if (!cacheWritesAllowed || cache == null || e is ApiException || cache != app.catalogSession.value) throw e
            val pair = app.summaries.get(scope) ?: throw e
            currentCoroutineContext().ensureActive()
            cached = pair.first
            return OttlibJson.decodeFromString(pair.second)
        }
        currentCoroutineContext().ensureActive()
        lastRefresh = System.currentTimeMillis()
        val revision = when (result) {
            is HomeFeed -> result.revision
            is TitleDetail -> result.revision
            is BrowsePage -> result.revision
            else -> null
        }
        if (cacheWritesAllowed && cache != null && cache.capabilities.catalogueRevision == revision && cache == app.catalogSession.value) viewModelScope.launch(Dispatchers.IO) {
            runCatching { app.summaries.put(scope, OttlibJson.encodeToString(result)) }
        }
        return result
    }

    fun refresh(reset: Boolean = false) {
        invalidated = false
        epoch++
        jobs.values.toList().forEach { it.cancel() }
        jobs.clear()
        errors.clear()
        loading.clear()
        if (reset) pages.clear()
        if (screen == "home") {
            launchTask("home") {
                val home = summary<HomeFeed>("home") { api.home(viewer) }
                val retained = home.rows.mapTo(hashSetOf()) { it.id }
                pages.keys.toList().filterNot { it in retained }.forEach { pages.remove(it) }
                sections = home.rows.map { Section(it.id, it.title, "home/rows/${it.id}") }
                home.rows.forEach { row ->
                    val page = row.page
                    val previous = pages[row.id]
                    if (previous != null && (page == null || previous.items.size > page.items.size)) load(row.id)
                    else if (page != null) {
                        pages[row.id] = page
                    }
                }
            }
            launchTask("prefs") { prefs = api.preferences(viewer) }
        } else if (key != null) {
            launchTask("detail") {
                val result = summary<TitleDetail>("detail/$key") { api.title(viewer, key, screen == "show") }
                detail = result
                val initial = result.seasons.find { it.id == selected?.id }
                    ?: result.seasons.find { it.id == preferredSeasonId }
                    ?: result.seasons.find { it.season == (preferredSeason ?: result.item.selectedSeason) } ?: result.seasons.firstOrNull()
                if (initial != null) season(initial)
            }
        } else {
            sections = options.sections(screen)
            sections.forEach { load(it.id) }
            if (!session.restricted) launchTask("filters") { filters = api.filters(viewer) }
        }
    }

    fun reconnect() {
        app.refreshMaintenance()
        cached = null
        detail = null
        selected = null
        previewKey = null
        prefs = null
        refresh(reset = true)
    }

    fun isPlayingSeason(value: Season) = preferredSeasonId?.let { value.id == it } ?: (value.season == preferredSeason)

    fun season(value: Season) {
        selected = value
        sections = listOf(Section(value.id, value.label(), "series/$key/seasons/${value.id}"))
        load(value.id)
    }

    fun retry(id: String) {
        if (sections.none { it.id == id }) refresh() else load(id, id in appending)
    }

    fun load(id: String, append: Boolean = false) {
        val row = sections.find { it.id == id } ?: return
        if (loading[id] == true) return
        val prior = if (append) pages[id] else null
        val cursor = if (append) prior?.nextCursor ?: return else null
        if (append) appending.add(id) else appending.remove(id)
        launchTask(id) {
            if (screen == "search") delay(if (id == "suggest") 180 else 360)
            val query = row.query + ("cursor" to cursor)
            val page = if (screen == "search" || append) api.page(viewer, row.path, query)
            else summary<BrowsePage>(row.path + query.toSortedMap()) { api.page(viewer, row.path, query) }
            val entries = (prior?.items.orEmpty() + page.items).toMutableList()
            // Rebuild the previously browsed window before replacing a deep focus anchor.
            val previousSize = if (append || cached != null) 0 else pages[id]?.items?.size ?: 0
            var tail = page
            val focusEpisode = if (selected?.id == id && cached == null && !append) {
                if (selected?.id == preferredSeasonId || selected?.season == preferredSeason) playingEpisode
                else detail?.item?.takeIf { it.selectedSeason == selected?.season }?.selectedEpisode
            } else null
            fun needNeighbor() = focusEpisode != null && entries.lastOrNull()?.episode?.let { it <= focusEpisode } == true
            while ((entries.size < previousSize || needNeighbor()) && tail.nextCursor != null && tail.items.isNotEmpty()) {
                tail = api.page(viewer, row.path, row.query + ("cursor" to tail.nextCursor))
                entries.addAll(tail.items)
            }
            appendConflict.remove(id)
            appending.remove(id)
            pages[id] = tail.copy(items = entries.distinctBy { it.key })
        }
    }

    fun rememberSearch() {
        val term = options.text
        if (!session.protectedMedia && term.isNotBlank()) app.appScope.launch { app.recentSearches.add(recentsKey, term) }
    }

    fun forget(term: String) { viewModelScope.launch { app.recentSearches.remove(recentsKey, term) } }

    private fun perform(action: suspend () -> Unit) {
        if (busy || !live) return
        busy = true
        message = null
        viewModelScope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                message = if (e is ApiException && e.statusCode == 409) "The library changed. Review and try again."
                    else "Could not apply the change. Try again."
                refresh()
            } finally { busy = false }
        }
    }

    fun list(key: String, add: Boolean, allowUndo: Boolean = true) = perform {
        api.membership(viewer, key, add)
        undo = if (allowUndo) key to !add else null
    }

    fun mark(value: Season, watched: Boolean, revision: String) = perform {
        val result = api.mark(viewer, value.id, SeasonChange(watched, revision, value.availableCount))
        message = "Changed ${result.changed} episodes"
    }

    fun watched(id: Long, watched: Boolean) = perform {
        app.api.setWatched(id, watched, viewer)
        if (watched) removeLauncherEntry(id)
    }
    fun clear(id: Long) = perform {
        app.api.clearProgress(id, viewer)
        removeLauncherEntry(id)
    }
    private fun removeLauncherEntry(id: Long) {
        app.appScope.launch { if (live) app.continueWatching.remove(id) }
    }
    fun hide(id: Long) = perform { hiddenTitles.hide(app.api.movie(id, viewer)) }
    fun preferences(value: CatalogPreferences) = perform { prefs = api.preferences(viewer, value) }
    fun save(name: String) = perform {
        val saved = api.save(viewer, FilterInput(name, options.rules), options.filterId)
        message = "Saved ${saved.name} on Home"
    }
    fun remove(id: String) = perform {
        api.remove(viewer, id)
        if (options.filterId == id) change(options.copy(filterId = null))
    }

    fun playAll(shelfId: Long, play: (Long, Boolean) -> Unit) = perform {
        val first = app.api.shelf(shelfId, viewer).movies.firstOrNull()
        if (first == null || first.missing) message = "The first file is unavailable. Choose another title."
        else {
            app.playbackSequence.choose(first.id, QueueContext("orderedShelf", shelfId))
            play(first.id, false)
        }
    }

    fun open(item: BrowseItem, row: String?, navigate: (BrowseItem, String?) -> Unit) {
        rememberSearch()
        navigate(item, row)
    }

    fun prepare(id: Long, row: String?, item: BrowseItem, restart: Boolean) {
        val intent = when {
            row == "continue" && !restart -> "resume"
            row == "collections" -> "collection"
            item.seriesId != null -> "series"
            else -> "single"
        }
        app.playbackSequence.choose(id, QueueContext(intent), item.seriesId)
        rememberSearch()
    }
}

fun Season.label() = if (season == 0) "Specials" else "Season $season"
