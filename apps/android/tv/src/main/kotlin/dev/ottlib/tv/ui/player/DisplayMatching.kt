package dev.ottlib.tv.ui.player

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun matchesRate(refresh: Float, fps: Float): Boolean {
    if (!refresh.isFinite() || !fps.isFinite() || fps !in 15f..120f) return false
    if (refresh !in 15f..1000f) return false
    val multiple = (refresh / fps).roundToInt()
    return multiple >= 1 && abs(refresh - multiple * fps) < 0.03f
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

/** Set one same-resolution mode per foreground session and put the original preference back on exit. */
@Composable
fun MatchDisplay(player: ExoPlayer, enabled: Boolean) {
    if (!enabled) return
    val window = LocalContext.current.activity()?.window ?: return
    if (!LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.STARTED)) return
    DisposableEffect(player, window) {
        val original = window.attributes.preferredDisplayModeId
        var changed: Int? = null
        fun restore() {
            if (changed == window.attributes.preferredDisplayModeId) {
                runCatching { window.attributes = window.attributes.apply { preferredDisplayModeId = original } }
            }
        }
        val listener = object : Player.Listener {
            var attempted = false
            override fun onEvents(player: Player, events: Player.Events) = update()
            fun update() {
                if (player.playerError != null) { restore(); return }
                if (attempted || player.playbackState != Player.STATE_READY) return
                val display = window.decorView.display ?: return
                val fps = player.videoFormat?.frameRate?.takeIf { it > 0 } ?: return
                attempted = true
                val current = display.mode
                if (matchesRate(current.refreshRate, fps)) return
                val mode = display.supportedModes.filter {
                    it.physicalWidth == current.physicalWidth && it.physicalHeight == current.physicalHeight && matchesRate(it.refreshRate, fps)
                }.minByOrNull { it.refreshRate } ?: return
                runCatching {
                    changed = mode.modeId
                    window.attributes = window.attributes.apply { preferredDisplayModeId = mode.modeId }
                }
            }
        }
        player.addListener(listener)
        listener.update()
        onDispose {
            player.removeListener(listener)
            restore()
        }
    }
}
