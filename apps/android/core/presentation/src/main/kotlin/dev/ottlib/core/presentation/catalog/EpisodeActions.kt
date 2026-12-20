package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.model.*

fun CatalogViewModel.episodeActions(current: Long, play: (Long) -> Unit): List<CatalogAction> = buildList {
    val season = selected ?: return@buildList
    val items = visible(season.id)
    val index = items.indexOfFirst { it.movieId == current }.takeIf { it >= 0 }
        ?: items.indexOfFirst { it.episode == playingEpisode && playingEpisode != null && isPlayingSeason(season) }
    fun choice(item: BrowseItem, label: String) {
        val id = item.movieId
        add(CatalogAction(label + item.caption(), live && item != items.getOrNull(index) && id != current && id != null && item.canPlay && !item.requiresConfirmation) {
            if (id != null && live) {
                prepare(id, null, item, false)
                play(id)
            }
        })
    }
    if (index > 0) choice(items[index - 1], "Previous · ")
    if (index >= 0) items.getOrNull(index + 1)?.let { choice(it, "Next · ") }
    for (item in items) choice(item, if (item == items.getOrNull(index)) "Playing · " else "")
    if (pages[season.id]?.nextCursor != null) add(CatalogAction("More episodes") { load(season.id, true) })
}

fun CatalogViewModel.seasonActions(season: Season, confirm: (String, CatalogAction) -> Unit) =
    listOf(true, false).map { value ->
        val label = if (value) "watched" else "unwatched"
        val revision = detail?.revision
        CatalogAction("Mark season $label", live && season.availableCount > 0 && revision != null) {
            confirm("Mark ${season.availableCount} available episodes of ${season.label()} $label?",
                CatalogAction("Confirm") { if (revision != null) mark(season, value, revision) })
        }
    }

fun CatalogViewModel.versionActions(title: TitleDetail, source: String?, nav: CatalogNavigation) =
    title.versions.map { version ->
        CatalogAction(version.description(), live && version.available) {
            if (live) {
                prepare(version.movieId, source, title.item, false)
                nav.play(version.movieId, false)
            }
        }
    }
