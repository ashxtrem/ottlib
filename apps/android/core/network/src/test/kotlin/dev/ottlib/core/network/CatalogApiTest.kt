package dev.ottlib.core.network

import dev.ottlib.core.model.FilterRules
import dev.ottlib.core.model.QueueContext
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class CatalogApiTest {
    private fun fixture(name: String) = File(System.getProperty("contract.fixtures"), "$name.json").readText()

    @Test fun explicitStartAndActiveDecisionUseDifferentParameters() = runTest {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody(fixture("playback-source")))
            server.enqueue(MockResponse().setBody(fixture("next-decision")))
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val viewer = checkNotNull(api.watchViewer())
            val queue = QueueContext("orderedShelf", 34L)
            val source = api.playbackSource(1L, viewer = viewer, startProgress = true, queue = queue)
            api.catalog.next(viewer, 1L, queue, checkNotNull(source.progressGeneration))
            val start = server.takeRequest().requestUrl!!
            assertEquals("orderedShelf", start.queryParameter("intent"))
            assertEquals("34", start.queryParameter("shelfId"))
            assertEquals("1", start.queryParameter("startProgress"))
            val decision = server.takeRequest().requestUrl!!
            assertEquals(source.progressGeneration, decision.queryParameter("generation"))
            assertEquals("details", decision.queryParameter("decision"))
            assertNull(decision.queryParameter("intent"))
            assertNull(decision.queryParameter("shelfId"))
        }
    }

    @Test fun rejectsChangedViewerBeforeMutatingMembership() = runTest {
        MockWebServer().use { server ->
            var token = "old"
            val api = OttlibApi(OkHttpClient(), { token }) { server.url("/") }
            val old = checkNotNull(api.watchViewer())
            token = "new"
            assertTrue(runCatching { api.catalog.membership(old, "key", true) }.isFailure)
            assertEquals(0, server.requestCount)
        }
    }

    @Test fun commandRequestsGetIndependentIdsAndRemainBoundToTheViewer() = runTest {
        MockWebServer().use { server ->
            var token = "first"
            val api = OttlibApi(OkHttpClient(), { token }) { server.url("/") }
            val viewer = checkNotNull(api.watchViewer())
            val command = dev.ottlib.core.model.RemoteCommand("seek", positionMs = 5000)
            val ids = mutableSetOf<java.util.UUID>()
            repeat(2) {
                server.enqueue(MockResponse().setResponseCode(204))
                api.catalog.household.send(viewer, "tv", command)
                val request = server.takeRequest()
                assertEquals("/api/remote-sessions/tv/commands", request.path)
                val body = OttlibJson.parseToJsonElement(request.body.readUtf8()) as kotlinx.serialization.json.JsonObject
                assertEquals(setOf("action", "positionMs", "commandId"), body.keys)
                ids.add(java.util.UUID.fromString(body["commandId"].toString().trim('"')))
            }
            assertEquals(2, ids.size)
            token = "second"
            assertTrue(runCatching { api.catalog.household.clear(viewer) }.isFailure)
            assertEquals(2, server.requestCount)
        }
    }

    @Test fun sendsOnlyChosenFilters() {
        assertEquals(mapOf("genre" to "Action", "watched" to "false", "quality" to "4K"),
            FilterRules(genre = "Action", watched = false, quality = "4K").parameters())
    }
}
