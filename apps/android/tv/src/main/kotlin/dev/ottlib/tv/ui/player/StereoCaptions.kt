package dev.ottlib.tv.ui.player

import kotlin.math.abs
import kotlin.math.roundToInt

internal enum class StereoLayout { SideBySide, TopBottom }

private const val MAX_SCAN_LINES = 64
private const val MIN_ALPHA = 32
private const val MIN_INK_PIXELS = 8
private const val MIN_SIMILARITY = 0.90f

internal fun stereoLayout(value: Int): StereoLayout? = when (value) {
    1 -> StereoLayout.SideBySide
    2 -> StereoLayout.TopBottom
    else -> null
}

/**
 * A PGS bitmap can be a tight crop of the composition. Measure the expected
 * separation against the original canvas. Stereo depth can move one eye's
 * caption by several pixels, and each copy may be antialiased differently.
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
    val separation = ((if (horizontal) width else height) * 0.5f / extent).roundToInt()
    val split = if (horizontal) width / 2 else 0
    val rows = if (horizontal) height else height - separation
    if (rows <= 0) return false

    // Store only sampled silhouettes, bounded to 64 scan lines per eye.
    val step = (rows + MAX_SCAN_LINES - 1) / MAX_SCAN_LINES
    val samples = (rows + step - 1) / step
    val left = InkMask(if (horizontal) split else width, samples)
    val right = InkMask(width - split, samples)
    val row = IntArray(width)
    for (i in 0 until samples) {
        val y = i * step
        readRow(y, row)
        left.add(i, row, 0)
        if (!horizontal) readRow(y + separation, row)
        right.add(i, row, split)
    }
    if (left.count < MIN_INK_PIXELS || right.count < MIN_INK_PIXELS) return false
    // Reject a continuous line through the middle, or unrelated text of different widths.
    if (horizontal && split + right.start <= left.end + 1) return false
    if (abs(left.span - right.span) > maxOf(left.span, right.span) * 0.03f) return false
    val shift = right.center - left.center
    val expected = if (horizontal) separation - split else 0
    // Allow up to 60px of depth disparity on a 1920px side-by-side subtitle canvas.
    if (abs(shift - expected) > separation / 16) return false
    // Rounding the two bounds independently can put the best alignment one pixel away.
    return left.matches(right, shift) || left.matches(right, shift - 1) || left.matches(right, shift + 1)
}

private class InkMask(private val width: Int, private val rows: Int) {
    private val ink = BooleanArray(width * rows)
    var start = width
        private set
    var end = -1
        private set
    var count = 0
        private set
    val span get() = end - start + 1
    val center get() = (start + end) / 2

    fun add(y: Int, row: IntArray, offset: Int) {
        for (x in 0 until width) {
            if (row[x + offset] ushr 24 < MIN_ALPHA) continue
            ink[y * width + x] = true
            start = minOf(start, x)
            end = maxOf(end, x)
            count++
        }
    }

    fun matches(other: InkMask, shift: Int): Boolean {
        val from = maxOf(start, other.start - shift)
        val to = minOf(end, other.end - shift)
        var shared = 0
        for (y in 0 until rows) {
            val a = y * width
            val b = y * other.width + shift
            for (x in from..to) {
                if (ink[a + x] && other.ink[b + x]) shared++
            }
        }
        // Dice similarity penalizes unmatched ink in either eye.
        return 2f * shared / (count + other.count) >= MIN_SIMILARITY
    }
}
