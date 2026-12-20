package dev.ottlib.tv.ui.catalog

import dev.ottlib.core.model.BrowseItem
import dev.ottlib.core.presentation.catalog.Section
import kotlin.math.abs

internal data class CardTarget(val row: Int, val index: Int, val identity: Pair<String, String>)

// Back returns to the first populated row, even if none of its cards can play directly.
internal fun backToTopTarget(rows: List<Section>, visible: List<List<BrowseItem>>): CardTarget? {
    val row = visible.indexOfFirst { it.isNotEmpty() }
    if (row < 0) return null
    return CardTarget(row, 0, rows[row].id to visible[row].first().key)
}

internal fun cardTarget(
    rows: List<Section>,
    visible: List<List<BrowseItem>>,
    anchor: Pair<String, String>?,
    previousRow: Int,
    previousIndex: Int,
): CardTarget? {
    fun target(row: Int, index: Int) = CardTarget(row, index, rows[row].id to visible[row][index].key)
    val candidates = rows.indices.filter { visible[it].isNotEmpty() }
    if (anchor == null) {
        for (row in candidates) {
            val playable = visible[row].indexOfFirst { it.canPlay && it.movieId != null && !it.requiresConfirmation }
            if (playable >= 0) return target(row, playable)
        }
        return candidates.firstOrNull()?.let { target(it, 0) }
    }
    val same = rows.indexOfFirst { it.id == anchor.first }
    val row = same.takeIf { it in candidates }
        ?: candidates.minByOrNull { abs(it - (same.takeIf { it >= 0 } ?: previousRow)) } ?: return null
    val sibling = visible[row].indexOfFirst { it.key == anchor.second }
    return target(row, if (sibling >= 0) sibling else previousIndex.coerceIn(visible[row].indices))
}
