package dev.ottlib.tv.ui.player

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.view.View
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.media3.common.text.Cue
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import dev.ottlib.core.data.CaptionStyle
import dev.ottlib.core.model.PictureArea

/** A single display-wide overlay, independent of the projector's stereo video surface. */
@OptIn(UnstableApi::class)
internal class StereoCaptionView(private val playerView: PlayerView) : FrameLayout(playerView.context) {
    private val fallback = SubtitleView(context).apply { setApplyEmbeddedStyles(false) }
    private val backgroundPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK }
    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val destination = RectF()
    private val frameBounds = Rect()
    private var image: CaptionImage? = null
    private var style = CaptionStyle()
    private var controls = false
    private var area: PictureArea? = null
    private val frame = playerView.findViewById<View>(androidx.media3.ui.R.id.exo_content_frame)
    private val frameChanged = OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> invalidate() }

    init {
        addView(fallback, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        setWillNotDraw(false)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        frame?.addOnLayoutChangeListener(frameChanged)
    }

    override fun onDetachedFromWindow() {
        frame?.removeOnLayoutChangeListener(frameChanged)
        super.onDetachedFromWindow()
    }

    fun configure(captions: CaptionStyle, controlsVisible: Boolean, pictureArea: PictureArea?) {
        style = captions
        controls = controlsVisible
        area = pictureArea
        val backing = if (style.background) Color.BLACK else Color.TRANSPARENT
        fallback.setStyle(CaptionStyleCompat(Color.WHITE, backing, backing,
            CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, null))
        fallback.setFractionalTextSize(.0533f * style.size / 100f)
        fallback.setBottomPaddingFraction(if (controls) .25f else stereoBottomMargin(style.lift))
        invalidate()
    }

    fun show(cues: List<Cue>, stereo: StereoLayout) {
        image = cues.singleOrNull()?.captionImage(stereo)
        fallback.setCues(if (image == null) cues else emptyList())
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val caption = image ?: return
        if (width == 0 || height == 0) return
        val box = placeStereoCaption(
            width, height, width * caption.widthFraction, height * caption.heightFraction,
            pictureBottom(), controls, style.size, style.lift,
        )
        if (style.background) {
            canvas.drawRoundRect(
                box.left - box.paddingX, box.top - box.paddingY,
                box.right + box.paddingX, box.bottom + box.paddingY,
                box.paddingY, box.paddingY, backgroundPaint,
            )
        }
        destination.set(box.left, box.top, box.right, box.bottom)
        canvas.drawBitmap(caption.bitmap, caption.source, destination, bitmapPaint)
    }

    private fun pictureBottom(): Float {
        val video = frame?.takeIf { it.height > 0 } ?: return height.toFloat()
        video.getDrawingRect(frameBounds)
        playerView.offsetDescendantRectToMyCoords(video, frameBounds)
        val edge = area?.let { it.y + it.height } ?: 1f
        return (frameBounds.top + frameBounds.height() * edge).coerceIn(0f, height.toFloat())
    }
}

private data class CaptionImage(val bitmap: Bitmap, val source: Rect, val widthFraction: Float, val heightFraction: Float)

@OptIn(UnstableApi::class)
private fun Cue.captionImage(layout: StereoLayout): CaptionImage? {
    val image = bitmap ?: return null
    if (size !in 0f..1f || size == 0f || bitmapHeight !in 0f..1f || bitmapHeight == 0f) return null
    val horizontal = layout == StereoLayout.SideBySide
    val extent = if (horizontal) size else bitmapHeight
    val crop = stereoCaptionCrop(layout, image.width, image.height, extent) { y, row ->
        image.getPixels(row, 0, image.width, 0, y, image.width, 1)
    } ?: return null
    val source = Rect(crop.left, crop.top, crop.right, crop.bottom)
    return CaptionImage(
        image, source,
        size * source.width() / image.width * (if (horizontal) 2 else 1),
        bitmapHeight * source.height() / image.height * (if (horizontal) 1 else 2),
    )
}
