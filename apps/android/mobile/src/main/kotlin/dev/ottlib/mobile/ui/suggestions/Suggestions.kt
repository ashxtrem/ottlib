package dev.ottlib.mobile.ui.suggestions

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.theme.OttlibColors

/** Hands [title] straight to Hashlark from its card, without opening the details. */
@Composable
fun QuickFindButton(title: String, onFind: () -> Unit) {
    // The padding makes it a full-height touch target, lined up with the texts above it.
    Text(
        "Find",
        style = MaterialTheme.typography.labelLarge,
        color = OttlibColors.Accent,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Find $title in Hashlark" }.clickable(role = Role.Button, onClick = onFind).padding(horizontal = 2.dp, vertical = 14.dp),
    )
}

/** A title the library doesn't have; a tap opens its details. "Find" shows while the title can go to Hashlark. */
@Composable
internal fun SuggestionCard(item: SuggestedTitle, onOpen: () -> Unit, onFind: (() -> Unit)?, modifier: Modifier = Modifier) {
    Column(modifier.clickable(role = Role.Button, onClickLabel = "Details", onClick = onOpen)) {
        Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(OttlibColors.SurfaceRaised)) {
            if (item.posterUrl != null) {
                AsyncImage(model = item.posterUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            } else {
                Text(item.title, style = MaterialTheme.typography.titleSmall, textAlign = TextAlign.Center, color = OttlibColors.Muted, modifier = Modifier.align(Alignment.Center).padding(8.dp))
            }
        }
        Text(item.title, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp, start = 2.dp, end = 2.dp))
        for (line in listOfNotNull(item.facts.takeIf { it.isNotEmpty() }, item.role)) {
            Text(line, style = MaterialTheme.typography.labelSmall, color = OttlibColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 2.dp))
        }
        onFind?.let { QuickFindButton(item.title, it) }
    }
}

/** Titles like the open one that the library doesn't have, as a row. */
@Composable
fun SuggestionsRow(items: List<SuggestedTitle>, onOpen: (SuggestedTitle) -> Unit) {
    if (items.isEmpty()) return
    val find = rememberQuickFind()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("More like this, not in your library", style = MaterialTheme.typography.titleMedium)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(items, key = { it.key }) { item -> SuggestionCard(item, onOpen = { onOpen(item) }, onFind = find?.let { { it(item) } }, modifier = Modifier.width(112.dp)) }
        }
    }
}

/** What else [person] is in, under the owned titles of a poster grid; [find] as in [rememberQuickFind]. */
fun LazyGridScope.personSuggestions(person: String, items: List<SuggestedTitle>, onOpen: (SuggestedTitle) -> Unit, find: ((SuggestedTitle) -> Unit)?) {
    if (items.isEmpty()) return
    item(key = "suggestions-heading", span = { GridItemSpan(maxLineSpan) }) {
        Text("More with $person, not in your library", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
    }
    items(items, key = { "suggestion-${it.key}" }) { item -> SuggestionCard(item, onOpen = { onOpen(item) }, onFind = find?.let { { it(item) } }) }
}
