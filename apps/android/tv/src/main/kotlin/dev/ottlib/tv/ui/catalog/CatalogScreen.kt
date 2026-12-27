package dev.ottlib.tv.ui.catalog

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.lazy.layout.LazyLayoutCacheWindow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import dev.ottlib.core.model.BrowseItem
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.*
import dev.ottlib.tv.ui.search.RecentChips
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CatalogScreen(vm: CatalogViewModel, nav: CatalogNavigation, tab: TopDestination, navigate: (TopDestination) -> Unit,
                  onAsk: (() -> Unit)? = null) {
    val ask = rememberAskShortcut(onAsk)
    val home = vm.screen == "home"
    val search = vm.screen == "search"
    var restoring by remember(vm) { mutableStateOf(ask?.returning != true && (home || (search && vm.anchor != null))) }
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        if (home && ask?.returning != true) restoring = true
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val window = remember { LazyLayoutCacheWindow(ahead = 220.dp, behind = 160.dp) }
    val list = if (home) rememberLazyListState(cacheWindow = window) else rememberLazyListState()
    val scope = rememberCoroutineScope()
    val field = remember { FocusRequester() }
    val files = remember { FocusRequester() }
    val first = remember { FocusRequester() }
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    var filters by remember { mutableStateOf(false) }
    val rows = vm.sections
    val visible = if (home || search) rows.map { row ->
        key(row.id) { remember(vm, vm.pages[row.id], vm.hidden) { vm.visible(row.id) } }
    } else emptyList()
    val empty = home && vm.hidden != null && vm.loading["home"] != true && vm.errors["home"] == null &&
        rows.all { vm.pages[it.id]?.nextCursor == null && vm.pages[it.id] != null } && visible.all { it.isEmpty() }
    val canOpenFiles = empty && !vm.session.restricted
    val retries = vm.retryActions()
    var destination by remember(vm) { mutableStateOf<CardTarget?>(null) }
    val inRows = remember(vm) { mutableStateOf(false) }

    val top = if (home) backToTopTarget(rows, visible) else null
    val deep by remember(list, top?.row) {
        derivedStateOf { list.firstVisibleItemIndex > (top?.row ?: 0) }
    }
    BackHandler(deep) {
        scope.launch {
            list.scrollToItem(0)
            if (top != null) {
                vm.anchor = top.identity
                vm.anchorRow = top.row
                vm.anchorIndex = top.index
                restoring = true
            } else field.tryRequestFocus()
        }
    }
    LaunchedEffect(Unit) {
        if (!restoring && !home && ask?.returning != true) field.tryRequestFocus()
    }
    // Observe data changes, never anchor writes from ordinary D-pad movement.
    LaunchedEffect(rows, visible, restoring, empty, vm.errors.size, vm.hidden) {
        if ((!home && !search) || vm.hidden == null) return@LaunchedEffect
        val anchor = vm.anchor
        if (!restoring && (!home || !inRows.value)) return@LaunchedEffect
        val target = cardTarget(rows, visible, anchor, vm.anchorRow, vm.anchorIndex)
        if (!restoring && target != null && anchor == target.identity &&
            target.row == vm.anchorRow && target.index == vm.anchorIndex) return@LaunchedEffect
        if (target != null) {
            if (list.layoutInfo.visibleItemsInfo.none { it.index == target.row }) list.scrollToItem(target.row)
            destination = target
        } else {
            destination = null
            if (canOpenFiles) {
                withFrameNanos { }
                files.tryRequestFocus()
            } else if (!home || empty || vm.errors.isNotEmpty()) field.tryRequestFocus()
        }
    }
    Column(Modifier.fillMaxSize()) {
        TopNavigation(tab, navigate, if (home) Modifier.focusRequester(field)
            .onFocusChanged { if (it.hasFocus) inRows.value = false } else Modifier, ask = ask)
        if (home) HomeHero(vm, visible)
        if (search) {
            Row(Modifier.fillMaxWidth().padding(horizontal = ScreenPadding), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Entry(vm.options.text, "Titles, people, IMDb ID or language", Modifier.weight(1f).focusRequester(field)) {
                    vm.change(vm.options.copy(text = it.take(128)))
                }
                VoiceSearch { vm.change(vm.options.copy(text = it)) }
                OutlinedButton(onClick = { filters = true }) { Text(stringResource(R.string.catalog_filters)) }
            }
            if (vm.options.text.isBlank()) RecentChips(vm.recents, { vm.change(vm.options.copy(text = it)) }, vm::forget, first, field)
        }
        if (!home || retries.isNotEmpty() || canOpenFiles) LazyRow(contentPadding = PaddingValues(horizontal = ScreenPadding, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (!search && !home) item {
                OutlinedButton(onClick = { filters = true }, modifier = Modifier.focusRequester(field)) {
                    Text("Filters · ${vm.options.sort}")
                }
            }
            items(retries) { ActionButton(it) }
            if (canOpenFiles) item { OutlinedButton(onClick = nav.files, modifier = Modifier.focusRequester(files)) { Text(stringResource(R.string.catalog_files)) } }
            if (!home && !search && vm.screen != "list" && vm.options.sort == "title") {
                item { OutlinedButton(onClick = {
                    menu = "Jump to" to (listOf("All") + ('A'..'Z').map(Char::toString)).map { letter ->
                        CatalogAction(letter) { vm.change(vm.options.copy(seek = letter.takeUnless { it == "All" })) }
                    }
                }) { Text("A–Z · ${vm.options.seek ?: "All"}") } }
            }
        }
        if (!home && !search) key(vm.options) {
            CatalogGrid(vm, nav, field) { label, choices -> menu = label to choices }
        } else PivotScroll(40.dp) { default ->
            LazyColumn(Modifier.weight(1f), state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(rows, key = { _, row -> row.id }) { index, row ->
                    DefaultScroll(default) {
                        SectionRow(vm, nav, row, index, visible[index], list, destination?.takeIf { it.row == index },
                            { success ->
                                destination = null
                                restoring = false
                                inRows.value = success
                                if (!success) field.tryRequestFocus()
                            }, { label, actions -> menu = label to actions })
                    }
                }
                if (home && (empty || rows.isEmpty())) item {
                    Text(stringResource(when {
                        canOpenFiles -> R.string.catalog_empty_files
                        vm.loading.isNotEmpty() -> R.string.catalog_loading
                        else -> R.string.catalog_empty
                    }), Modifier.padding(ScreenPadding))
                }
            }
        }
    }
    menu?.let { Menu(it.first, it.second) { menu = null } }
    if (filters) FilterMenu(vm, nav) { filters = false }
}

@Composable
private fun SectionRow(vm: CatalogViewModel, nav: CatalogNavigation, row: Section, rowIndex: Int,
    items: List<BrowseItem>, vertical: LazyListState, target: CardTarget?,
    focused: (Boolean) -> Unit, menu: (String, List<CatalogAction>) -> Unit) {
    val page = vm.pages[row.id]
    val list = rememberLazyListState()
    val focus = remember { FocusRequester() }
    val home = vm.screen == "home"
    val wide = row.id == "continue" || row.id == "episode"
    val api = appContainer().api
    LaunchedEffect(row.id, page, vm.hidden) {
        if (vm.errors[row.id] != null) return@LaunchedEffect
        if (page == null) vm.load(row.id)
        else if (home && vm.hidden != null && page.nextCursor != null &&
            (items.isEmpty() || vm.anchor?.first == row.id && vm.anchorIndex >= items.lastIndex)) {
            vm.load(row.id, true)
        }
    }
    LaunchedEffect(target) {
        if (target == null || items.getOrNull(target.index)?.key != target.identity.second) return@LaunchedEffect
        if (list.layoutInfo.visibleItemsInfo.none { it.index == target.index }) list.scrollToItem(target.index)
        repeat(8) {
            withFrameNanos { }
            if (runCatching { focus.requestFocus() }.getOrDefault(false)) {
                vm.anchorRow = rowIndex
                vm.anchorIndex = target.index
                focused(true)
                return@LaunchedEffect
            }
        }
        focused(false)
    }
    if (home && items.isEmpty() && (page != null || vm.errors[row.id] != null)) return
    Column {
        Row(Modifier.padding(horizontal = ScreenPadding), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(row.title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(page?.total?.toString() ?: "…", style = MaterialTheme.typography.labelLarge, color = OttlibColors.Muted)
        }
        if (items.isEmpty() && page != null && page.nextCursor == null) {
            Text(stringResource(R.string.catalog_visible_empty), Modifier.padding(start = ScreenPadding))
        }
        LazyRow(state = list, contentPadding = PaddingValues(horizontal = ScreenPadding, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            itemsIndexed(items, key = { _, item -> item.key }) { i, item ->
                val art = remember(item, vm.session.protectedMedia) { item.forViewer(vm.session.protectedMedia) }
                val poster = remember(art, api, vm.session.viewer) { art.poster(api) }
                val fallback = remember(art, wide, api, vm.session.viewer) { api.resolve(art.retryArt(wide), vm.session.viewer) }
                CompositionLocalProvider(LocalCardPlay provides { _, restart ->
                    if (vm.live && item.canPlay) {
                        val id = item.movieId
                        if (id != null) { vm.prepare(id, row.id, item, restart); nav.play(id, restart) }
                    }
                }) {
                    PosterCard(poster, { vm.open(item, row.id, nav.open) },
                        if (target?.index == i) Modifier.focusRequester(focus) else Modifier,
                        wide = wide, width = if (wide) 230.dp else 116.dp,
                        artFallback = fallback,
                        artVisible = {
                            vertical.layoutInfo.visibleItemsInfo.any { it.key == row.id } &&
                                list.layoutInfo.visibleItemsInfo.any { it.key == item.key }
                        },
                        quickActions = {
                            val actions = vm.actions(item, row.id, nav)
                            menu(item.title, if (home) actions + vm.rowActions(row, nav) else actions)
                        }) {
                        focused(true)
                        vm.anchor = row.id to item.key
                        vm.anchorIndex = i
                        vm.anchorRow = rowIndex
                        vm.preview(row.id, item.key)
                        if (home && i >= items.size - 3 && vm.errors[row.id] == null) vm.load(row.id, true)
                    }
                }
            }
            if (page?.nextCursor != null && row.id != "suggest" && !home) item {
                OutlinedButton(onClick = { vm.load(row.id, true) }) { Text(stringResource(R.string.catalog_more)) }
            }
        }
    }
}

@Composable
private fun HomeHero(vm: CatalogViewModel, visible: List<List<BrowseItem>>) {
    val item = vm.featured { id -> visible.getOrNull(vm.sections.indexOfFirst { it.id == id }).orEmpty() }?.second
    Hero(item?.forViewer(vm.session.protectedMedia))
}

@Composable
private fun Hero(item: BrowseItem?) {
    val cinematic = LocalBrowse.current.cinematic
    val api = appContainer().api
    var art by remember(cinematic, item?.key, item?.artwork) { mutableStateOf<String?>(null) }
    LaunchedEffect(cinematic, item?.key, item?.artwork) {
        if (!cinematic) return@LaunchedEffect
        delay(250)
        art = item?.wideArt()
    }
    Row(Modifier.fillMaxWidth().height(113.dp).padding(horizontal = ScreenPadding)) {
        Column(Modifier.weight(1f)) {
            Text(item?.caption().orEmpty(), maxLines = 1, style = MaterialTheme.typography.headlineSmall)
            Text(item?.meta { "%.1f".format(it) }.orEmpty(), color = OttlibColors.Accent, maxLines = 1)
            Text(item?.overview.orEmpty(), maxLines = 2, color = OttlibColors.Muted)
        }
        api.resolve(art)?.let {
            CatalogImage(it, Modifier.width(205.dp).fillMaxHeight(), api.resolve(item?.wideArt(compact = true))) { true }
        }
    }
}
