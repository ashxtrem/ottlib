package dev.ottlib.core.network

import dev.ottlib.core.model.AskEvent
import dev.ottlib.core.model.AskFeedback
import dev.ottlib.core.model.AskOutcome
import dev.ottlib.core.model.AskStart
import dev.ottlib.core.model.PROFILE_SESSION_HEADER
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.toList
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.*
import org.junit.Test
import java.io.EOFException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class AskApiTest {
    private val id = "e54f0b6b-0f24-44d0-bbd0-08385ebb5610"
    private val created = """{"runId":"$id","conversationId":"$id","expiresAtMs":1840000000000}"""
    private val first = """{"kind":"discover","v":1,"runId":"$id","seq":1,"pickId":"$id","reason":"An intricate mystery","suggestion":{"tmdbId":"123","title":"छाया 🍿","mediaType":"movie","posterUrl":null,"year":2025,"rating":null,"role":null}}"""
    private val last = """{"kind":"finished","v":1,"runId":"$id","seq":2,"outcome":"complete","libraryCount":0,"discoverCount":1,"retryable":false}"""
    private val input = AskStart(id, "Just for tonight", listOf("library"), false, true)

    @Test fun firstPickArrivesBeforeServerReleasesFinalLine() = runBlocking {
        val release = CountDownLatch(1)
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { listener ->
            listener.soTimeout = 5_000
            val host = "http://127.0.0.1:${listener.localPort}/".toHttpUrl()
            val api = OttlibApi(OkHttpClient()) { host }
            val rawServer = launch(Dispatchers.IO) {
                listener.accept().use { socket ->
                    socket.soTimeout = 5_000
                    val headers = socket.getInputStream().bufferedReader()
                    assertEquals("GET /api/ask/runs/$id/events?after=0 HTTP/1.1", headers.readLine())
                    while (!headers.readLine().isNullOrEmpty()) { }
                    val out = socket.getOutputStream()
                    out.write("HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nConnection: close\r\n\r\n\n".toByteArray())
                    for (b in "$first\r\n".toByteArray()) out.write(b.toInt())
                    out.flush()
                    assertTrue(release.await(5, TimeUnit.SECONDS))
                    out.write("\n$last\n".toByteArray())
                }
            }
            val result = mutableListOf<AskEvent>()
            withTimeout(8_000) {
                api.ask.events(api.watchViewer()!!, id, 0).collect { event ->
                    result += event
                    if (event is AskEvent.Discover) {
                        assertEquals("छाया 🍿", event.suggestion.title)
                        release.countDown()
                    }
                }
            }
            assertEquals(2, result.size)
            assertEquals(AskOutcome.Complete, (result.last() as AskEvent.Finished).outcome)
            rawServer.join()
        }
    }

    @Test fun allCallsUseTheCapturedSessionAndNeverExposeThePromptInUrls() = runBlocking {
        MockWebServer().use { server ->
            var token = "viewer"
            val client = OkHttpClient.Builder()
                .addInterceptor(DeviceIdInterceptor { "device" })
                .addInterceptor(AuthTokenInterceptor { "access" })
                .addInterceptor(ProfileSessionInterceptor({ token }, { _, _ -> })).build()
            val api = OttlibApi(client, { token }) { server.url("/") }
            val viewer = api.watchViewer()!!
            server.enqueue(MockResponse().setResponseCode(202).setBody(created))
            server.enqueue(stream("$last\n"))
            repeat(3) { server.enqueue(MockResponse().setResponseCode(204)) }
            api.ask.start(viewer, input)
            api.ask.events(viewer, id, 1).first()
            api.ask.stop(viewer, id)
            api.ask.feedback(viewer, AskFeedback(id, "like"))
            api.ask.reset(viewer)
            val calls = List(5) { server.takeRequest(1, TimeUnit.SECONDS)!! }
            assertEquals(listOf("POST", "GET", "DELETE", "PUT", "POST"), calls.map { it.method })
            assertEquals("/api/ask/runs/$id/events?after=1", calls[1].path)
            assertEquals("/api/ask/runs/$id", calls[2].path)
            val body = calls.first().body.readUtf8()
            assertTrue(body.contains(""""private":true"""))
            assertTrue(body.contains(input.text))
            assertFalse(body.contains("conversationId"))
            assertEquals("""{"confirm":true}""", calls.last().body.readUtf8())
            calls.forEach {
                assertFalse(it.path.orEmpty().contains("tonight"))
                assertEquals("device", it.getHeader("x-device-id"))
                assertEquals("Bearer access", it.getHeader("Authorization"))
                assertEquals("viewer", it.getHeader(PROFILE_SESSION_HEADER))
            }
            token = "changed"
            assertTrue(runCatching { api.ask.start(viewer, input) }.isFailure)
            assertTrue(runCatching { api.ask.events(viewer, id, 0).first() }.exceptionOrNull() is AskViewerChanged)
            assertEquals(5, server.requestCount)
        }
    }

    @Test fun lateAcknowledgementReleasesOnlyTheOriginalSession() = runBlocking {
        MockWebServer().use { server ->
            val token = AtomicReference("original")
            val client = OkHttpClient.Builder()
                .addInterceptor(ProfileSessionInterceptor({ token.get() }, { _, _ -> }))
                .addInterceptor { chain ->
                    chain.proceed(chain.request()).also {
                        if (chain.request().method == "POST") token.set("replacement")
                    }
                }.build()
            val api = OttlibApi(client, { token.get() }) { server.url("/") }
            val viewer = api.watchViewer()!!
            server.enqueue(MockResponse().setResponseCode(202).setBody(created))
            server.enqueue(MockResponse().setResponseCode(204))
            val failure = runCatching { api.ask.start(viewer, input) }.exceptionOrNull()
            assertTrue(failure is AskViewerChanged)
            assertEquals("original", server.takeRequest().getHeader(PROFILE_SESSION_HEADER))
            val release = server.takeRequest(1, TimeUnit.SECONDS)!!
            assertEquals("DELETE", release.method)
            assertEquals("/api/ask/runs/$id", release.path)
            assertEquals("original", release.getHeader(PROFILE_SESSION_HEADER))
            assertEquals("replacement", token.get())
            assertEquals(2, server.requestCount)
        }
    }

    @Test fun rejectsBadEnvelopeOversizedAndUnfinishedLines() = runBlocking {
        MockWebServer().use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val viewer = api.watchViewer()!!
            suspend fun error(body: String): Throwable? {
                server.enqueue(stream(body))
                return runCatching { api.ask.events(viewer, id, 0).toList() }.exceptionOrNull()
            }
            assertTrue(error(first + "\n") is EOFException)
            assertTrue(error(last) is EOFException)
            assertTrue(error(" ".repeat(128 * 1024 + 1) + "\n") is AskProtocolException)
            assertTrue(error(last.replace(id, "another-run") + "\n") is AskProtocolException)
            assertTrue(error(last.replace("complete", "unknown") + "\n") is AskProtocolException)
            assertTrue(error("malformed\n") is AskProtocolException)
        }
    }

    @Test fun preservesTypedHttpFailuresAndDoesNotFollowRedirects() = runBlocking {
        MockWebServer().use { server ->
            var expired = false
            val client = OkHttpClient.Builder().addInterceptor(ProfileSessionInterceptor({ "token" }, { _, _ -> expired = true })).build()
            val api = OttlibApi(client) { server.url("/") }
            val viewer = api.watchViewer()!!
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"error":"PROFILE_REQUIRED"}"""))
            val failure = runCatching { api.ask.events(viewer, id, 0).toList() }.exceptionOrNull() as ApiException
            assertEquals("PROFILE_REQUIRED", failure.errorCode)
            assertTrue(expired)
            server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", server.url("/wrong")))
            assertEquals(307, (runCatching { api.ask.start(viewer, input) }.exceptionOrNull() as ApiException).statusCode)
            assertEquals(2, server.requestCount)
        }
    }

    @Test fun cancellingClosesTheCallEvenWhileWaitingForHeaders() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
            val client = OkHttpClient()
            val api = OttlibApi(client) { server.url("/") }
            val collector = launch(Dispatchers.Default) { api.ask.events(api.watchViewer()!!, id, 0).collect() }
            assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            collector.cancelAndJoin()
            withTimeout(3_000) { while (client.dispatcher.runningCallsCount() != 0) delay(10) }
        }
    }

    private fun stream(text: String) = MockResponse().setHeader("Content-Type", "application/x-ndjson").setChunkedBody(text, 511)
}
