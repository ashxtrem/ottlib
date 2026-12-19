package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.ContinueWatchingEntry
import dev.ottlib.core.presentation.ContinueWatchingPublisher

/** Mirrors accepted writes from the current viewer's latest local playback to Watch Next. */
class PlaybackProgressPublisher(
    private val api: OttlibApi,
    private val publisher: ContinueWatchingPublisher,
) {
    internal class Session(val viewer: WatchViewer, val movieId: Long)
    private val lock = Any()
    private val sessions = mutableMapOf<Long, Session>()

    internal fun start(viewer: WatchViewer, movieId: Long): Session = synchronized(lock) {
        Session(viewer, movieId).also { if (viewer == api.watchViewer()) sessions[movieId] = it }
    }

    fun clear() = synchronized(lock) {
        sessions.clear()
        publisher.clear()
    }

    private fun isCurrent(session: Session): Boolean =
        sessions[session.movieId] === session && session.viewer == api.watchViewer()

    internal fun progress(session: Session, movie: Movie, durationMs: Long, result: PlaybackProgressResult) = synchronized(lock) {
        if (!result.applied || !isCurrent(session)) return@synchronized
        val resume = result.resumePositionMs
        if (resume == null) publisher.remove(movie.id)
        else publisher.upsert(ContinueWatchingEntry(movie.id, movie.title, api.resolve(movie.posterUrl, session.viewer), resume, durationMs))
    }

    internal suspend fun completion(session: Session, nextMovieId: Long?) {
        val nextSession = synchronized(lock) {
            if (!isCurrent(session)) return
            publisher.remove(session.movieId)
            nextMovieId?.let(sessions::get)
        }
        if (nextMovieId == null) return
        val queued = api.continueWatching(viewer = session.viewer).find { it.id == nextMovieId } ?: return
        synchronized(lock) {
            if (!isCurrent(session) || sessions[nextMovieId] !== nextSession) return
            publisher.upsert(ContinueWatchingEntry(queued.id, queued.title, api.resolve(queued.posterUrl, session.viewer),
                queued.resumePositionMs ?: 0, queued.durationMs ?: 0, nextUp = queued.nextUp != null))
        }
    }
}
