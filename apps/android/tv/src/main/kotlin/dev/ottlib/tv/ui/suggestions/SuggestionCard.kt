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

/** A title the library doesn't have. OK hands it to Hashlark in place; the focused card says so over its poster. */
@Composable
fun SuggestionCard(item: SuggestedTitle, onFind: () -> Unit, modifier: Modifier = Modifier) {
    var focused by remember { mutableStateOf(false) }
    // Focus alone scrolls to the poster; the captions under it have to come along.
    val whole = remember { BringIntoViewRequester() }
    LaunchedEffect(focused) { if (focused) whole.bringIntoView() }
    Column(modifier.width(PosterWidth).bringIntoViewRequester(whole)) {
        Card(
            onClick = onFind,
            modifier = Modifier.fillMaxWidth().aspectRatio(2f / 3f).onFocusChanged { focused = it.isFocused },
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
                if (focused) Text(
                    "Find in Hashlark",
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                    color = OttlibColors.Accent,
                    modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(OttlibColors.Canvas.copy(alpha = 0.85f)).padding(vertical = 8.dp),
                )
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
