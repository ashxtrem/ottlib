package dev.ottlib.tv.ui.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StereoCaptionPlacementTest {
    @Test fun wideMovieUsesBottomBarWithoutCoveringPicture() {
        val box = placeStereoCaption(1920, 1080, 510f, 149f, 895f, false, 100, 8)
        assertTrue(box.top - box.paddingY >= 895f - .01f)
        assertEquals(960f, (box.left + box.right) / 2, .01f)
        assertTrue(box.bottom + box.paddingY < 1080f)
        assertEquals(510f / 149f, (box.right - box.left) / (box.bottom - box.top), .001f)
    }

    @Test fun fullHeightOrTinyBarKeepsNormalTextSize() {
        for (edge in listOf(1080f, 1050f)) {
            val box = placeStereoCaption(1920, 1080, 510f, 149f, edge, false, 100, 8)
            assertEquals(149f, box.bottom - box.top, .001f)
            assertEquals(510f, box.right - box.left, .001f)
            assertTrue(box.paddingX > 0f && box.paddingY > 0f)
        }
    }

    @Test fun controlsAndOversizedCaptionsStayClearOfEdges() {
        val box = placeStereoCaption(1280, 720, 1440f, 244f, 720f, true, 150, 8)
        assertTrue(box.left - box.paddingX > 0f && box.right + box.paddingX < 1280)
        assertTrue(box.bottom + box.paddingY <= 540f)
        assertTrue(box.top - box.paddingY > 0)
    }

    @Test fun increasingMarginMovesTextAndBitmapUp() {
        val normal = placeStereoCaption(1920, 1080, 384f, 72f, 1080f, false, 100, 8)
        val raised = placeStereoCaption(1920, 1080, 384f, 72f, 1080f, false, 100, 24)
        assertTrue(raised.bottom < normal.bottom)
        assertTrue(stereoBottomMargin(24) > stereoBottomMargin(8))
    }
}
