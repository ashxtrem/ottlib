package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Movie
import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.OttlibJson
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaybackSequenceTest {
    private val server = MockWebServer().apply { start() }
    private val sequence = PlaybackSequence(OttlibApi(OkHttpClient()) { server.url("/") })
    @After fun close() = server.shutdown()

    private fun movie(id: Long, missing: Boolean = false) = Movie(
        id = id, title = "Movie $id", year = null, rawFilename = "$id.mkv", filePath = "/$id.mkv",
        titleOverride = null, overview = null, posterUrl = null, backdropUrl = null, genres = emptyList(), cast = emptyList(),
        rating = null, runtime = null, imdbId = null, metadataStatus = "matched", metadataSource = null,
        mediaType = "movie", season = null, episode = null, fileSizeBytes = 1, mediaInfo = null, watched = false,
        resumePositionMs = null, missing = missing, addedAt = "2026-01-01", shelves = emptyList(),
    )
    private fun respond(movie: Movie?) {
        server.enqueue(MockResponse().setBody(movie?.let { OttlibJson.encodeToString(Movie.serializer(), it) } ?: "null"))
    }

    @Test fun neverWalksSearchResults() = runTest {
        assertNull(sequence.next(movie(1)))
        assertEquals(0, server.requestCount)
    }

    @Test fun legacyEpisodeUsesOnlyServerSuccessor() = runTest {
        respond(null)
        assertNull(sequence.next(movie(1).copy(mediaType = "tv", season = 1, episode = 10)))
        assertEquals("/api/movies/1/next", server.takeRequest().path)
    }

    @Test fun explicitOrderCannotCarryAcrossServersOrBeConsumedTwice() {
        var base = server.url("/")
        val queue = PlaybackSequence(OttlibApi(OkHttpClient()) { base })
        queue.choose(1, dev.ottlib.core.model.QueueContext("orderedShelf", 7))
        base = base.newBuilder().host("example.org").build()
        assertNull(queue.take(1))
        queue.choose(1, dev.ottlib.core.model.QueueContext("series"))
        assertEquals("series", queue.take(1)?.context?.intent)
        assertNull(queue.take(1))
    }

    @Test fun uncertainOrUnavailableSuccessorsNeverAutoPlay() {
        val result = dev.ottlib.core.model.NextDecision(movie(2), "series", false, false, true)
        assertEquals(true, result.mayAdvance())
        assertEquals(false, result.copy(requiresConfirmation = true).mayAdvance())
        assertEquals(false, result.copy(gap = true).mayAdvance())
        assertEquals(false, result.copy(target = movie(2, true)).mayAdvance())
        assertEquals(false, result.copy(autoplay = false).mayAdvance())
    }

    @Test fun identifiesEpisodeGapsWithoutWarningForNormalSeasonTransitions() {
        val current = movie(1).copy(mediaType = "tv", season = 1, episode = 9)
        assertNull(movie(2).copy(mediaType = "tv", season = 1, episode = 10).episodeGapAfter(current))
        assertNull(movie(2).copy(mediaType = "tv", season = 2, episode = 1).episodeGapAfter(current))
        assertEquals("Some episodes are unavailable. Next available: S1E11.", movie(2).copy(mediaType = "tv", season = 1, episode = 11).episodeGapAfter(current))
    }
}
