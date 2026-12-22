package dev.ottlib.core.presentation.suggestions

import androidx.lifecycle.ViewModelStore
import dev.ottlib.core.network.OttlibApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SuggestionsViewModelTest {
    private fun suggestion(id: String, type: String, year: Int?, rating: Double?, role: String?) =
        """{"tmdbId":"$id","mediaType":"$type","title":"Title $id","year":$year,"posterUrl":"/media/posters/$id.jpg","rating":$rating,"role":${role?.let { "\"$it\"" }}}"""

    private fun withModel(source: SuggestionSource, response: MockResponse, block: suspend TestScope.(SuggestionsViewModel, MockWebServer) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val server = MockWebServer().apply { enqueue(response); start() }
        val store = ViewModelStore()
        try {
            val viewModel = SuggestionsViewModel(OttlibApi(OkHttpClient()) { server.url("/") }, source)
            store.put("suggestions", viewModel)
            block(viewModel, server)
        } finally {
            store.clear()
            testScheduler.advanceUntilIdle()
            server.shutdown()
            Dispatchers.resetMain()
        }
    }

    @Test fun aPersonsTitlesCarryFactsRoleAndAbsolutePosters() = withModel(
        SuggestionSource.Person("Penélope Cruz"),
        MockResponse().setBody("[${suggestion("1", "movie", 2006, 7.31, "Sophie")},${suggestion("2", "tv", 2017, null, null)}]"),
    ) { viewModel, server ->
        val items = viewModel.items.first { it.isNotEmpty() }
        assertEquals(listOf("2006 · ★ 7.3", "TV · 2017"), items.map { it.facts })
        assertEquals(listOf("as Sophie", null), items.map { it.role })
        assertEquals(listOf("movie-1", "tv-2"), items.map { it.key })
        assertEquals(server.url("/media/posters/1.jpg").toString(), items.first().posterUrl)
        val url = server.takeRequest().requestUrl!!
        assertEquals("/api/people/suggestions", url.encodedPath)
        assertEquals("Penélope Cruz", url.queryParameter("name"))
    }

    @Test fun aTitleAsksForItsOwnSuggestions() = withModel(SuggestionSource.Title(7), MockResponse().setBody("[${suggestion("1", "movie", null, null, null)}]")) { viewModel, server ->
        assertEquals("", viewModel.items.first { it.isNotEmpty() }.single().facts)
        assertEquals("/api/movies/7/suggestions", server.takeRequest().path)
    }

    @Test fun anOlderServerLeavesTheListEmpty() = withModel(SuggestionSource.Title(7), MockResponse().setResponseCode(404)) { viewModel, server ->
        testScheduler.advanceUntilIdle()
        server.takeRequest()
        testScheduler.advanceUntilIdle()
        assertTrue(viewModel.items.value.isEmpty())
    }
}
