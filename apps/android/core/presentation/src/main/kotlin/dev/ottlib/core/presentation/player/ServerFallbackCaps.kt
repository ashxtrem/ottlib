package dev.ottlib.core.presentation.player

import dev.ottlib.core.network.ApiException
import dev.ottlib.core.presentation.userMessage
import dev.ottlib.core.model.PlaybackRequest
import dev.ottlib.core.model.PlaybackSource

/**
 * What "Play via server" asks the server for after [problem], starting at [startMs]; null when it isn't offered.
 * No container is listed, so the answer is never the same direct file again.
 * - Unsupported audio or a failed audio output: the video already decodes here (every codec the server names, HDR as
 *   it is). Advertise no copyable audio codec so even failed AAC is re-encoded.
 * - Unsupported video or any other playback error: re-encode as H.264 up to 1080p with AAC.
 */
fun serverFallbackRequest(problem: PlaybackProblem, startMs: Long): PlaybackRequest? = when (problem) {
    is PlaybackProblem.UnsupportedAudio -> remux(startMs)
    is PlaybackProblem.Error -> if (problem.audioOutput) remux(startMs) else transcode(startMs)
    is PlaybackProblem.UnsupportedVideo -> transcode(startMs)
    is PlaybackProblem.ServerUnavailable -> null
}

private fun remux(startMs: Long) = PlaybackRequest(video = REMUX_VIDEO, hdr = true, startMs = startMs)
private fun transcode(startMs: Long) =
    // Leaving the video copy allowlist empty also requests an encode from servers that predate the explicit flag.
    PlaybackRequest(audio = SAFE_AUDIO, hdr = false, maxHeight = TRANSCODE_MAX_HEIGHT, startMs = startMs, forceVideoTranscode = true)

/** Whether the problem dialog offers "Play via server". */
val PlaybackProblem.offersServerFallback: Boolean get() = serverFallbackRequest(this, 0) != null

/** The problem whose choices the dialog shows: a refused fallback keeps the original problem's. */
val PlaybackProblem.choices: PlaybackProblem get() = if (this is PlaybackProblem.ServerUnavailable) original else this

/** Why the server's answer can't be used as a fallback (it can't convert the file), or null when it can. */
fun serverFallbackRefusal(source: PlaybackSource): String? = when {
    "ffmpeg-missing" in source.reasons -> "The server can't convert this file because ffmpeg isn't installed on it."
    source.kind != "hls" -> "The server offered no converted stream for this file."
    else -> null
}

internal fun conversionFailure(error: Exception): String = when ((error as? ApiException)?.errorCode) {
    "TRANSCODE_BUSY" -> "The server is busy. Try again when a conversion slot is available."
    "PLAYBACK_UNAVAILABLE" -> error.message ?: "Server video conversion is unavailable."
    else -> error.userMessage()
}

private val REMUX_VIDEO = listOf("h264", "hevc", "av1", "vp9")
private val SAFE_AUDIO = listOf("aac")
private const val TRANSCODE_MAX_HEIGHT = 1080
