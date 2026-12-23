package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.model.*
import dev.ottlib.core.presentation.formatPosition

data class CatalogAction(val label: String, val enabled: Boolean = true, val run: () -> Unit)

class CatalogNavigation(
    val open: (BrowseItem, String?) -> Unit,
    val file: (Long) -> Unit,
    val play: (Long, Boolean) -> Unit,
    val files: () -> Unit,
    /** The details of a title the library lacks. */
    val suggested: (dev.ottlib.core.presentation.suggestions.SuggestedTitle) -> Unit,
)

fun CatalogViewModel.actions(
    item: BrowseItem, source: String?, nav: CatalogNavigation, title: TitleDetail? = null,
): List<CatalogAction> = buildList {
    val id = item.movieId
    val active = live && !busy
    if (id != null && item.canPlay && !item.requiresConfirmation) {
        fun start(restart: Boolean) {
            if (!live) return
            prepare(id, source, item, restart)
            nav.play(id, restart)
        }
        add(CatalogAction(item.playLabel(), active) { start(false) })
        if ((item.resumePositionMs ?: 0L) > 0L) add(CatalogAction("Start over", active) { start(true) })
    }
    if (title == null) add(CatalogAction("Details") { open(item, source, nav.open) })
    add(CatalogAction(if (item.inList) "Remove from My List" else "+ My List", active) {
        list(item.seriesId ?: item.key, !item.inList)
    })
    if (id != null && item.resumePositionMs != null) add(CatalogAction("Remove from Continue Watching", active) { clear(id) })
    if (id != null && item.kind != "series") {
        add(CatalogAction(if (item.watched) "Mark unwatched" else "Mark watched", active) { watched(id, !item.watched) })
    }
    val file = id ?: title?.versions?.firstOrNull()?.movieId
    if (file != null && !session.restricted) {
        add(CatalogAction("File details & more", active) {
            prepare(file, source, item, false)
            nav.file(file)
        })
        add(CatalogAction("Hide on this device", active) { hide(file) })
    }
}

fun CatalogViewModel.rowActions(row: Section, nav: CatalogNavigation): List<CatalogAction> = buildList {
    if (!session.restricted && row.id.startsWith("shelf-")) row.id.removePrefix("shelf-").toLongOrNull()?.let {
        add(CatalogAction("Play all in shelf order", live) { playAll(it, nav.play) })
    }
    val values = prefs ?: return@buildList
    val index = sections.indexOf(row)
    if (index > 0) add(CatalogAction("Move up", live) { preferences(values.move(sections, row.id, -1)) })
    if (index < sections.lastIndex) add(CatalogAction("Move down", live) { preferences(values.move(sections, row.id, 1)) })
    add(CatalogAction("Hide row", live && values.hiddenRows.size < 50) {
        preferences(values.copy(hiddenRows = values.hiddenRows + row.id))
    })
}

fun CatalogViewModel.homeActions(): List<CatalogAction> = buildList {
    val values = prefs ?: return@buildList
    add(CatalogAction("Reset row order and visibility", live) {
        preferences(values.copy(rowOrder = emptyList(), hiddenRows = emptyList()))
    })
    fun toggle(label: String, selected: Boolean, next: CatalogPreferences) {
        add(CatalogAction("$label · " + if (selected) "On" else "Off", live) { preferences(next) })
    }
    toggle("Personalized picks", values.personalization, values.copy(personalization = !values.personalization))
    toggle("Auto-play series", values.autoplaySeries, values.copy(autoplaySeries = !values.autoplaySeries))
    toggle("Auto-play shelves", values.autoplayShelf, values.copy(autoplayShelf = !values.autoplayShelf))
}

fun CatalogViewModel.discoveryActions(nav: CatalogNavigation): List<CatalogAction> = buildList {
    val rules = options.rules
    fun option(name: String, next: BrowseOptions) {
        add(CatalogAction(name) { change(next.copy(seek = null)) })
    }
    fun rule(name: String, next: FilterRules) = option(name, options.copy(rules = next))
    option("Reset filters", BrowseOptions(FilterRules(kind = screen.takeIf { it in listOf("movie","series") }), text = options.text))
    if (screen != "list") for (sort in listOf("title","year","rating","quality","added"))
        option("Sort by $sort", options.copy(sort = sort))
    fun tri(label: String, value: Boolean?, set: (Boolean?) -> FilterRules) {
        val next = when (value) { null -> true; true -> false; false -> null }
        rule("$label · ${value ?: "Any"} → ${next ?: "Any"}", set(next))
    }
    tri("Watched", rules.watched) { rules.copy(watched = it) }
    tri("Available", rules.available) { rules.copy(available = it) }
    tri("HDR", rules.hdr) { rules.copy(hdr = it) }
    for (quality in listOf("4K", "1080p", "720p")) rule(quality, rules.copy(quality = quality))
    rule("Unmatched files", rules.copy(kind = "unresolved"))
    if (!session.restricted) add(CatalogAction("All files", live, nav.files))
    for (filter in filters) {
        option("Apply · ${filter.name}", options.copy(rules = filter.rules, filterId = filter.id))
        add(CatalogAction("Delete filter · ${filter.name}", live) { this@discoveryActions.remove(filter.id) })
    }
}

fun CatalogViewModel.retryActions() = buildList {
    if (cached != null) add(CatalogAction("Cached · ${java.util.Date(cached!!)} · Reconnect") { reconnect() })
    for (id in errors.keys) {
        val label = sections.find { it.id == id }?.title ?: id
        add(CatalogAction("$label · Retry") { retry(id) })
    }
    undo?.let { (key, addBack) ->
        add(CatalogAction("Undo list change", live && !busy) { list(key, addBack, false) })
    }
    message?.let { add(CatalogAction("$it · Dismiss") { message = null }) }
}
