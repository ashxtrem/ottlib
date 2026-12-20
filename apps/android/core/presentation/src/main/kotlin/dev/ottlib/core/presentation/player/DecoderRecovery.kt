package dev.ottlib.core.presentation.player

import androidx.media3.common.PlaybackException
import dev.ottlib.core.model.MediaTrack
import dev.ottlib.core.model.TrackIdentity
import dev.ottlib.core.player.TrackMatcher

class DecoderRecovery {
    var enabled = false
    private var attempted = false

    fun claim(problem: PlaybackProblem, code: Int? = null): Boolean {
        if (!enabled || attempted) return false
        val supported = when (problem) {
            is PlaybackProblem.UnsupportedAudio, is PlaybackProblem.UnsupportedVideo -> true
            is PlaybackProblem.Error -> problem.audioOutput || (code != null && code in decoderFailures)
            is PlaybackProblem.ServerUnavailable -> false
        }
        if (supported) attempted = true
        return supported
    }

    private companion object {
        val decoderFailures = setOf(
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
        )
    }
}

internal fun selectedOrder(selected: TrackIdentity?, tracks: List<MediaTrack>): Int? {
    selected ?: return null
    val audio = tracks.filter { it.isAudio }
    val index = TrackMatcher.bestMatch(selected, audio.map { TrackIdentity(
        it.language?.let(androidx.media3.common.util.Util::normalizeLanguageCode), it.title, it.codec, it.channels,
    ) }) ?: return null
    return audio[index].order
}
