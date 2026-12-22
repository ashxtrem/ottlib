package dev.ottlib.tv.ui.suggestions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.find.FindLauncher
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.find
import dev.ottlib.core.presentation.theme.OttlibColors

/** Titles like the open one that the library doesn't have, as a row. OK finds in place, so focus stays put. */
@Composable
fun SuggestionsRow(items: List<SuggestedTitle>, find: FindLauncher, modifier: Modifier = Modifier) {
    if (items.isEmpty()) return
    Column(modifier) {
        Text("More like this, not in your library", style = MaterialTheme.typography.titleMedium, color = OttlibColors.Foreground, modifier = Modifier.padding(bottom = 4.dp))
        LazyRow(modifier = Modifier.focusRestorer(), contentPadding = PaddingValues(vertical = 8.dp, horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            items(items, key = { it.key }) { item -> SuggestionCard(item, onFind = { find.find(item) }) }
        }
    }
}

/** What else [person] is in, under the owned titles of a poster grid. */
fun LazyGridScope.personSuggestions(person: String, items: List<SuggestedTitle>, find: FindLauncher) {
    if (items.isEmpty()) return
    item(key = "suggestions-heading", span = { GridItemSpan(maxLineSpan) }) {
        Text("More with $person, not in your library", style = MaterialTheme.typography.titleMedium, color = OttlibColors.Foreground, modifier = Modifier.padding(top = 8.dp))
    }
    items(items, key = { "suggestion-${it.key}" }) { item -> SuggestionCard(item, onFind = { find.find(item) }) }
}
