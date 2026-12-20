package dev.ottlib.tv.ui.player

import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.ViewGroup
import android.widget.FrameLayout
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
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import dev.ottlib.tv.ProjectorPlayback

/** On GP01 the projector unpacks the video surface. Android overlays are already screen-wide. */
@OptIn(UnstableApi::class)
@Composable
internal fun ProjectorCaptions(view: PlayerView, player: Player, controlsVisible: Boolean) {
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
    // Keep Media3's own view, styling, and timing. Put it above the controls in
    // a clipping parent so the second eye never draws outside the video area.
    val host = remember(view) { FrameLayout(view.context) }
    AndroidView(factory = { host }, modifier = Modifier.fillMaxSize())
    DisposableEffect(host, subtitles) {
        val original = subtitles.parent as ViewGroup
        val index = original.indexOfChild(subtitles)
        val params = subtitles.layoutParams
        original.removeView(subtitles)
        host.addView(subtitles)
        onDispose {
            host.removeView(subtitles)
            original.addView(subtitles, index.coerceAtMost(original.childCount), params)
        }
    }
    DisposableEffect(subtitles, player, stereo) {
        val listener = object : Player.Listener {
            override fun onCues(cueGroup: CueGroup) {
                val pair = cueGroup.cues.singleOrNull()?.paired(stereo) == true
                subtitles.scaleX = if (pair && stereo == StereoLayout.SideBySide) 2f else 1f
                subtitles.scaleY = if (pair && stereo == StereoLayout.TopBottom) 2f else 1f
            }
        }
        subtitles.pivotX = 0f
        subtitles.pivotY = 0f
        listener.onCues(player.currentCues)
        player.addListener(listener)
        onDispose {
            player.removeListener(listener)
            subtitles.scaleX = 1f
            subtitles.scaleY = 1f
            subtitles.resetPivot()
        }
    }
    DisposableEffect(subtitles, controlsVisible) {
        subtitles.translationY = if (controlsVisible) -0.22f * view.height else 0f
        onDispose { subtitles.translationY = 0f }
    }
}

@OptIn(UnstableApi::class)
private fun Cue.paired(layout: StereoLayout): Boolean {
    val image = bitmap ?: return false
    val extent = if (layout == StereoLayout.SideBySide) size else bitmapHeight
    return isStereoPair(layout, image.width, image.height, extent) { y, row ->
        image.getPixels(row, 0, image.width, 0, y, image.width, 1)
    }
}
