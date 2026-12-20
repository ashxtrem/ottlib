package dev.ottlib.core.presentation.library

import androidx.lifecycle.ViewModelStore
import dev.ottlib.core.model.PlaybackProgressUpdate
import dev.ottlib.core.model.PROFILE_SESSION_HEADER
import dev.ottlib.core.model.ScanStatus
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.TestJson
import dev.ottlib.core.presentation.sync.LibrarySync
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@OptIn(ExperimentalCoroutinesApi::class)
class LibraryWatchScopeTest {
    @Test fun anotherOriginWithTheSameMovieIdKeepsItsOwnResumePoint() = runTest {
        server().use { first ->
            server().use { second ->
                var active = first.url("/")
                val api = OttlibApi(OkHttpClient()) { active }
                complete(api, 7)
                active = second.url("/")
                withLibrary(api) { viewModel ->
                    val item = viewModel.uiState.first { it.items.isNotEmpty() }.items.single()
                    assertFalse(item.watched)
                    assertEquals(720_000L, item.resumePositionMs)
                }
            }
        }
    }

    @Test fun pageStartedAfterAnEditUsesTheServerResponse() = runTest {
        server().use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            complete(api, 7)
            withLibrary(api) { viewModel ->
                val item = viewModel.uiState.first { it.items.isNotEmpty() }.items.single()
                assertFalse(item.watched)
                assertEquals(720_000L, item.resumePositionMs)
            }
        }
    }

    @Test fun preEditPagePreservesNewerEditsAndWatchedReplayProgress() = runTest {
        val pageStarted = CompletableDeferred<Unit>()
        val releasePage = CountDownLatch(1)
        server { request ->
            if (request.requestUrl?.encodedPath == "/api/movies") {
                pageStarted.complete(Unit)
                check(releasePage.await(10, TimeUnit.SECONDS))
                TestJson.page(TestJson.listItem(7, resumePositionMs = 720_000), TestJson.listItem(8, resumePositionMs = 60_000))
            } else if (request.requestUrl?.encodedPath == "/api/movies/8/progress") {
                """{"resumePositionMs":120000,"watched":true}"""
            } else null
        }.use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            withLibrary(api) { viewModel ->
                try {
                    pageStarted.await()
                    complete(api, 7)
                    complete(api, 8)
                } finally {
                    releasePage.countDown()
                }
                val posters = viewModel.uiState.first { it.items.isNotEmpty() }.items
                assertEquals(listOf(7L, 8L), posters.map { it.id })
                assertTrue(posters.all { it.watched })
                assertNull(posters[0].resumePositionMs)
                assertEquals(120_000L, posters[1].resumePositionMs)
            }
        }
    }

    @Test fun sameOriginProfileSwitchDiscardsTheOldPagesAndLateWrites() = runTest {
        val oldPageStarted = CompletableDeferred<Unit>()
        val oldWriteStarted = CompletableDeferred<Unit>()
        val releaseOldRequests = CountDownLatch(1)
        server { request ->
            if (request.getHeader(PROFILE_SESSION_HEADER) != "alice") return@server null
            when (request.requestUrl?.encodedPath) {
                "/api/movies" -> {
                    oldPageStarted.complete(Unit)
                    check(releaseOldRequests.await(10, TimeUnit.SECONDS))
                    TestJson.page(TestJson.listItem(7, title = "Alice"))
                }
                "/api/movies/7/progress" -> {
                    oldWriteStarted.complete(Unit)
                    check(releaseOldRequests.await(10, TimeUnit.SECONDS))
                    COMPLETED
                }
                else -> null
            }
        }.use { server ->
            var token = "alice"
            val tokenFor: (HttpUrl) -> String? = { token }
            val client = OkHttpClient.Builder().addInterceptor(ProfileSessionInterceptor(tokenFor) { _, _ -> }).build()
            val api = OttlibApi(client, tokenFor) { server.url("/") }
            val viewers = MutableStateFlow(api.watchViewer())
            withLibrary(api, viewers) { viewModel ->
                try {
                    oldPageStarted.await()
                    val oldWrite = async { complete(api, 7) }
                    oldWriteStarted.await()
                    token = "bob"
                    viewers.value = api.watchViewer()

                    val current = viewModel.uiState.first { it.items.any { item -> item.title == "Title 7" } }
                    assertEquals(720_000L, current.items.single().resumePositionMs)
                    releaseOldRequests.countDown()
                    oldWrite.await()
                    runCurrent()

                    val item = viewModel.uiState.value.items.single()
                    assertEquals("Title 7", item.title)
                    assertFalse(item.watched)
                    assertEquals(720_000L, item.resumePositionMs)
                    assertEquals(0L, api.watchedEdits.value.revision)
                } finally {
                    releaseOldRequests.countDown()
                }
            }
        }
    }

    @Test fun deletedCopyLeavesItsNeighbourFocusedAndCountUpdated() = runTest {
        server { request ->
            when (request.requestUrl?.encodedPath) {
                "/api/movies" -> TestJson.page(TestJson.listItem(5), TestJson.listItem(7), TestJson.listItem(9))
                "/api/movies/7/file" -> """{"survivorId":9}"""
                else -> null
            }
        }.use { server ->
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            withLibrary(api) { vm ->
                vm.uiState.first { it.items.size == 3 }
                vm.lastFocusedId = 7L
                api.deleteConfirmedCopy(7, checkNotNull(api.watchViewer()))
                val changed = vm.uiState.first { it.items.size == 2 }
                assertEquals(listOf(5L, 9L), changed.items.map { it.id })
                assertEquals(2, changed.total)
                assertEquals(9L, vm.lastFocusedId)
            }
        }
    }

    @Test fun failedCursorWaitsForRetryWithoutDroppingEarlierItems() = runTest {
        val calls = java.util.concurrent.atomic.AtomicInteger()
        server { request ->
            if (request.requestUrl?.encodedPath != "/api/movies") null
            else when (calls.incrementAndGet()) {
                1 -> """{"items":[${TestJson.listItem(7)}],"nextCursor":"more","total":2}"""
                2 -> "invalid page"
                else -> TestJson.page(TestJson.listItem(8))
            }
        }.use { server ->
            withLibrary(OttlibApi(OkHttpClient()) { server.url("/") }) { vm ->
                val failed = vm.uiState.first { it.error != null }
                assertEquals("more", failed.nextCursor)
                assertEquals(7L, failed.items.single().id)
                repeat(5) { vm.loadMore() }
                runCurrent()
                assertEquals(2, calls.get())
                vm.retry()
                vm.retry()
                val retried = vm.uiState.first { it.items.size == 2 }
                assertNull(retried.error)
                assertEquals(3, calls.get())
            }
        }
    }

    private suspend fun TestScope.withLibrary(
        api: OttlibApi,
        viewers: MutableStateFlow<WatchViewer?> = MutableStateFlow(api.watchViewer()),
        test: suspend (LibraryViewModel) -> Unit,
    ) {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val store = ViewModelStore()
        try {
            val sync = LibrarySync(backgroundScope, { ScanStatus("idle") }, { ScanStatus("idle") })
            val viewModel = LibraryViewModel(api, sync, viewerChanges = viewers)
            store.put("library", viewModel)
            test(viewModel)
        } finally {
            store.clear()
            Dispatchers.resetMain()
        }
    }

    private suspend fun complete(api: OttlibApi, id: Long) =
        api.saveProgress(id, PlaybackProgressUpdate(7_200_000, 7_200_000))

    private fun server(response: (RecordedRequest) -> String? = { null }) = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                MockResponse().setBody(response(request) ?: when (request.requestUrl?.encodedPath) {
                    "/api/movies/filter-options" -> """{"genres":[],"actors":[],"resolutions":[],"audioLanguages":[]}"""
                    "/api/movies" -> TestJson.page(TestJson.listItem(7, resumePositionMs = 720_000))
                    else -> COMPLETED
                })
        }
        start()
    }

    private companion object {
        const val COMPLETED = """{"resumePositionMs":null,"watched":true}"""
    }
}
