package dev.ottlib.core.presentation.player

import dev.ottlib.core.data.PendingPlayback
import dev.ottlib.core.data.PendingPlaybackQueue
import dev.ottlib.core.model.PlaybackOrder
import dev.ottlib.core.model.PlaybackProgressUpdate
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.TestJson
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class PlaybackRecoveryTest {
    private class MemoryQueue : PendingPlaybackQueue {
        val records = mutableSetOf<PendingPlayback>()
        override suspend fun list(scope: String) = records.filter { it.scope == scope }
        override suspend fun stage(event: PendingPlayback): Boolean {
            records.add(event)
            return true
        }
        override suspend fun remove(event: PendingPlayback) { records.remove(event) }
    }

    private val completion = PendingPlayback("viewer", 7,
        PlaybackProgressUpdate(0, 0, null, PlaybackOrder("generation", 5)), true)

    @Test fun completionIsStagedBeforeHistoryAndBlocksAReplacementGeneration() = runTest {
        MockWebServer().use { server ->
            val queue = MemoryQueue()
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val user = PlaybackOwner(checkNotNull(api.watchViewer()), completion.scope)
            val recovery = PlaybackRecovery(api, queue, this, { user })
            val staged = CompletableDeferred<Unit>()
            val history = CompletableDeferred<Unit>()
            server.enqueue(MockResponse().setBody(TestJson.movie(7)))
            val save = async {
                recovery.save(user, completion) {
                    staged.complete(Unit)
                    history.await()
                }
            }
            staged.await()
            assertTrue(completion in queue.records)
            assertEquals(0, server.requestCount)
            val opening = async { recovery.flush(user, completion.movieId) }
            kotlinx.coroutines.yield()
            assertFalse(opening.isCompleted)
            history.complete(Unit)
            assertEquals(SaveStatus.Applied, save.await().status)
            assertEquals(SaveStatus.Applied, opening.await())
            assertEquals(1, server.requestCount)
        }
    }

    @Test fun authorizationDenialRetainsTheWriteWithoutAutomaticReplay() = runTest {
        MockWebServer().use { server ->
            val queue = MemoryQueue()
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val user = PlaybackOwner(checkNotNull(api.watchViewer()), completion.scope)
            val recovery = PlaybackRecovery(api, queue, this, { user })
            server.enqueue(MockResponse().setResponseCode(403))
            server.enqueue(MockResponse().setBody(TestJson.movie(7)))
            assertEquals(SaveStatus.Blocked, recovery.save(user, completion).status)
            recovery.reconnect()
            assertEquals(SaveStatus.Blocked, recovery.flush(user))
            assertEquals(1, server.requestCount)
            assertTrue(completion in queue.records)
            assertEquals(SaveStatus.Applied, recovery.flush(user, manual = true))
            assertTrue(queue.records.isEmpty())
            assertEquals(2, server.requestCount)
        }
    }
}
