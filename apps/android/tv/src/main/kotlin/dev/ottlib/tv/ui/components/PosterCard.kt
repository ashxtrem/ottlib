package dev.ottlib.tv.ui.components

import android.view.KeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.foundation.background
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import dev.ottlib.core.presentation.description
import dev.ottlib.core.presentation.formatRemaining
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.theme.OttlibColors

val PosterWidth: Dp = 124.dp
private val posterShape = RoundedCornerShape(10.dp)

@Composable
fun PosterCard(
    item: PosterItem,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    wide: Boolean = false,
    allowCardActions: Boolean = true,
    width: Dp = PosterWidth,
    quickActions: (() -> Unit)? = null,
    artVisible: (() -> Boolean)? = null,
    artFallback: String? = null,
    onFocused: () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    val play = LocalCardPlay.current
    var menu by remember(item.id) { mutableStateOf(false) }
    val reduced = LocalBrowse.current.reduced
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    if (allowCardActions && menu) CardActions(item, onClick, play) { menu = false }
    Column(modifier.width(width).onPreviewKeyEvent { event ->
        if (!allowCardActions) return@onPreviewKeyEvent false
        val key = event.nativeKeyEvent
        when (key.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                if (key.action == KeyEvent.ACTION_UP && !item.missing) play(item.id, false)
                true
            }
            KeyEvent.KEYCODE_MENU -> {
                if (key.action == KeyEvent.ACTION_UP) { if (quickActions != null) quickActions() else menu = true }
                true
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (key.action == KeyEvent.ACTION_DOWN && key.repeatCount > 5 && !reduced) {
                    val direction = if (key.keyCode == KeyEvent.KEYCODE_DPAD_LEFT)
                        androidx.compose.ui.focus.FocusDirection.Left else androidx.compose.ui.focus.FocusDirection.Right
                    if (focus.moveFocus(direction)) focus.moveFocus(direction)
                    true
                } else false
            }
            else -> false
        }
    }) {
        Card(
            onClick = onClick,
            onLongClick = if (allowCardActions) (quickActions ?: { menu = true }) else null,
            modifier = Modifier.fillMaxWidth().aspectRatio(if (wide) 16f / 9f else 2f / 3f).semantics { contentDescription = item.description() }.onFocusChanged { state ->
                focused = state.isFocused
                if (state.isFocused) onFocused()
            },
            shape = CardDefaults.shape(posterShape),
            scale = CardDefaults.scale(focusedScale = if (reduced) 1f else 1.06f),
            border = CardDefaults.border(focusedBorder = Border(androidx.compose.foundation.BorderStroke(3.dp, OttlibColors.Accent), shape = posterShape)),
            colors = CardDefaults.colors(containerColor = OttlibColors.SurfaceRaised),
        ) {
            Box(Modifier.fillMaxSize()) {
                val art = if (wide) item.backdropUrl ?: item.posterUrl else item.posterUrl
                // The caption carries the title exactly once even when the image fails.
                Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Brush.linearGradient(
                    listOf(OttlibColors.SurfaceRaised, OttlibColors.Accent.copy(alpha = .28f), OttlibColors.Canvas),
                )), contentAlignment = Alignment.Center) {
                    Text(item.year?.toString() ?: "◈", style = MaterialTheme.typography.titleMedium, color = OttlibColors.Foreground)
                }
                if (art != null && artVisible != null) CatalogImage(art, Modifier.fillMaxSize(), artFallback, artVisible)
                else if (art != null) AsyncImage(model = art, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                item.badge?.let { Badge(it, Modifier.align(Alignment.TopStart).padding(6.dp)) }
                if (item.watched) WatchedMark(Modifier.align(Alignment.TopEnd).padding(6.dp))
                // "New" sits on the bottom edge, just above the progress bar when there is one.
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
                    if (item.isNew) NewStrip()
                    item.progress?.let { ProgressBar(it) }
                }
            }
        }
        Text(
            if (wide) listOfNotNull(item.title, item.resumePositionMs?.let { formatRemaining(it, item.durationMs) }).joinToString(" · ") else item.title,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = if (artVisible != null) FontWeight.Medium else if (focused) FontWeight.SemiBold else FontWeight.Normal,
            color = if (focused) OttlibColors.Foreground else OttlibColors.Muted,
            minLines = if (artVisible != null) 2 else 1,
            maxLines = if (artVisible != null || wide) 2 else 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp),
        )
    }
}

@Composable
private fun Badge(text: String, modifier: Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Bold,
        color = OttlibColors.Foreground,
        modifier = modifier.background(OttlibColors.Canvas.copy(alpha = 0.75f), RoundedCornerShape(4.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
    )
}

@Composable
private fun NewStrip() {
    Text(
        "New",
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Bold,
        textAlign = TextAlign.Center,
        color = OttlibColors.Canvas,
        modifier = Modifier.fillMaxWidth().background(OttlibColors.Accent.copy(alpha = 0.9f)).padding(vertical = 2.dp),
    )
}

@Composable
private fun WatchedMark(modifier: Modifier) {
    Box(modifier.size(24.dp).background(OttlibColors.Success, CircleShape), contentAlignment = Alignment.Center) {
        Icon(Icons.Filled.Check, contentDescription = "Watched", tint = OttlibColors.Canvas, modifier = Modifier.size(16.dp))
    }
}

@Composable
fun ProgressBar(progress: Float, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(5.dp).background(OttlibColors.Canvas.copy(alpha = 0.7f))) {
        Box(Modifier.fillMaxWidth(progress).height(5.dp).background(OttlibColors.Accent))
    }
}
