package dev.ottlib.core.presentation.player

import androidx.media3.common.PlaybackException
import org.junit.Assert.*
import org.junit.Test

class DecoderRecoveryTest {
    @Test fun disabledOrNetworkFailureNeverTriggersConversion() {
        val recovery = DecoderRecovery()
        assertFalse(recovery.claim(PlaybackProblem.UnsupportedVideo("video")))
        recovery.enabled = true
        assertFalse(recovery.claim(PlaybackProblem.Error("network"), PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT))
        assertTrue(recovery.claim(PlaybackProblem.Error("decoder"), PlaybackException.ERROR_CODE_DECODING_FAILED))
        assertFalse(recovery.claim(PlaybackProblem.UnsupportedVideo("again")))
    }

    @Test fun audioFailureTriesVideoCopyOnceAndRefusalCannotLoop() {
        val recovery = DecoderRecovery().apply { enabled = true }
        val audio = PlaybackProblem.UnsupportedAudio("audio")
        assertTrue(recovery.claim(audio))
        val request = requireNotNull(serverFallbackRequest(audio, 32500))
        assertEquals(32500L, request.startMs)
        assertTrue(request.video.isNotEmpty())
        assertFalse(recovery.claim(PlaybackProblem.ServerUnavailable("busy", audio)))
        assertFalse(recovery.claim(audio))
    }
}
