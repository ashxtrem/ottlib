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

    @Test fun depthOffsetAndDifferentEdgesStillProduceOneCaption() {
        // Full-SBS video with a separate 1920px PGS plane. The crop includes
        // two 250px-wide copies with a variable depth offset on each cue.
        for (distance in listOf(930, 957, 960, 978)) {
            val width = distance + 250
            val crop = stereoCaptionCrop(StereoLayout.SideBySide, width, 149, width / 1920f) { y, row ->
                row.fill(0)
                if (y in 60..85) return@stereoCaptionCrop
                for (x in 0 until 250) {
                    if (x % 14 >= 9) continue
                    row[x] = -1
                    row[x + distance] = if (x % 14 == 8 && y % 2 == 0) 0 else 0xeefefefe.toInt()
                }
            }
            assertTrue("separation $distance", crop != null && crop.left == 0 && crop.right in 249..260)
        }
    }

    @Test fun matchingBoundsAloneAreNotEnough() {
        assertFalse(pair(1207, 149, 1207f / 1920) { x, _ ->
            val pos = x % 957
            pos <= 249 && (pos == 0 || pos == 249 || pos % 12 == if (x < 957) 3 else 9)
        })
        // Repeated artwork far from the expected eye positions.
        assertFalse(pair(1140, 80, 1140f / 1920) { x, _ -> x % 800 < 340 })
    }

    @Test fun fullFrameWorkIsBounded() {
        var reads = 0
        val crop = stereoCaptionCrop(StereoLayout.SideBySide, 3840, 2160, 1f) { _, row ->
            reads++
            row.fill(-1, 800, 1100)
            row.fill(-1, 2720, 3020)
        }
        assertTrue(crop != null && crop.left in 750..800 && crop.right in 1100..1150)
        assertTrue(reads <= 64)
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
    ) = stereoCaptionCrop(layout, width, height, extent) { y, row ->
        for (x in row.indices) row[x] = if (ink(x, y)) -1 else 0
    } != null
}
