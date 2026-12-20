package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.model.PROFILE_SESSION_HEADER
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.presentation.ContinueWatchingEntry
import dev.ottlib.core.presentation.ContinueWatchingPublisher
import dev.ottlib.core.presentation.TestJson
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class PlaybackProgressPublisherTest {
    private class Publisher : ContinueWatchingPublisher {
        val upserts = mutableListOf<ContinueWatchingEntry>()
        val removals = mutableListOf<Long>()
        override fun upsert(entry: ContinueWatchingEntry) { upserts.add(entry) }
        override fun remove(movieId: Long) { removals.add(movieId) }
        override fun clear() = Unit
    }

    @Test fun policyCanForbidLauncherWritesAndQueueReads() = runTest {
        MockWebServer().use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val publisher = Publisher()
            val blocked = PlaybackProgressPublisher(api, publisher, permitted = { false })
            val session = blocked.start(checkNotNull(api.watchViewer()), 7)
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(7))
            blocked.progress(session, movie, 1000, PlaybackProgressResult(100L, true))
            blocked.completion(session, 8)
            assertTrue(publisher.upserts.isEmpty())
            assertEquals(0, server.requestCount)
        }
    }

    @Test fun lateProgressAndCompletionAreIgnoredForTheSameMovieAfterASwitch() = runTest {
        MockWebServer().use { server ->
            var token = "original"
            val api = OttlibApi(OkHttpClient(), { token }) { server.url("/") }
            val original = checkNotNull(api.watchViewer())
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(7))
            val publisher = Publisher()
            val scoped = PlaybackProgressPublisher(api, publisher)
            val session = scoped.start(original, 7)
            token = "other-profile"
            scoped.clear()
            scoped.progress(session, movie, 1_000_000, PlaybackProgressResult(180_000, true))
            scoped.completion(session, 8)
            assertTrue(publisher.upserts.isEmpty())
            assertTrue(publisher.removals.isEmpty())
            assertEquals(0, server.requestCount)
        }
    }

    @Test fun replayDoesNotReplaceTheCurrentPlayer() = runTest {
        MockWebServer().use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val viewer = checkNotNull(api.watchViewer())
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(7))
            val publisher = Publisher()
            val scoped = PlaybackProgressPublisher(api, publisher)
            val current = scoped.start(viewer, 7)
            scoped.progress(scoped.replay(viewer, 7), movie, 1_000_000, PlaybackProgressResult(60_000, false))
            scoped.progress(current, movie, 1_000_000, PlaybackProgressResult(90_000, false))
            assertEquals(listOf(60_000L, 90_000L), publisher.upserts.map { it.positionMs })
        }
    }

    @Test fun newerLocalPlaybackPreventsPublishingAnOlderAcceptedResponseForTheSameMovie() = runTest {
        MockWebServer().use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val viewer = checkNotNull(api.watchViewer())
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(7))
            val publisher = Publisher()
            val scoped = PlaybackProgressPublisher(api, publisher)
            val older = scoped.start(viewer, 7)
            val newer = scoped.start(viewer, 7)
            scoped.progress(newer, movie, 1_000_000, PlaybackProgressResult(160_000, true))
            scoped.progress(older, movie, 1_000_000, PlaybackProgressResult(350_000, true))
            scoped.completion(older, 8)
            assertEquals(listOf(160_000L), publisher.upserts.map { it.positionMs })
            assertTrue(publisher.removals.isEmpty())
        }
    }

    @Test fun pendingNextUpFetchCannotOverwriteProgressPublishedByTheSameUpcomingSession() = runTest {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("[${TestJson.listItem(8, resumePositionMs = 0)}]"))
            val responseReceived = CompletableDeferred<Unit>()
            val releaseResponse = CountDownLatch(1)
            val client = OkHttpClient.Builder().addInterceptor { chain ->
                chain.proceed(chain.request()).also {
                    responseReceived.complete(Unit)
                    check(releaseResponse.await(10, TimeUnit.SECONDS))
                }
            }.build()
            val api = OttlibApi(client) { server.url("/") }
            val viewer = checkNotNull(api.watchViewer())
            val movie = Json { ignoreUnknownKeys = true }.decodeFromString(Movie.serializer(), TestJson.movie(8))
            val publisher = Publisher()
            val scoped = PlaybackProgressPublisher(api, publisher)
            val completed = scoped.start(viewer, 7)
            val upcoming = scoped.start(viewer, 8)
            val refresh = async { scoped.completion(completed, 8) }
            try {
                responseReceived.await()
                scoped.progress(upcoming, movie, 1_000_000, PlaybackProgressResult(240_000, false))
            } finally {
                releaseResponse.countDown()
            }
            refresh.await()
            assertEquals(listOf(7L), publisher.removals)
            assertEquals(listOf(240_000L), publisher.upserts.map { it.positionMs })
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
            val scoped = PlaybackProgressPublisher(api, publisher)
            scoped.completion(scoped.start(checkNotNull(api.watchViewer()), 7), 8)
            assertEquals("original", server.takeRequest().getHeader(PROFILE_SESSION_HEADER))
            assertEquals(listOf(7L), publisher.removals)
            assertTrue(publisher.upserts.isEmpty())
        }
    }
}
