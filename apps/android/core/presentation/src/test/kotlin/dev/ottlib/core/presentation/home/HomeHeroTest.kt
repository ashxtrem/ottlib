package dev.ottlib.core.presentation.home

import androidx.lifecycle.ViewModelStore
import dev.ottlib.core.model.PROFILE_SESSION_HEADER
import dev.ottlib.core.model.ScanStatus
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.TestJson
import dev.ottlib.core.presentation.sync.LibrarySync
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@OptIn(ExperimentalCoroutinesApi::class)
class HomeHeroTest {
    /** Serves a home with the given Continue watching and Unwatched lists; every other row is empty. */
    private class FakeHome(var continueItems: List<String>, var unwatchedItems: List<String>) : Dispatcher() {
        var blockShelves: CountDownLatch? = null
        val movieFetches = AtomicInteger()
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.path!!
            val body = when {
                path.startsWith("/api/movies/continue-watching") -> "[${continueItems.joinToString(",")}]"
                path.startsWith("/api/movies/filter-options") -> """{"genres":[],"actors":[],"resolutions":[],"audioLanguages":[]}"""
                path.startsWith("/api/shelves") -> { blockShelves?.await(10, TimeUnit.SECONDS); "[]" }
                path.startsWith("/api/movies?") -> if ("watched=false" in path) TestJson.page(*unwatchedItems.toTypedArray()) else TestJson.page()
                else -> Regex("/api/movies/(\\d+)").matchEntire(path)?.let { movieFetches.incrementAndGet(); TestJson.movie(it.groupValues[1].toInt()) } ?: "{}"
            }
            return MockResponse().setBody(body)
        }
    }

    private fun withHome(home: FakeHome, hidden: MutableStateFlow<Set<String>> = MutableStateFlow(emptySet()), block: suspend TestScope.(HomeViewModel) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val server = MockWebServer()
        val store = ViewModelStore()
        server.dispatcher = home
        server.start()
        try {
            val api = OttlibApi(OkHttpClient()) { server.url("/") }
            val sync = LibrarySync(backgroundScope, { ScanStatus("idle") }, { ScanStatus("idle") })
            val viewModel = HomeViewModel(api, sync, hidden)
            store.put("home", viewModel)
            block(viewModel)
        } finally {
            store.clear()
            testScheduler.advanceUntilIdle()
            server.shutdown()
            Dispatchers.resetMain()
        }
    }

    private fun item(id: Int, resume: Long? = null) = TestJson.listItem(id, resumePositionMs = resume)

    @Test fun usefulRowsArriveBeforeShelvesReturn() {
        val latch = CountDownLatch(1)
        val fake = FakeHome(listOf(item(9, 1000)), emptyList()).apply { blockShelves = latch }
        withHome(fake) { vm ->
            try {
                val first = vm.rows.first { it is LoadState.Loaded } as LoadState.Loaded
                assertEquals(9L, first.value.first().items.single().id)
                assertEquals(1L, latch.count)
            } finally { latch.countDown() }
        }
    }

    @Test fun heroIsTheFirstContinueWatchingTitleWithItsDetails() = withHome(FakeHome(listOf(item(7, 600_000), item(8, 1_000)), listOf(item(1)))) { viewModel ->
        val hero = viewModel.hero.first { it?.overview != null }!!
        assertEquals(7L, hero.item.id)
        assertEquals("About 7", hero.overview)
        assertEquals("Resume at 10:00", hero.resumeLabel)
        assert(hero.backdropUrl!!.endsWith("/media/backdrops/7.jpg"))
        assert(hero.logoUrl!!.endsWith("/media/logos/7.png"))
    }

    @Test fun heroFallsBackToTheFirstUnwatchedTitle() = withHome(FakeHome(emptyList(), listOf(item(3), item(4)))) { viewModel ->
        val hero = viewModel.hero.first { it?.overview != null }!!
        assertEquals(3L, hero.item.id)
        assertNull(hero.resumeLabel)
    }

    @Test fun aHiddenTitleIsNeverTheHero() = withHome(FakeHome(listOf(item(7, 1_000), item(8, 1_000)), listOf(item(1))), MutableStateFlow(setOf("m:7"))) { viewModel ->
        assertEquals(8L, viewModel.hero.first { it?.overview != null }!!.item.id)
    }

    @Test fun hidingEveryContinueTitleMovesTheHeroToUnwatched() = withHome(FakeHome(listOf(item(7, 1_000)), listOf(item(1))), MutableStateFlow(setOf("m:7"))) { viewModel ->
        assertEquals(1L, viewModel.hero.first { it?.overview != null }!!.item.id)
    }

    @Test fun heroIsNullWithNoRows() = withHome(FakeHome(emptyList(), emptyList())) { viewModel ->
        viewModel.rows.first { it is LoadState.Loaded }
        assertNull(viewModel.hero.value)
    }

    @Test fun anUnchangedPickIsNotRefetched() {
        val home = FakeHome(emptyList(), listOf(item(1)))
        withHome(home) { viewModel ->
            assertEquals(1L, viewModel.hero.first { it?.overview != null }!!.item.id)
            // A second load brings another unwatched title; the first stays the hero and its movie is not fetched again.
            // The fake serves the new list from the next request on.
            home.unwatchedItems = listOf(item(1), item(5))
            viewModel.load()
            viewModel.rows.first { state -> (state as? LoadState.Loaded)?.value?.firstOrNull { it.key == "unwatched" }?.items?.size == 2 }
            testScheduler.advanceUntilIdle()
            assertEquals(1L, viewModel.hero.value!!.item.id)
            assertEquals(1, home.movieFetches.get())
        }
    }

    @Test fun lateRowsAndHeroDetailsDoNotCrossProfilesWithTheSameMovieId() = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val server = MockWebServer()
        val store = ViewModelStore()
        val oldHeroStarted = CompletableDeferred<Unit>()
        val oldRefreshStarted = CompletableDeferred<Unit>()
        val oldHeroReleased = CompletableDeferred<Unit>()
        val oldRefreshReleased = CompletableDeferred<Unit>()
        val newRowsStarted = CompletableDeferred<Unit>()
        val releaseOld = CountDownLatch(1)
        val releaseNew = CountDownLatch(1)
        val oldRowCalls = AtomicInteger()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val profile = checkNotNull(request.getHeader(PROFILE_SESSION_HEADER))
                check(profile == "Alice" || profile == "Bob")
                val body = when (request.requestUrl?.encodedPath) {
                    "/api/movies/continue-watching" -> {
                        if (profile == "Alice" && oldRowCalls.incrementAndGet() > 1) {
                            oldRefreshStarted.complete(Unit)
                            check(releaseOld.await(10, TimeUnit.SECONDS))
                            oldRefreshReleased.complete(Unit)
                        }
                        if (profile == "Bob") {
                            newRowsStarted.complete(Unit)
                            check(releaseNew.await(10, TimeUnit.SECONDS))
                        }
                        "[${TestJson.listItem(7, title = profile, resumePositionMs = 600_000)}]"
                    }
                    "/api/movies/7" -> {
                        if (profile == "Alice") {
                            oldHeroStarted.complete(Unit)
                            check(releaseOld.await(10, TimeUnit.SECONDS))
                            oldHeroReleased.complete(Unit)
                        }
                        TestJson.movie(7, overview = "About $profile")
                    }
                    "/api/movies/filter-options" -> """{"genres":[],"actors":[],"resolutions":[],"audioLanguages":[]}"""
                    "/api/movies" -> TestJson.page(TestJson.listItem(7, title = profile))
                    "/api/shelves" -> "[]"
                    else -> error("Unexpected path: ${request.path}")
                }
                return MockResponse().setBody(body)
            }
        }
        server.start()
        try {
            var token = "Alice"
            val client = OkHttpClient.Builder().addInterceptor(ProfileSessionInterceptor({ token }) { _, _ -> }).build()
            val api = OttlibApi(client, { token }) { server.url("/") }
            val viewers = MutableStateFlow(api.watchViewer())
            val sync = LibrarySync(backgroundScope, { ScanStatus("idle") }, { ScanStatus("idle") })
            val viewModel = HomeViewModel(api, sync, viewerChanges = viewers)
            store.put("home", viewModel)

            oldHeroStarted.await()
            assertEquals("Alice", viewModel.hero.first { it != null }?.item?.title)
            viewModel.load()
            oldRefreshStarted.await()

            token = "Bob"
            viewers.value = api.watchViewer()
            newRowsStarted.await()
            runCurrent()
            val partial = (viewModel.rows.value as? LoadState.Loaded)?.value.orEmpty()
            assertEquals(emptyList<String>(), partial.flatMap { it.items }.map { it.title }.filter { it != "Bob" })
            assertEquals(false, viewModel.hero.value?.item?.title == "Alice")

            releaseNew.countDown()
            val hero = viewModel.hero.first { it?.overview != null }
            assertEquals("Bob", hero?.item?.title)
            assertEquals("About Bob", hero?.overview)
            releaseOld.countDown()
            oldHeroReleased.await()
            oldRefreshReleased.await()
            runCurrent()
            val rows = (viewModel.rows.value as LoadState.Loaded).value
            assertEquals(setOf("Bob"), rows.flatMap { it.items }.map { it.title }.toSet())
            assertEquals("About Bob", viewModel.hero.value?.overview)
        } finally {
            releaseOld.countDown()
            releaseNew.countDown()
            store.clear()
            testScheduler.advanceUntilIdle()
            server.shutdown()
            Dispatchers.resetMain()
        }
    }
}
