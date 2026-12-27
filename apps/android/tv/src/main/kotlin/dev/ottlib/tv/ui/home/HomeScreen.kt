package dev.ottlib.tv.ui.home

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.layout.LazyLayoutCacheWindow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.formatRemaining
import dev.ottlib.core.presentation.home.FocusTarget
import dev.ottlib.core.presentation.home.HomeRow
import dev.ottlib.core.presentation.home.HomeViewModel
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.DefaultScroll
import dev.ottlib.tv.ui.components.EmptyMessage
import dev.ottlib.tv.ui.components.ErrorMessage
import dev.ottlib.tv.ui.components.LoadingMessage
import dev.ottlib.tv.ui.components.PivotScroll
import dev.ottlib.tv.ui.components.PosterRow
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.TopDestination
import dev.ottlib.tv.ui.components.TopNavigation
import dev.ottlib.tv.ui.components.tryRequestFocus

/** Distance from the top of the rows list to the focused poster: room for the row title above it. */
private val RowPivot = 60.dp

/**
 * Keeps about one row above and below the viewport composed. Building a row (a LazyRow plus its posters) while the
 * list is animating is what made moving between rows stutter on slow TV chips; sideways movement was already smooth.
 */
@OptIn(ExperimentalFoundationApi::class)
private val RowCacheWindow = LazyLayoutCacheWindow(ahead = 320.dp, behind = 320.dp)

@Composable
fun HomeScreen(onOpenMovie: (Long) -> Unit, onNavigate: (TopDestination) -> Unit, onAsk: (() -> Unit)? = null) {
    val ask = dev.ottlib.tv.ui.components.rememberAskShortcut(onAsk)
    val container = appContainer()
    val viewModel = viewModel { HomeViewModel(container.api, container.librarySync, container.hiddenTitles.keys, container.activeViewer, pickedHero = false) }
    val errors by viewModel.rowErrors.collectAsStateWithLifecycle()
    val state by viewModel.rows.collectAsStateWithLifecycle()

    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose { }
    }

    // No full-screen artwork behind the rows: blending it every frame kept TV GPUs (measured on a BenQ GP01) from 60 fps.
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            TopNavigation(TopDestination.Home, onNavigate, ask = ask)
            if (errors.isNotEmpty()) {
                val retry = remember { FocusRequester() }
                LaunchedEffect(state is LoadState.Loaded) {
                    if (ask?.returning != true && (state as? LoadState.Loaded)?.value.isNullOrEmpty()) retry.tryRequestFocus()
                }
                androidx.tv.material3.OutlinedButton(onClick = viewModel::load, modifier = Modifier.padding(horizontal = 32.dp).focusRequester(retry)) {
                    Text("Retry · " + errors.entries.joinToString { "${it.key} — ${it.value}" }, maxLines = 1)
                }
            }
            when (val current = state) {
                LoadState.Loading -> LoadingMessage()
                is LoadState.Failed -> ErrorMessage(current.message) { viewModel.load() }
                is LoadState.Loaded -> if (current.value.isEmpty()) {
                    LaunchedEffect(ask?.focus) { if (errors.isEmpty()) ask?.focus?.tryRequestFocus() }
                    if (errors.isEmpty()) EmptyMessage("Your library is empty.\nAdd folders and run a scan from the Ottlib web app.")
                } else {
                    var focused by remember { mutableStateOf<FocusTarget?>(null) }
                    val poster = focused?.let { focus ->
                        current.value.firstOrNull { it.key == focus.rowKey }?.items?.firstOrNull { it.id == focus.itemId }
                    }
                    HeroText(poster)
                    HomeRows(current.value, viewModel, onOpenMovie, ask?.returning == true, onFocused = { focused = it })
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeRows(rows: List<HomeRow>, viewModel: HomeViewModel, onOpenMovie: (Long) -> Unit,
                     returningToAsk: Boolean, onFocused: (FocusTarget) -> Unit) {
    val appSequence = appContainer().playbackSequence
    val restore = remember { FocusRequester() }
    val previous = viewModel.lastFocus
    val row = rows.firstOrNull { it.key == previous?.rowKey }
        ?: rows[(previous?.rowIndex ?: 0).coerceIn(rows.indices)]
    val item = row.items.firstOrNull { it.id == previous?.itemId }
        ?: row.items[(previous?.itemIndex ?: 0).coerceIn(row.items.indices)]
    val target = FocusTarget(row.key, item.id)

    // Rows scroll so the focused poster's row title stays just below the top edge; rows scroll sideways normally.
    PivotScroll(pivot = RowPivot) { rowScroll ->
        val list = rememberLazyListState(cacheWindow = RowCacheWindow)
        val first = remember { FocusRequester() }
        var jumping by remember { mutableStateOf(false) }
        androidx.activity.compose.BackHandler(enabled = list.firstVisibleItemIndex > 0 || (previous?.itemIndex ?: 0) > 0) {
            jumping = true
        }
        var resetRow by remember { mutableStateOf(false) }
        LaunchedEffect(jumping) {
            if (jumping) {
                list.scrollToItem(0)
                resetRow = true
            }
        }
        LazyColumn(state = list, contentPadding = PaddingValues(top = 8.dp, bottom = 48.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            items(rows, key = { it.key }) { row ->
                DefaultScroll(rowScroll) {
                    PosterRow(
                        title = row.title,
                        backdrop = viewModel::backdrop,
                        resetToFirst = if (resetRow && row.key == rows.first().key) ({ finalAttempt ->
                            val restored = runCatching { first.requestFocus() }.getOrDefault(false)
                            if (restored || finalAttempt) { resetRow = false; jumping = false }
                            restored
                        }) else null,
                        wide = row.key == HomeViewModel.CONTINUE_KEY,
                        initialId = target.itemId.takeIf { target.rowKey == row.key },
                        items = row.items,
                        onOpen = { appSequence.clear(); onOpenMovie(it.id) },
                        onFocused = { item ->
                            val focus = FocusTarget(row.key, item.id, rows.indexOf(row), row.items.indexOf(item))
                            viewModel.lastFocus = focus
                            onFocused(focus)
                        },
                        itemModifier = { item ->
                            var modifier: Modifier = Modifier
                            if (row.key == rows.first().key && item.id == row.items.first().id) modifier = modifier.focusRequester(first)
                            if (row.key == target.rowKey && item.id == target.itemId) modifier = modifier.focusRequester(restore)
                            modifier
                        },
                    )
                }
            }
        }
        val lost = viewModel.lastFocus?.let { previous -> rows.none { row ->
            row.key == previous.rowKey && row.items.any { it.id == previous.itemId }
        } } == true
        LaunchedEffect(lost) {
            if (returningToAsk && !lost) return@LaunchedEffect
            val index = rows.indexOfFirst { it.key == target.rowKey }
            if (list.layoutInfo.visibleItemsInfo.none { it.index == index }) list.scrollToItem(index)
            repeat(8) {
                androidx.compose.runtime.withFrameNanos { }
                if (runCatching { restore.requestFocus() }.getOrDefault(false)) return@LaunchedEffect
            }
        }
    }
}
