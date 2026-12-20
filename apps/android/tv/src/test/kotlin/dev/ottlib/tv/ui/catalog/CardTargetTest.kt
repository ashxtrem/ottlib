package dev.ottlib.tv.ui.catalog

import dev.ottlib.core.model.BrowseItem
import dev.ottlib.core.presentation.catalog.Section
import org.junit.Assert.*
import org.junit.Test

class CardTargetTest {
    private val rows = listOf("continue", "recent", "episodes").map { Section(it, it, it) }
    private val movie = BrowseItem(
        key = "m:1", kind = "movie", title = "One", year = null, seriesId = null, season = null,
        episode = null, provenance = "test", posterUrl = "/media/posters/one.jpg", backdropUrl = "/media/backdrops/one.jpg",
        artwork = mapOf("poster240" to "/api/artwork/1/poster/240/test"), overview = null, genres = emptyList(),
        rating = null, available = true, watched = false, rewatch = false, resumePositionMs = null,
        durationMs = null, editionId = null, movieId = 1L, inList = false, versionCount = 1, directors = emptyList(),
        metadataIncomplete = false, requiresConfirmation = false, reason = null, canPlay = true, canMaintain = false,
    )
    private val second = movie.copy(key = "m:2", movieId = 2L)

    @Test fun firstFocusSkipsMissingAndConfirmationCardsAcrossRows() {
        val visible = listOf(listOf(movie.copy(canPlay = false)), listOf(movie.copy(requiresConfirmation = true), second), emptyList())
        assertEquals(CardTarget(1, 1, "recent" to second.key), cardTarget(rows, visible, null, 0, 0))
    }

    @Test fun backToTopDoesNotRepeatInitialJumpPastTwoUnplayableRows() {
        val visible = listOf(
            listOf(movie.copy(available = false, canPlay = false)),
            listOf(movie.copy(requiresConfirmation = true)),
            listOf(second),
        )
        assertEquals(CardTarget(2, 0, "episodes" to second.key), cardTarget(rows, visible, null, 0, 0))
        val top = requireNotNull(backToTopTarget(rows, visible))
        assertEquals(CardTarget(0, 0, "continue" to movie.key), top)
        assertEquals(top, cardTarget(rows, visible, top.identity, top.row, top.index))
    }

    @Test fun backToTopSkipsEmptyRows() {
        assertEquals(CardTarget(1, 0, "recent" to movie.key),
            backToTopTarget(rows, listOf(emptyList(), listOf(movie), listOf(second))))
        assertNull(backToTopTarget(rows, rows.map { emptyList() }))
    }

    @Test fun returnFollowsReorderedRowThenClampsRemovedSibling() {
        val visible = listOf(emptyList(), listOf(second, movie), listOf(movie))
        assertEquals(CardTarget(1, 0, "recent" to second.key), cardTarget(rows, visible, "recent" to second.key, 0, 7))
        assertEquals(CardTarget(1, 1, "recent" to movie.key), cardTarget(rows, visible, "recent" to "gone", 0, 7))
    }

    @Test fun removedRowUsesNearestVisibleNeighborOrNavigation() {
        val visible = listOf(listOf(movie), emptyList(), listOf(second))
        assertEquals(CardTarget(2, 0, "episodes" to second.key), cardTarget(rows, visible, "gone" to movie.key, 2, 5))
        assertNull(cardTarget(rows, rows.map { emptyList() }, null, 0, 0))
    }

    @Test fun protectedCardsNeverUseOriginalUrls() {
        val safe = movie.forViewer(true)
        assertNull(safe.posterUrl)
        assertNull(safe.backdropUrl)
        assertNull(safe.retryArt(false))
        assertEquals(movie.artwork["poster240"], safe.retryArt(true))
        assertEquals(movie.posterUrl, movie.forViewer(false).retryArt(false))
    }
}
