package dev.ottlib.core.network

import okhttp3.HttpUrl

/** The origin and effective profile session for a watched request. */
data class WatchViewer internal constructor(
    val origin: HttpUrl,
    internal val session: String?,
    internal val sessionCaptured: Boolean,
) {
    override fun toString(): String = "WatchViewer($origin)"
}

/** Successful writes, ordered relative to the start of each Library page request. */
data class WatchChange(val watched: Boolean, val resumePositionMs: Long?, val revision: Long)

data class WatchChanges internal constructor(
    val viewer: WatchViewer? = null,
    val revision: Long = 0,
    val byMovie: Map<Long, WatchChange> = emptyMap(),
) {
    internal fun record(viewer: WatchViewer, id: Long, watched: Boolean, resumePositionMs: Long?): WatchChanges {
        val next = revision + 1
        val previous = if (this.viewer == viewer) byMovie else emptyMap()
        return WatchChanges(viewer, next, previous + (id to WatchChange(watched, resumePositionMs, next)))
    }
}
