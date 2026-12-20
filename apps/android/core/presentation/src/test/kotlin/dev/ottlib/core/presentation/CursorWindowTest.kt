package dev.ottlib.core.presentation

import org.junit.Assert.*
import org.junit.Test

class CursorWindowTest {
    @Test fun manualContinuationRetainsCycleDetection() {
        val window = CursorWindow()
        repeat(3) { assertTrue(window.accept("cursor-$it", false)) }
        assertTrue(window.paused)
        window.resume()
        assertFalse(window.paused)
        assertFalse(window.accept("cursor-0", true))
        window.reset()
        assertTrue(window.accept("cursor-0", true))
    }
}
