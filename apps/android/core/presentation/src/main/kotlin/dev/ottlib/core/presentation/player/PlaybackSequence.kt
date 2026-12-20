package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.*
import dev.ottlib.core.network.*

/** Explicit handoffs only. A browse result, even a shelf preview, never implies Play all. */
class PlaybackSequence(
    private val api: OttlibApi,
    private val queueSupported: (WatchViewer) -> Boolean = { false },
) {
    data class Entry(val viewer: WatchViewer, val id: Long, val context: QueueContext, val seriesKey: String?)
    private var selected: Entry? = null

    fun choose(id: Long, context: QueueContext, seriesKey: String? = null) {
        selected = api.watchViewer()?.let { Entry(it, id, context, seriesKey) }
    }

    fun clear() { selected = null }

    fun entry(id: Long) = selected?.takeIf { it.viewer == api.watchViewer() && it.id == id }
    fun take(id: Long) = entry(id).also { clear() }

    fun supported(viewer: WatchViewer) = queueSupported(viewer)

    fun context(movie: Movie, entry: Entry?, restart: Boolean = false): QueueContext {
        if (entry != null && !(restart && entry.context.intent == "resume")) return entry.context
        return QueueContext(when {
            !restart && movie.resumePositionMs != null -> "resume"
            movie.mediaType == "tv" -> "series"
            else -> "single"
        })
    }

    suspend fun decision(movie: Movie, viewer: WatchViewer, context: QueueContext, generation: String?): NextDecision {
        check(viewer == api.watchViewer())
        if (queueSupported(viewer)) return api.catalog.next(viewer, movie.id, context, generation)
        val target = if (movie.mediaType == "tv" || context.shelfId != null)
            api.nextMovie(movie.id, context.shelfId, viewer) else null
        check(viewer == api.watchViewer())
        val gap = target?.episodeGapAfter(movie) != null || (target != null && movie.mediaType == "tv" && (movie.episode == null || target.episode == null))
        return NextDecision(target, "legacy", gap, gap, target != null && !gap)
    }

    suspend fun next(current: Movie): Movie? {
        val viewer = api.watchViewer() ?: return null
        return decision(current, viewer, context(current, entry(current.id)), null).target
    }
}

internal fun NextDecision.mayAdvance() = target != null && !target.missing && autoplay && !gap && !requiresConfirmation

internal fun NextDecision.explanation() = when {
    gap -> "Some titles are unavailable. Check the next available title."
    reason == "changed" || reason == "removed" -> "The queue changed. Review the selection."
    reason == "edition" -> "Check the selected edition before continuing."
    requiresConfirmation -> "Select Play next to continue."
    else -> null
}
