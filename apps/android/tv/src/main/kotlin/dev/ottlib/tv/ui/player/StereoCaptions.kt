package dev.ottlib.tv.ui.player

import kotlin.math.roundToInt

internal enum class StereoLayout { SideBySide, TopBottom }

internal fun stereoLayout(value: Int): StereoLayout? = when (value) {
    1 -> StereoLayout.SideBySide
    2 -> StereoLayout.TopBottom
    else -> null
}

/**
 * A PGS bitmap can be a tight crop of the composition. The second copy starts
 * half a *screen* away, not halfway through that crop. Check the ink itself so
 * a wide ordinary caption (or two speakers) is never split just for its width.
 */
internal fun isStereoPair(
    layout: StereoLayout,
    width: Int,
    height: Int,
    extent: Float,
    readRow: (Int, IntArray) -> Unit,
): Boolean {
    if (extent !in 0.5f..1f || width <= 0 || height <= 0) return false
    val horizontal = layout == StereoLayout.SideBySide
    val length = if (horizontal) width else height
    val offset = (length * 0.5f / extent).roundToInt()
    if (offset >= length) return false
    val rows = if (horizontal) height else height - offset
    val first = IntArray(width)
    val second = if (horizontal) first else IntArray(width)
    var ink = 0
    // Bound the work on the player thread for full-frame HD/UHD bitmaps.
    for (y in 0 until rows step (rows / 64).coerceAtLeast(1)) {
        readRow(y, first)
        if (!horizontal) readRow(y + offset, second)
        for (x in 0 until width) {
            val other = if (horizontal) x + offset else x
            if (horizontal && x >= offset) break
            val a = first[x]
            val b = if (other < width) second[other] else 0
            if ((a or b) ushr 24 < 32) continue
            if (a != b) return false
            ink++
        }
    }
    return ink >= 8
}
