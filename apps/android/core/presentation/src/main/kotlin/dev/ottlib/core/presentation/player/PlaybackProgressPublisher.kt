package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.ContinueWatchingEntry
import dev.ottlib.core.presentation.ContinueWatchingPublisher

/** Mirrors accepted writes only while their original viewer is current. */
internal class PlaybackProgressPublisher(
    private val api: OttlibApi,
    private val publisher: ContinueWatchingPublisher,
) {
    fun progress(viewer: WatchViewer, movie: Movie, durationMs: Long, result: PlaybackProgressResult) {
        if (!result.applied || viewer != api.watchViewer()) return
        val resume = result.resumePositionMs
        if (resume == null) publisher.remove(movie.id)
        else publisher.upsert(ContinueWatchingEntry(movie.id, movie.title, api.resolve(movie.posterUrl, viewer), resume, durationMs))
    }

    suspend fun completion(viewer: WatchViewer, movieId: Long, nextMovieId: Long?) {
        if (viewer != api.watchViewer()) return
        publisher.remove(movieId)
        if (nextMovieId == null) return
        val queued = api.continueWatching(viewer = viewer).find { it.id == nextMovieId } ?: return
        if (viewer != api.watchViewer()) return
        publisher.upsert(ContinueWatchingEntry(queued.id, queued.title, api.resolve(queued.posterUrl, viewer),
            queued.resumePositionMs ?: 0, queued.durationMs ?: 0, nextUp = queued.nextUp != null))
    }
}
