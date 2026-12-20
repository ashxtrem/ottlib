package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.model.*
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.*

fun BrowseItem.episodeLabel() = if (season != null && episode != null) "S${season}E${episode}" else null

fun BrowseItem.caption() = listOfNotNull(
    episodeLabel()?.takeUnless { title.contains(it, ignoreCase = true) }, title,
    if (!available) "Unavailable" else if (requiresConfirmation) reason else null,
).joinToString(" · ")

fun BrowseItem.meta() = listOfNotNull(
    year, formatRuntime(null, durationMs), rating?.let { "★ $it" },
    genres.take(3).joinToString(", ").ifBlank { null },
    if (inList) "✓ My List" else null,
    if (rewatch) "Rewatch" else if (watched) "Watched" else null,
    if (versionCount > 1) "$versionCount versions" else null, reason,
).joinToString("   ·   ")

fun BrowseItem.poster(api: OttlibApi) = PosterItem(
    movieId ?: -1L, caption(), year, api.resolve(artwork["poster240"] ?: posterUrl),
    when {
        !available -> "Unavailable"
        requiresConfirmation -> "Review"
        resumePositionMs == 0L -> "Up next"
        inList -> "My List"
        else -> episodeLabel()
    }, watched, resumePositionMs, durationMs, missing = !canPlay || movieId == null || requiresConfirmation,
    backdropUrl = api.resolve(artwork["backdrop480"] ?: backdropUrl),
)

fun CatalogVersion.description() = listOfNotNull(
    reason, "Cut ${editionId.takeLast(8)}", resolutionLabel(height), hdr,
    formatRuntime(null, durationMs), formatBytes(sizeBytes),
    audioLanguages.takeIf { it.isNotEmpty() }?.joinToString(prefix = "Audio "),
    subtitleLanguages.takeIf { it.isNotEmpty() }?.joinToString(prefix = "Subtitles "),
    resumePositionMs?.let { "Resume ${formatPosition(it)}" },
).joinToString(" · ")

fun BrowseItem.playLabel() = listOfNotNull(
    if ((resumePositionMs ?: 0) > 0L) "Resume" else "Play", episodeLabel(),
    resumePositionMs?.takeIf { it > 0 }?.let(::formatPosition),
).joinToString(" ")

fun Season.summary() = "${label()} · $watchedCount/$count watched · $availableCount available"

fun CatalogPreferences.move(rows: List<Section>, id: String, offset: Int): CatalogPreferences {
    val order = rows.map { it.id }.toMutableList()
    val i = order.indexOf(id)
    if (i + offset !in order.indices || i < 0) return this
    order.add(i + offset, order.removeAt(i))
    return copy(rowOrder = order.take(50))
}
