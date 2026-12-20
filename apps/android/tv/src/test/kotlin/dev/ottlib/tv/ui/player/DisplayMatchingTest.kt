package dev.ottlib.tv.ui.player

import org.junit.Assert.*
import org.junit.Test

class DisplayMatchingTest {
    @Test fun exactCadenceOnly() {
        assertTrue(matchesRate(47.952f, 23.976f))
        assertTrue(matchesRate(120f, 24f))
        assertFalse(matchesRate(60f, 24f))
        assertFalse(matchesRate(60f, 29.97f))
        assertFalse(matchesRate(60f, Float.NaN))
        assertFalse(matchesRate(0f, 24f))
    }
}
