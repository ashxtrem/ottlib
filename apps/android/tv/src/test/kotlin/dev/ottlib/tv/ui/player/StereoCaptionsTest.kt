package dev.ottlib.tv.ui.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StereoCaptionsTest {
    @Test fun modeChangesAreReversibleAndUnknownValuesAreOff() {
        assertEquals(StereoLayout.SideBySide, stereoLayout(1))
        assertNull(stereoLayout(0))
        assertEquals(StereoLayout.TopBottom, stereoLayout(2))
        assertNull(stereoLayout(3))
        assertNull(stereoLayout(-1))
    }

    @Test fun croppedSideBySidePairUsesHalfOfOriginalCanvas() {
        // Two 320px glyph runs, 960px apart on a 1920px PGS canvas.
        assertTrue(pair(1280, 130, 1280f / 1920) { x, y -> x % 960 < 320 && y % 7 != 0 })
    }

    @Test fun fullFrameAndVerticalPairs() {
        assertTrue(pair(120, 20) { x, _ -> x % 60 in 22..40 })
        assertTrue(pair(32, 70, .7f, StereoLayout.TopBottom) { _, y -> y % 50 in 2..17 })
    }

    @Test fun regularSubtitlesArePreserved() {
        assertFalse(pair(84, 20, .4f) { _, _ -> true })
        assertFalse(pair(84, 20) { _, _ -> false })
        assertFalse(pair(84, 20) { x, _ -> x in 6..26 })
        assertFalse(pair(84, 20) { x, _ -> x in 11..72 })
        assertFalse(pair(84, 20) { x, _ -> x in 11..33 || x in 53..74 })
        assertFalse(pair(84, 20, Float.NaN) { _, _ -> true })
    }

    private fun pair(
        width: Int, height: Int, extent: Float = 1f, layout: StereoLayout = StereoLayout.SideBySide,
        ink: (Int, Int) -> Boolean,
    ) = isStereoPair(layout, width, height, extent) { y, row ->
        for (x in row.indices) row[x] = if (ink(x, y)) -1 else 0
    }
}
