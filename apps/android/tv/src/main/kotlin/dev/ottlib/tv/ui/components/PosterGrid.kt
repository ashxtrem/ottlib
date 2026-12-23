package dev.ottlib.tv.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import kotlinx.coroutines.launch
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.unit.dp
import dev.ottlib.core.presentation.PosterItem

/** A cell of a grid's footer, counted from its start, that gets the focus instead of a poster when the grid opens. */
class FooterFocus(val index: Int, val requester: FocusRequester)

/**
 * A poster grid that asks for more items when focus gets within two rows of the end. [focusRequester]
 * is attached to [focusItemId] (or the first poster), so a screen can put focus back where the user was.
 * [footer] adds more cells after the posters.
 */
@Composable
fun PosterGrid(
    items: List<PosterItem>,
    onOpen: (PosterItem) -> Unit,
    modifier: Modifier = Modifier,
    allowCardActions: Boolean = true,
    onNearEnd: () -> Unit = {},
    onFocused: (PosterItem) -> Unit = {},
    focusItemId: Long? = null,
    focusRequester: FocusRequester? = null,
    footer: LazyGridScope.() -> Unit = {},
    footerFocus: FooterFocus? = null,
) {
    val targetId = focusItemId?.takeIf { id -> items.any { it.id == id } } ?: items.firstOrNull()?.id
    val grid = rememberLazyGridState()
    val first = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    androidx.activity.compose.BackHandler(enabled = grid.firstVisibleItemIndex > 0) {
        scope.launch { grid.scrollToItem(0); withFrameNanos { }; first.tryRequestFocus() }
    }
    LaunchedEffect(Unit) {
        val requester = footerFocus?.requester ?: focusRequester
        if ((focusItemId != null || footerFocus != null) && requester != null) {
            val index = footerFocus?.let { items.size + it.index } ?: items.indexOfFirst { it.id == targetId }.coerceAtLeast(0)
            withFrameNanos { }
            if (grid.layoutInfo.visibleItemsInfo.none { it.index == index }) grid.scrollToItem(index)
            withFrameNanos { }
            requester.tryRequestFocus()
        }
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(PosterWidth),
        state = grid,
        modifier = modifier.focusRestorer(),
        contentPadding = PaddingValues(start = ScreenPadding, end = ScreenPadding, top = 16.dp, bottom = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(20.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        itemsIndexed(items, key = { _, item -> item.id }) { index, item ->
            PosterCard(
                item,
                onClick = { onOpen(item) },
                allowCardActions = allowCardActions,
                onFocused = {
                    onFocused(item)
                    if (index >= items.size - 14) onNearEnd()
                },
                modifier = (if (index == 0) Modifier.focusRequester(first) else Modifier)
                    .then(if (focusRequester != null && item.id == targetId) Modifier.focusRequester(focusRequester) else Modifier),
            )
        }
        footer()
    }
}
