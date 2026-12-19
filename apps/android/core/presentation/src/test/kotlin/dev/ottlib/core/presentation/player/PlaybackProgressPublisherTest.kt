package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.model.PROFILE_SESSION_HEADER
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.presentation.ContinueWatchingEntry
import dev.ottlib.core.presentation.ContinueWatchingPublisher
import dev.ottlib.core.presentation.TestJson
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackProgressPublisherTest {
    private class Publisher : ContinueWatchingPublisher {
        val upserts = mutableListOf<ContinueWatchingEntry>()
        val removals = mutableListOf<Long>()
        override fun upsert(entry: ContinueWatchingEntry) { upserts.add(entry) }
        override fun remove(movieId: Long) { removals.add(movieId) }
        override fun clear() = Unit
    }

    @Test fun lateProgressAndCompletionAreIgnoredForTheSameMovieAfterASwitch() = runTest {
        MockWebServer().use { server ->
            var token = "original"
            val api = OttlibApi(OkHttpClient(), { token }) { server.url("/") }
            val original = checkNotNull(api.watchViewer())
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(7))
            val publisher = Publisher()
            val scoped = PlaybackProgressPublisher(api, publisher)
            token = "other-profile"
            scoped.progress(original, movie, 1_000_000, PlaybackProgressResult(180_000, true))
            scoped.completion(original, 7, 8)
            assertTrue(publisher.upserts.isEmpty())
            assertTrue(publisher.removals.isEmpty())
            assertEquals(0, server.requestCount)
        }
    }

    @Test fun switchDuringTheNextUpFetchPreventsPublishingTheOldViewersNextTitle() = runTest {
        MockWebServer().use { server ->
            var token = "original"
            server.enqueue(MockResponse().setBody("[${TestJson.listItem(8, resumePositionMs = 0)}]"))
            val client = OkHttpClient.Builder()
                .addInterceptor(ProfileSessionInterceptor({ token }) { _, _ -> })
                .addInterceptor { chain -> chain.proceed(chain.request()).also { token = "other-profile" } }
                .build()
            val api = OttlibApi(client, { token }) { server.url("/") }
            val publisher = Publisher()
            PlaybackProgressPublisher(api, publisher).completion(checkNotNull(api.watchViewer()), 7, 8)
            assertEquals("original", server.takeRequest().getHeader(PROFILE_SESSION_HEADER))
            assertEquals(listOf(7L), publisher.removals)
            assertTrue(publisher.upserts.isEmpty())
        }
    }
}
