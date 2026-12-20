package dev.ottlib.tv.ui.catalog

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.OutlinedButton
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.tv.ui.components.*
import kotlinx.coroutines.launch

@Composable
internal fun CatalogGrid(vm: CatalogViewModel, nav: CatalogNavigation, field: FocusRequester, menu: (String, List<CatalogAction>) -> Unit) {
    val id = vm.screen
    val page = vm.pages[id]
    val entries = vm.visible(id)
    val grid = rememberLazyGridState()
    val focus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    var restore by remember { mutableStateOf(vm.anchor != null) }
    val index = entries.indexOfFirst { it.key == vm.anchor?.second }.takeIf { it >= 0 }
        ?: vm.anchorIndex.coerceAtMost(entries.lastIndex)
    BackHandler(grid.firstVisibleItemIndex > 0) {
        scope.launch {
            grid.scrollToItem(0)
            field.tryRequestFocus()
        }
    }
    LaunchedEffect(restore, index, vm.hidden, page) {
        if (!restore || page == null || vm.hidden == null) return@LaunchedEffect
        if (index >= 0) {
            grid.scrollToItem(index)
            withFrameNanos { }
            focus.tryRequestFocus()
        } else field.tryRequestFocus()
        restore = false
    }
    Text("${vm.sections.firstOrNull()?.title.orEmpty()} · ${page?.total ?: "…"}", Modifier.padding(start = ScreenPadding))
    LazyVerticalGrid(GridCells.Adaptive(PosterWidth), state = grid, contentPadding = PaddingValues(ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(16.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        itemsIndexed(entries, key = { _, item -> item.key }) { i, item ->
            CompositionLocalProvider(LocalCardPlay provides { _, restart ->
                if (vm.live && item.canPlay) item.movieId?.let {
                    vm.prepare(it, null, item, restart)
                    nav.play(it, restart)
                }
            }) {
                PosterCard(item.poster(appContainer().api), { vm.open(item, null, nav.open) },
                    if (restore && i == index) Modifier.focusRequester(focus) else Modifier,
                    quickActions = { menu(item.title, vm.actions(item, null, nav)) }) {
                    vm.anchor = id to item.key
                    vm.anchorIndex = i
                    if (i >= entries.size - 10 && vm.errors[id] == null) vm.load(id, true)
                }
            }
        }
        if (page?.nextCursor != null) item { OutlinedButton(onClick = { vm.load(id, true) }) { Text(stringResource(R.string.catalog_more)) } }
    }
}
