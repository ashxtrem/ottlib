package dev.ottlib.tv.ui.player

import kotlin.math.min

/** Dimensions in display pixels after unpacking one eye, before the viewer's size preference. */
internal data class CaptionPlacement(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
    val paddingX: Float,
    val paddingY: Float,
)

/**
 * Leave an opaque margin around the lettering. Use the existing lower letterbox
 * bar when that needs at most a modest size reduction. Full-height pictures
 * keep their framing and get a small caption background instead.
 */
internal fun placeStereoCaption(
    screenWidth: Int,
    screenHeight: Int,
    captionWidth: Float,
    captionHeight: Float,
    pictureBottom: Float,
    controlsVisible: Boolean,
    sizePercent: Int,
    bottomPercent: Int,
): CaptionPlacement {
    val w = screenWidth.toFloat()
    val h = screenHeight.toFloat()
    val padX = h * .018f
    val padY = h * .010f
    val margin = if (controlsVisible) .25f else stereoBottomMargin(bottomPercent)
    val bottom = h * (1f - margin) - padY
    val maxScale = min((w * .94f - 2 * padX) / captionWidth, (bottom - padY - h * .03f) / captionHeight)
    val scale = min(sizePercent / 100f, maxScale)
    val barScale = (bottom - pictureBottom - padY) / captionHeight
    val fit = if (!controlsVisible && barScale in (scale * .8f)..scale) barScale else scale
    val halfWidth = captionWidth * fit / 2f
    return CaptionPlacement(w / 2f - halfWidth, bottom - captionHeight * fit, w / 2f + halfWidth, bottom, padX, padY)
}

// Keep the usual 8% text margin closer to the lower edge in stereo. Higher
// custom margins still allow viewers to move captions up deliberately.
internal fun stereoBottomMargin(percent: Int): Float = .02f + (percent - 8).coerceIn(0, 16) / 100f
