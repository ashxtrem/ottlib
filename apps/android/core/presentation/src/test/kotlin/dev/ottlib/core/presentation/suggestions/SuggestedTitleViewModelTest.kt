package dev.ottlib.core.presentation.suggestions

import androidx.lifecycle.ViewModelStore
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.details.MissingPart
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
import org.junit.Assert.assertNull
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SuggestedTitleViewModelTest {
    private val card = SuggestedTitle("tv", "39852", "The Sinner", 2017, null, "TV · 2017")
    private val body = """{"tmdbId":"39852","mediaType":"tv","title":"The Sinner","year":2017,"posterUrl":"/media/posters/a.jpg","rating":7.36,"overview":"A detective.","backdropUrl":null,
        "logoUrl":null,"genres":["Crime"],"directors":[],"cast":[{"name":"Jessica Biel","photoUrl":"/media/people/b.jpg","inLibrary":true},{"name":"Bill Pullman","photoUrl":null,"inLibrary":false}],
        "runtime":45,"ratings":[],"imdbId":"tt6048596","trailerKey":null}"""

    private fun withModel(vararg responses: MockResponse, block: suspend TestScope.(SuggestedTitleViewModel, MockWebServer) -> Unit) = runTest {
        Dispatchers.setMain(StandardTestDispatcher(testScheduler))
        val server = MockWebServer().apply { responses.forEach(::enqueue); start() }
        val store = ViewModelStore()
        try {
            val viewModel = SuggestedTitleViewModel(OttlibApi(OkHttpClient()) { server.url("/") }, card)
            store.put("suggested", viewModel)
            block(viewModel, server)
        } finally {
            store.clear()
            testScheduler.advanceUntilIdle()
            server.shutdown()
            Dispatchers.resetMain()
        }
    }

    @Test fun detailsAreReadyToShow() = withModel(MockResponse().setBody(body)) { viewModel, server ->
        val details = (viewModel.details.first { it is LoadState.Loaded } as LoadState.Loaded).value
        assertEquals("TV  ·  2017  ·  45m  ·  ★ 7.4", details.meta)
        assertEquals(server.url("/media/posters/a.jpg").toString(), details.posterUrl)
        assertEquals(listOf(server.url("/media/people/b.jpg").toString(), null), details.cast.map { it.photoUrl })
        assertEquals(setOf("Jessica Biel"), details.actorsInLibrary)
        assertNull(details.backdropUrl)
        assertEquals("/api/suggestions/tv/39852", server.takeRequest().path)
    }

    @Test fun aFailureCanBeRetried() = withModel(
        MockResponse().setResponseCode(502).setBody("""{"error":"TMDb didn't answer. Try again in a moment."}"""), MockResponse().setBody(body),
    ) { viewModel, _ ->
        assertEquals("TMDb didn't answer. Try again in a moment.", (viewModel.details.first { it is LoadState.Failed } as LoadState.Failed).message)
        viewModel.load()
        assertEquals("A detective.", (viewModel.details.first { it is LoadState.Loaded } as LoadState.Loaded).value.overview)
    }

    @Test fun aMissingCollectionPartOpensAsAFilm() {
        val item = MissingPart("693134", "Dune: Part Two", 2024, "http://server/p.jpg").toSuggestedTitle()
        assertEquals("movie-693134", item.key)
        assertEquals("2024", item.facts)
    }
}
