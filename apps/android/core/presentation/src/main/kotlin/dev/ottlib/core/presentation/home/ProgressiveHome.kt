package dev.ottlib.core.presentation.home

import dev.ottlib.core.network.MovieQuery
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.toPosterItem
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

/** All order changes and publications run on the caller's Main dispatcher. */
internal suspend fun loadHomeRows(
    api: OttlibApi,
    viewer: WatchViewer,
    previous: List<HomeRow>,
    onError: (String, String) -> Unit,
    publish: (List<String>, HomeRow?, Boolean) -> Unit,
) {
    val resolve: (String?) -> String? = { api.resolve(it, viewer) }
    val primary = listOf(HomeViewModel.CONTINUE_KEY, "recent", HomeViewModel.UNWATCHED_KEY)
    var shelves = previous.map { it.key }.filter { it.startsWith("shelf-") }
    var genres = previous.map { it.key }.filter { it.startsWith("genre-") }
    fun order() = primary + shelves + genres
    val optional = Semaphore(3)
    suspend fun attempt(title: String, block: suspend () -> Unit) {
        try { block() }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) { onError(title, error.userMessage()) }
    }

    coroutineScope {
        launch {
            attempt("Continue watching") {
                val items = api.continueWatching(20, viewer).map { item ->
                    val poster = item.toPosterItem(resolve)
                    if (item.resumePositionMs == 0L) poster.copy(
                        badge = if (item.nextUp == "episode") "Next episode" else "Up next",
                        resumePositionMs = null,
                    ) else poster
                }
                publish(order(), HomeRow(primary.first(), "Continue watching", items), false)
            }
        }
        listOf("Recently added", "Unwatched").forEachIndexed { index, title ->
            launch {
                attempt(title) {
                    val query = MovieQuery(sort = MovieSort.Added, watched = if (index == 1) false else null, limit = 30)
                    val items = api.movies(query, viewer).items.map { it.toPosterItem(resolve) }
                    publish(order(), HomeRow(primary[index + 1], title, items), false)
                }
            }
        }
        launch {
            attempt("Shelves") {
                val summaries = api.shelves(viewer).filter { it.movieCount > 0 }
                shelves = summaries.map { "shelf-${it.id}" }
                summaries.forEach { summary ->
                    launch {
                        attempt(summary.name) {
                            val shelf = optional.withPermit { api.shelf(summary.id, viewer) }
                            val items = shelf.movies.filterNot { it.missing }.map { it.toPosterItem(resolve) }
                            publish(order(), HomeRow("shelf-${shelf.id}", shelf.name, items), false)
                        }
                    }
                }
            }
        }
        launch {
            attempt("Genres") {
                val available = HomeViewModel.homeGenres(api.filterOptions(viewer).genres)
                genres = available.map { "genre-$it" }
                available.forEach { genre ->
                    launch {
                        attempt(genre) {
                            val query = MovieQuery(genre = genre, sort = MovieSort.Added, limit = 24)
                            val items = optional.withPermit { api.movies(query, viewer) }.items.map { it.toPosterItem(resolve) }
                            publish(order(), HomeRow("genre-$genre", genre, items), false)
                        }
                    }
                }
            }
        }
    }
    publish(order(), null, true)
}
