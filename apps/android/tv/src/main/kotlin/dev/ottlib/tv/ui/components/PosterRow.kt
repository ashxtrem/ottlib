package dev.ottlib.tv.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.theme.OttlibColors

/** A titled horizontal row of posters; D-pad focus returns to the last focused poster when re-entering the row. */
@Composable
fun PosterRow(
    title: String,
    items: List<PosterItem>,
    onOpen: (PosterItem) -> Unit,
    modifier: Modifier = Modifier,
    onFocused: (PosterItem) -> Unit = {},
    itemModifier: @Composable (PosterItem) -> Modifier = { Modifier },
    wide: Boolean = false,
    backdrop: (suspend (Long) -> String?)? = null,
    initialId: Long? = null,
    resetToFirst: ((Boolean) -> Boolean)? = null,
    horizontalPadding: Dp = ScreenPadding,
) {
    Column(modifier) {
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            color = OttlibColors.Foreground,
            modifier = Modifier.padding(start = horizontalPadding, bottom = 12.dp),
        )
        val scroll = androidx.compose.foundation.lazy.rememberLazyListState(
            initialFirstVisibleItemIndex = items.indexOfFirst { it.id == initialId }.coerceAtLeast(0),
        )
        androidx.compose.runtime.LaunchedEffect(resetToFirst != null) {
            if (resetToFirst == null) return@LaunchedEffect
            scroll.scrollToItem(0)
            repeat(8) {
                androidx.compose.runtime.withFrameNanos { }
                if (resetToFirst(it == 7)) return@LaunchedEffect
            }
        }
        LazyRow(
            state = scroll,
            modifier = Modifier.focusRestorer(),
            contentPadding = PaddingValues(horizontal = horizontalPadding, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            items(items, key = { it.id }) { item ->
                val image = if (wide && backdrop != null) androidx.compose.runtime.produceState<String?>(null, item.id) {
                    value = backdrop(item.id)
                }.value else item.backdropUrl
                PosterCard(item.copy(backdropUrl = image), wide = wide, width = if (wide) 248.dp else PosterWidth, onClick = { onOpen(item) }, onFocused = { onFocused(item) }, modifier = itemModifier(item))
            }
        }
    }
}

val ScreenPadding = 48.dp
