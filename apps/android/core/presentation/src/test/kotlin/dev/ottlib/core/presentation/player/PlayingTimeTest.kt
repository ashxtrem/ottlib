package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Marker
import org.junit.Assert.*
import org.junit.Test

class PlayingTimeTest {
    @Test fun ignoresPausesBufferingAndDuplicateTransitions() {
        var now = 0L
        val time = PlayingTime { now }
        time.playing(true)
        now = 1000
        time.playing(true)
        now = 2000
        time.playing(false)
        now = 9000
        assertEquals(2000L, time.elapsed())
        time.playing(true)
        now += 300
        assertEquals(2300L, time.elapsed())
        assertEquals(2300L, time.elapsed())
    }

    @Test fun skipEndsAtPostCreditsAndRejectsOverlappingOrUnreviewedRanges() {
        val credits = Marker("credits", 40, 80, "owner", 1.0)
        assertEquals(credits, listOf(credits).skipAt(40, 100))
        assertNull(listOf(credits).skipAt(80, 100))
        assertNull(listOf(credits).skipAt(41, 70))
        assertNull(listOf(credits.copy(source = "repeated")).skipAt(41, 100))
        assertNull(listOf(credits, credits.copy(startMs = 60)).skipAt(41, 100))
    }
}
