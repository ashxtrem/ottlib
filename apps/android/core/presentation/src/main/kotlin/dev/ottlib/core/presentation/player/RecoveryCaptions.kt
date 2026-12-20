package dev.ottlib.core.presentation.player

import dev.ottlib.core.model.MediaTrack
import dev.ottlib.core.model.PlaybackSource
import dev.ottlib.core.model.SubtitleSource
import dev.ottlib.core.model.TrackChoice
import dev.ottlib.core.model.TrackIdentity
import dev.ottlib.core.player.TrackMatcher

private val imageCodecs = setOf("pgs", "hdmv_pgs_subtitle", "vobsub", "dvd_subtitle", "dvb_subtitle")
private val imageFormats = imageCodecs + setOf("application/pgs", "application/vobsub", "application/dvbsubs")

internal data class RecoveryCaptions(val textOrder: Int? = null, val burnOrder: Int? = null) {
    fun extraction(source: PlaybackSource): SubtitleSource? {
        if (burnOrder != null) check(source.burnSubtitleOrder == burnOrder) { "Server could not burn in the selected captions." }
        if (textOrder == null) return null
        return checkNotNull(source.subtitles.firstOrNull {
            it.url.substringBefore('?').endsWith("/subtitles/embedded/$textOrder.vtt")
        }) { "The server cannot extract the selected captions." }
    }
}

internal fun recoveryCaptions(choice: TrackChoice?, tracks: List<MediaTrack>): RecoveryCaptions? {
    if (choice == null || choice.subtitlesOff) return RecoveryCaptions()
    val selected = choice.subtitle?.takeUnless { it.external } ?: return RecoveryCaptions()
    val image = selected.codec?.lowercase()?.let(imageFormats::contains) == true
    val candidates = tracks.filter { it.isSubtitle && it.source == "embedded" && (it.codec?.lowercase()?.let(imageCodecs::contains) == true) == image }
    val index = TrackMatcher.bestMatch(selected, candidates.map {
        TrackIdentity(it.language?.let(androidx.media3.common.util.Util::normalizeLanguageCode), it.title, it.codec)
    }) ?: return null
    val order = candidates[index].order
    return if (image) RecoveryCaptions(burnOrder = order) else RecoveryCaptions(textOrder = order)
}
