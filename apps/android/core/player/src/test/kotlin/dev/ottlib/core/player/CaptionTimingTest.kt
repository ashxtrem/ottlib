package dev.ottlib.core.player

import org.junit.Assert.assertEquals
import org.junit.Test

class CaptionTimingTest {
    @Test fun delayAndAdvanceUseMicrosecondsWithoutNegativePositions() {
        val clock = CaptionTiming()
        assertEquals(400_000L, clock.positionUs(400_000))
        clock.delayMs = 100
        assertEquals(300_000L, clock.positionUs(400_000))
        assertEquals(0L, clock.positionUs(20_000))
        clock.delayMs = -100
        assertEquals(500_000L, clock.positionUs(400_000))
    }
}
