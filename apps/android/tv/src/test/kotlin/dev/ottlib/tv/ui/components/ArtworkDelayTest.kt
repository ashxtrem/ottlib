package dev.ottlib.tv.ui.components

import org.junit.Assert.*
import org.junit.Test

class ArtworkDelayTest {
    @Test fun honorsRetryAfterAndBacksOffWithinBudget() {
        assertEquals(3000L, artworkDelay(503, "3", 0))
        assertEquals(2000L, artworkDelay(503, null, 1))
        assertEquals(4000L, artworkDelay(503, "1", 2))
        assertNull(artworkDelay(503, "1", 3))
        assertNull(artworkDelay(503, "60", 0))
    }

    @Test fun authorizationAndMissingImagesAreTerminal() {
        for (code in listOf(401, 403, 404)) assertNull(artworkDelay(code, null, 0))
    }
}
