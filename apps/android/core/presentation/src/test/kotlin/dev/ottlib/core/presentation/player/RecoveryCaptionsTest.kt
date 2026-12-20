package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.MediaTrack
import dev.ottlib.core.model.PlaybackSource
import dev.ottlib.core.model.SubtitleSource
import dev.ottlib.core.model.TrackChoice
import dev.ottlib.core.model.TrackIdentity
import org.junit.Assert.*
import org.junit.Test

class RecoveryCaptionsTest {
    private fun track(order: Int, codec: String) = MediaTrack("subtitle", "embedded", order, null, null, codec, null, null, false, false, false)
    private val tracks = listOf(track(3, "PGS"), track(7, "SRT"))
    private val text = SubtitleSource("/api/movies/1/subtitles/embedded/7.vtt?key=test", null, "WEBVTT", null, false, false)
    private val hls = PlaybackSource("hls", "/stream", "video/mp4", null, null, listOf(text))

    @Test fun textUsesIssuedExtractionEndpointAndOffSkipsIt() {
        val choice = TrackChoice(subtitle = TrackIdentity(codec = "application/x-subrip"))
        assertEquals(text, recoveryCaptions(choice, tracks)?.extraction(hls))
        assertNull(recoveryCaptions(choice.copy(subtitlesOff = true), tracks)?.extraction(hls))
    }

    @Test fun selectedImageRequiresConfirmedBurnIn() {
        val choice = TrackChoice(subtitle = TrackIdentity(codec = "application/pgs"))
        val captions = requireNotNull(recoveryCaptions(choice, tracks))
        assertEquals(3, captions.burnOrder)
        assertTrue(runCatching { captions.extraction(hls) }.isFailure)
        assertNull(captions.extraction(hls.copy(burnSubtitleOrder = 3)))
    }
}
