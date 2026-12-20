package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Marker

/** Integrate only isPlaying intervals. A seek, buffering, pause or retry contributes no position delta. */
internal class PlayingTime(private val now: () -> Long = { android.os.SystemClock.elapsedRealtime() }) {
    private var start: Long? = null
    private var accumulated = 0L

    @Synchronized fun playing(active: Boolean) {
        val time = now()
        start?.let { accumulated += (time - it).coerceAtLeast(0) }
        start = if (active) time else null
    }

    @Synchronized fun elapsed() = accumulated + (start?.let { (now() - it).coerceAtLeast(0) } ?: 0L)
}

fun List<Marker>.skipAt(position: Long, duration: Long): Marker? = singleOrNull {
    it.startMs >= 0 && position in it.startMs until it.endMs && it.endMs <= duration &&
        it.kind in setOf("intro", "recap", "credits") && it.source in setOf("owner", "chapter")
}?.takeUnless { candidate -> any { it !== candidate && it.startMs < candidate.endMs && candidate.startMs < it.endMs } }
