package dev.ottlib.core.presentation.compare

import androidx.lifecycle.ViewModelStore
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.ContinueWatchingPublisher
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.TestJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CompareSafetyTest {
    private val details = """{"movies":[${TestJson.movie(2)},${TestJson.movie(3)}],"deletableIds":[1,3]}"""
    private val permission = """{"localOnly":false,"canMaintain":true}"""

    private fun compare(
        initial: String = details,
        run: suspend (CompareViewModel, MockWebServer, CopyComparison) -> Unit,
    ) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val store = ViewModelStore()
        MockWebServer().use { server ->
            try {
                server.enqueue(MockResponse().setBody(TestJson.movie(1)))
                server.enqueue(MockResponse().setBody(initial))
                if (initial.startsWith("[")) server.enqueue(MockResponse().setBody(initial))
                server.start()
                val api = OttlibApi(OkHttpClient()) { server.url("/") }
                val vm = CompareViewModel(api, ContinueWatchingPublisher.None, backgroundScope, 1)
                store.put("compare", vm)
                val loaded = vm.comparison.first { it !is LoadState.Loading } as LoadState.Loaded
                run(vm, server, loaded.value)
            } finally {
                store.clear()
                Dispatchers.resetMain()
            }
        }
    }

    @Test fun legacyListIsReadOnly() = compare("[${TestJson.movie(2)}]") { vm, server, comparison ->
        assertTrue(comparison.deletableIds.isEmpty())
        vm.delete(1)
        assertFalse(vm.deleting.value)
        assertEquals(3, server.requestCount)
    }

    @Test fun confirmedDeleteNavigatesToServerSurvivorEvenWhenListedLast() = compare { vm, server, comparison ->
        assertFalse(comparison.eligible(2))
        vm.delete(2)
        assertFalse(vm.deleting.value)
        server.enqueue(MockResponse().setBody(permission))
        server.enqueue(MockResponse().setBody(details))
        server.enqueue(MockResponse().setBody("""{"survivorId":3}"""))
        vm.delete(1)
        assertEquals(1L, vm.pendingDelete.value?.movieId)
        assertTrue(vm.deleting.value)
        vm.delete(3)
        assertEquals(1L, vm.pendingDelete.value?.movieId)
        vm.delete(1)
        assertEquals(CompareEvent.OpenOther(3), vm.events.first())
        repeat(4) { server.takeRequest() }
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/movies/1/file?comparison=details", request.path)
        assertEquals("""{"confirmed":true}""", request.body.readUtf8())
        assertEquals(5, server.requestCount)
    }

    @Test fun deniedMaintenanceRefreshesWithoutDeleting() = compare { vm, server, _ ->
        server.enqueue(MockResponse().setBody("""{"localOnly":true,"canMaintain":false}"""))
        server.enqueue(MockResponse().setBody(TestJson.movie(1)))
        server.enqueue(MockResponse().setBody(details))
        vm.delete(1)
        vm.deleteError.first { it != null }
        assertNull(vm.pendingDelete.value)
        assertFalse(vm.deleting.value)
        vm.comparison.first { it is LoadState.Loaded }
        assertEquals(5, server.requestCount)
        repeat(5) { assertEquals("GET", server.takeRequest().method) }
    }
}
