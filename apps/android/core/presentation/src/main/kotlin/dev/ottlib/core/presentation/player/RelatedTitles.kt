package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Recommendation
import dev.ottlib.core.model.hideKey
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import kotlinx.coroutines.CancellationException

/** End-screen recommendations are details links, never queue successors. */
internal suspend fun OttlibApi.relatedTitles(viewer: WatchViewer, id: Long, hidden: Set<String>): List<Recommendation> {
    if (viewer != watchViewer()) return emptyList()
    return try {
        val rows = recommendations(id, limit = 12, viewer = viewer)
        if (viewer != watchViewer()) emptyList() else rows.filter {
            !it.movie.missing && it.movie.id != id && it.movie.hideKey() !in hidden
        }.take(5)
    } catch (error: CancellationException) { throw error }
    catch (_: Exception) { emptyList() }
}
