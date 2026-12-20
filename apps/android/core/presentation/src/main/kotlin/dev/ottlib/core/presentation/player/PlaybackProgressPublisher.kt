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
    private val permitted: (WatchViewer) -> Boolean = { true },
    private val launchKey: (WatchViewer) -> String? = { null },
) {
    internal class Session(val viewer: WatchViewer, val movieId: Long)
    private class TitleState(var session: Session? = null, var revision: Long = 0)
    private val lock = Any()
    private val titles = mutableMapOf<Long, TitleState>()

    private fun title(movieId: Long): TitleState = titles.getOrPut(movieId) { TitleState() }

    internal fun start(viewer: WatchViewer, movieId: Long): Session = synchronized(lock) {
        val session = Session(viewer, movieId)
        if (viewer == api.watchViewer()) {
            val state = title(movieId)
            state.session = session
            state.revision++
        }
        session
    }

    /** An acknowledged retry belongs to the existing local playback if one is open. */
    internal fun replay(viewer: WatchViewer, movieId: Long): Session = synchronized(lock) {
        titles[movieId]?.session?.takeIf { it.viewer == viewer } ?: start(viewer, movieId)
    }

    fun clear() = synchronized(lock) {
        titles.clear()
        publisher.clear()
    }

    private fun isCurrent(session: Session): Boolean =
        titles[session.movieId]?.session === session && session.viewer == api.watchViewer() && permitted(session.viewer)

    internal fun progress(session: Session, movie: Movie, durationMs: Long, result: PlaybackProgressResult) {
        synchronized(lock) {
            if (!result.applied || !isCurrent(session)) return
            val resume = result.resumePositionMs
            if (resume == null) publisher.remove(movie.id)
            else publisher.upsert(ContinueWatchingEntry(movie.id, movie.title, api.resolve(movie.posterUrl, session.viewer), resume, durationMs,
                scope = launchKey(session.viewer), showKey = movie.showKey, season = movie.season, episode = movie.episode))
            title(movie.id).revision++
        }
    }

    internal suspend fun completion(session: Session, nextMovieId: Long?) {
        val nextRevision = synchronized(lock) {
            if (!isCurrent(session)) return
            publisher.remove(session.movieId)
            title(session.movieId).revision++
            nextMovieId?.let { title(it).revision }
        }
        if (nextMovieId == null) return
        val queued = api.continueWatching(viewer = session.viewer).find { it.id == nextMovieId } ?: return
        val episode = if (queued.showKey != null && launchKey(session.viewer) != null) {
            runCatching { api.movie(nextMovieId, session.viewer) }.getOrNull() ?: return
        } else null
        synchronized(lock) {
            if (!isCurrent(session)) return
            val state = title(nextMovieId)
            if (state.revision != nextRevision) return
            publisher.upsert(ContinueWatchingEntry(queued.id, queued.title, api.resolve(queued.posterUrl, session.viewer),
                queued.resumePositionMs ?: 0, queued.durationMs ?: 0, nextUp = queued.nextUp != null,
                scope = launchKey(session.viewer), showKey = queued.showKey, season = episode?.season, episode = episode?.episode))
            state.revision++
        }
    }
}
