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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.find.FindLauncher
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.find
import dev.ottlib.core.presentation.theme.OttlibColors

/** A title the library doesn't have; a tap hands it to Hashlark. */
@Composable
private fun SuggestionCard(item: SuggestedTitle, onFind: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.clickable(role = Role.Button, onClickLabel = "Find in Hashlark", onClick = onFind)) {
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
        Text("Find", style = MaterialTheme.typography.labelSmall, color = OttlibColors.Accent, modifier = Modifier.padding(horizontal = 2.dp))
    }
}

/** Titles like the open one that the library doesn't have, as a row. */
@Composable
fun SuggestionsRow(items: List<SuggestedTitle>, find: FindLauncher) {
    if (items.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("More like this, not in your library", style = MaterialTheme.typography.titleMedium)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(items, key = { it.key }) { item -> SuggestionCard(item, onFind = { find.find(item) }, modifier = Modifier.width(112.dp)) }
        }
    }
}

/** What else [person] is in, under the owned titles of a poster grid. */
fun LazyGridScope.personSuggestions(person: String, items: List<SuggestedTitle>, find: FindLauncher) {
    if (items.isEmpty()) return
    item(key = "suggestions-heading", span = { GridItemSpan(maxLineSpan) }) {
        Text("More with $person, not in your library", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
    }
    items(items, key = { "suggestion-${it.key}" }) { item -> SuggestionCard(item, onFind = { find.find(item) }) }
}
