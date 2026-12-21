package dev.ottlib.tv.ui.player

import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.View
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.common.Player
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import dev.ottlib.core.data.CaptionStyle
import dev.ottlib.core.model.PictureArea
import dev.ottlib.tv.ProjectorPlayback

/** On GP01 the projector unpacks the video surface. Android overlays are already screen-wide. */
@OptIn(UnstableApi::class)
@Composable
internal fun ProjectorCaptions(
    view: PlayerView,
    player: Player,
    controlsVisible: Boolean,
    captions: CaptionStyle,
    pictureArea: PictureArea?,
) {
    if (!ProjectorPlayback.isGp520) return
    val subtitles = view.subtitleView ?: return
    val resolver = view.context.contentResolver
    val key = ProjectorPlayback.MODE_SETTING
    var layout by remember(view) { mutableStateOf<StereoLayout?>(null) }
    fun refresh() {
        layout = try {
            stereoLayout(Settings.Global.getInt(resolver, key, 0))
        } catch (_: SecurityException) {
            null
        }
    }
    DisposableEffect(resolver) {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) = refresh()
        }
        try {
            resolver.registerContentObserver(Settings.Global.getUriFor(key), false, observer)
        } catch (_: SecurityException) {
            // Some firmware only permits reading on return from Picture settings.
        }
        refresh()
        onDispose { resolver.unregisterContentObserver(observer) }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { refresh() }

    val stereo = layout ?: return
    // Hide only the stock output. Media3 continues receiving cues so switching
    // back to 2D immediately restores the current subtitle, even while paused.
    val host = remember(view) { StereoCaptionView(view) }
    AndroidView(
        factory = { host },
        modifier = Modifier.fillMaxSize(),
        update = { it.configure(captions, controlsVisible, pictureArea) },
    )
    DisposableEffect(subtitles, player, stereo, host) {
        val previous = subtitles.visibility
        subtitles.visibility = View.INVISIBLE
        val listener = object : Player.Listener {
            override fun onCues(cueGroup: CueGroup) = host.show(cueGroup.cues, stereo)
        }
        listener.onCues(player.currentCues)
        player.addListener(listener)
        onDispose {
            player.removeListener(listener)
            subtitles.visibility = previous
        }
    }
}
