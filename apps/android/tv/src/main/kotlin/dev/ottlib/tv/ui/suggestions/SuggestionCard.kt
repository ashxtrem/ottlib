package dev.ottlib.tv.ui.suggestions

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.PosterWidth

private val shape = RoundedCornerShape(10.dp)

/** What the remote does on a focused card of a title the library doesn't have, over the foot of its poster. */
@Composable
fun CardHint(canFind: Boolean, modifier: Modifier = Modifier) {
    Text(
        if (canFind) "OK: Details\nHold OK: Find in Hashlark" else "OK: Details",
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Bold,
        textAlign = TextAlign.Center,
        color = OttlibColors.Accent,
        modifier = modifier.fillMaxWidth().background(OttlibColors.Canvas.copy(alpha = 0.85f)).padding(horizontal = 4.dp, vertical = 6.dp),
    )
}

/** A title the library doesn't have. OK opens its details; holding OK runs [onFind], the quick way to Hashlark, in place. */
@Composable
fun SuggestionCard(item: SuggestedTitle, onOpen: () -> Unit, onFind: (() -> Unit)?, modifier: Modifier = Modifier, onFocused: () -> Unit = {}) {
    var focused by remember { mutableStateOf(false) }
    // Focus alone scrolls to the poster; the captions under it have to come along.
    val whole = remember { BringIntoViewRequester() }
    LaunchedEffect(focused) { if (focused) whole.bringIntoView() }
    Column(modifier.width(PosterWidth).bringIntoViewRequester(whole)) {
        Card(
            onClick = onOpen,
            onLongClick = onFind,
            modifier = Modifier.fillMaxWidth().aspectRatio(2f / 3f).onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused()
            },
            shape = CardDefaults.shape(shape),
            scale = CardDefaults.scale(focusedScale = 1.08f),
            border = CardDefaults.border(focusedBorder = Border(BorderStroke(3.dp, OttlibColors.Accent), shape = shape)),
            colors = CardDefaults.colors(containerColor = OttlibColors.SurfaceRaised),
        ) {
            Box(Modifier.fillMaxSize()) {
                if (item.posterUrl != null) {
                    AsyncImage(model = item.posterUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                } else {
                    Text(item.title, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center, color = OttlibColors.Muted, modifier = Modifier.align(Alignment.Center).padding(12.dp))
                }
                if (focused) CardHint(canFind = onFind != null, modifier = Modifier.align(Alignment.BottomCenter))
            }
        }
        Text(
            item.title,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = if (focused) FontWeight.SemiBold else FontWeight.Normal,
            color = OttlibColors.Foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp),
        )
        for (line in listOfNotNull(item.facts.takeIf { it.isNotEmpty() }, item.role)) {
            Text(line, style = MaterialTheme.typography.labelMedium, color = OttlibColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 2.dp))
        }
    }
}
