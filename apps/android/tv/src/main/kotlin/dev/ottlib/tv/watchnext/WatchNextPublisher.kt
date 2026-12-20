package dev.ottlib.tv.watchnext

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram
import dev.ottlib.core.presentation.ContinueWatchingEntry
import dev.ottlib.core.presentation.ContinueWatchingPublisher

/**
 * Mirrors in-progress titles into the Android TV "Watch Next" row, keyed by movie id. Best effort:
 * launchers that don't expose the TV provider simply ignore it. Call from a background thread.
 */
class WatchNextPublisher(context: Context) : ContinueWatchingPublisher {
    private val resolver = context.applicationContext.contentResolver

    override fun upsert(entry: ContinueWatchingEntry) = safely {
        val episode = entry.showKey != null || entry.episode != null
        val identifier = if (entry.scope != null) "${entry.scope}:${entry.showKey ?: entry.movieId}" else entry.movieId.toString()
        val link = Uri.parse("ottlib://movie/${entry.movieId}").buildUpon().apply {
            entry.scope?.let { appendQueryParameter("scope", it) }
        }.build()
        val program = WatchNextProgram.Builder()
            .setType(if (episode) TvContractCompat.WatchNextPrograms.TYPE_TV_EPISODE else TvContractCompat.WatchNextPrograms.TYPE_MOVIE)
            .apply {
                entry.season?.let { setSeasonNumber(it) }
                entry.episode?.let { setEpisodeNumber(it) }
            }
            .setWatchNextType(if (entry.nextUp) TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_NEXT else TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
            .setLastEngagementTimeUtcMillis(System.currentTimeMillis())
            .setLastPlaybackPositionMillis(entry.positionMs.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
            .setDurationMillis(entry.durationMs.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
            .setTitle(entry.title)
            .apply { entry.posterUrl?.let { setPosterArtUri(Uri.parse(it)) } }
            .setPosterArtAspectRatio(TvContractCompat.PreviewProgramColumns.ASPECT_RATIO_2_3)
            .setIntentUri(link)
            .setInternalProviderId(identifier)
            .build()
        val existing = programId(entry.movieId, identifier)
        if (existing == null) resolver.insert(TvContractCompat.WatchNextPrograms.CONTENT_URI, program.toContentValues())
        else resolver.update(TvContractCompat.buildWatchNextProgramUri(existing), program.toContentValues(), null, null)
    }

    override fun remove(movieId: Long) = safely {
        programId(movieId)?.let { resolver.delete(TvContractCompat.buildWatchNextProgramUri(it), null, null) }
    }

    /** The provider only returns this app's own Watch Next programs, so this removes all of ours. */
    @SuppressLint("RestrictedApi")
    override fun clear() = safely {
        val ids = resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, WatchNextProgram.PROJECTION, null, null, null)?.use { cursor ->
            buildList { while (cursor.moveToNext()) add(WatchNextProgram.fromCursor(cursor).id) }
        }.orEmpty()
        ids.forEach { resolver.delete(TvContractCompat.buildWatchNextProgramUri(it), null, null) }
    }

    @SuppressLint("RestrictedApi")
    private fun programId(movieId: Long, identifier: String? = null): Long? =
        resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, WatchNextProgram.PROJECTION, null, null, null)?.use { cursor ->
            while (cursor.moveToNext()) {
                val program = WatchNextProgram.fromCursor(cursor)
                if ((identifier != null && program.internalProviderId == identifier) || program.intentUri?.lastPathSegment == movieId.toString()) return@use program.id
            }
            null
        }

    private inline fun safely(block: () -> Unit) {
        try { block() } catch (_: Exception) { /* No TV provider or permission on this launcher. */ }
    }
}
