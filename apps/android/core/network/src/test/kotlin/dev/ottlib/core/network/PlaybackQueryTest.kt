package dev.ottlib.core.network

import dev.ottlib.core.model.PlaybackRequest
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Test

class PlaybackQueryTest {
    @Test
    fun recoverySendsTheHeightCapAndExplicitEncodeFlag() {
        val request = PlaybackRequest(audio = listOf("aac"), hdr = false, maxHeight = 1080, startMs = 5000, forceVideoTranscode = true)
        val url = request.applyTo("http://localhost/api/movies/1/playback".toHttpUrl().newBuilder()).build()
        assertEquals("audio=aac&hdr=false&maxHeight=1080&startMs=5000&forceVideoTranscode=true", url.encodedQuery)
    }
}
