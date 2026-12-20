@file:OptIn(UnstableApi::class)

package dev.ottlib.core.player

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener

data class TrackOption(
    val group: Int, val index: Int, val label: String, val audio: Boolean, val selected: Boolean, val supported: Boolean,
)

data class ControlState(
    val playing: Boolean, val position: Long, val duration: Long,
    val speed: Float?, val diagnostics: String, val tracks: List<TrackOption>,
)

/** Main-thread adapter. Only the immutable snapshot crosses into the transport and menus. */
class PlaybackController(private val player: ExoPlayer) : AnalyticsListener {
    private var decoder: String? = null
    private var dropped = 0

    fun start() = player.addAnalyticsListener(this)
    fun stop() = player.removeAnalyticsListener(this)

    override fun onVideoDecoderInitialized(eventTime: AnalyticsListener.EventTime, decoderName: String, initializedTimestampMs: Long, initializationDurationMs: Long) {
        decoder = decoderName
    }

    override fun onDroppedVideoFrames(eventTime: AnalyticsListener.EventTime, droppedFrames: Int, elapsedMs: Long) {
        dropped += droppedFrames
    }

    fun snapshot(): ControlState {
        val video = player.videoFormat
        val diagnostics = listOfNotNull(
            decoder ?: video?.sampleMimeType,
            video?.takeIf { it.width > 0 && it.height > 0 }?.let { "${it.width} × ${it.height}" },
            video?.bitrate?.takeIf { it > 0 }?.let { "${it / 1000} kb/s" },
            "$dropped dropped frames",
        ).joinToString("  ·  ")
        val tracks = player.currentTracks.groups.flatMapIndexed { groupIndex, group ->
            val audio = group.type == C.TRACK_TYPE_AUDIO
            if (!audio && group.type != C.TRACK_TYPE_TEXT) return@flatMapIndexed emptyList()
            (0 until group.length).map { index ->
                val format = group.getTrackFormat(index)
                val track = format.identity()
                val label = listOfNotNull(
                    track.language?.let(::languageName),
                    track.label,
                    track.channels?.let { "$it ch" },
                    track.codec,
                    if (!audio && !track.external) "embedded" else null,
                    if (format.selectionFlags and C.SELECTION_FLAG_FORCED != 0) "forced" else null,
                    if (format.roleFlags and C.ROLE_FLAG_DESCRIBES_MUSIC_AND_SOUND != 0) "SDH" else null,
                ).joinToString(" · ").ifBlank { "Track ${index + 1}" }
                TrackOption(groupIndex, index, label, audio, group.isTrackSelected(index), group.isTrackSupported(index))
            }
        }
        return ControlState(player.playWhenReady, player.currentPosition.coerceAtLeast(0), player.duration.coerceAtLeast(0),
            player.playbackParameters.speed.takeIf { player.isCommandAvailable(Player.COMMAND_SET_SPEED_AND_PITCH) },
            diagnostics, tracks)
    }

    fun toggle() { if (player.playWhenReady) player.pause() else player.play() }
    fun back() = player.seekBack()
    fun forward() = player.seekForward()
    fun speed(value: Float) = player.setPlaybackSpeed(value)

    fun select(option: TrackOption?) {
        val builder = player.trackSelectionParameters.buildUpon()
        if (option == null) builder.clearOverridesOfType(C.TRACK_TYPE_TEXT).setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        else {
            if (!option.supported || option !in snapshot().tracks) return
            val group = player.currentTracks.groups[option.group]
            builder.setTrackTypeDisabled(group.type, false).setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, option.index))
        }
        player.trackSelectionParameters = builder.build()
    }
}
