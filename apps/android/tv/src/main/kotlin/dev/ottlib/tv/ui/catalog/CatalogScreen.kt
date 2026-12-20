package dev.ottlib.tv.ui.catalog

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import coil3.compose.AsyncImage
import dev.ottlib.core.model.BrowseItem
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.*
import dev.ottlib.tv.ui.search.RecentChips
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun CatalogScreen(vm: CatalogViewModel, nav: CatalogNavigation, tab: TopDestination, navigate: (TopDestination) -> Unit) {
    val strings = androidx.compose.ui.platform.LocalContext.current
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val field = remember { FocusRequester() }
    val files = remember { FocusRequester() }
    val first = remember { FocusRequester() }
    val search = vm.screen == "search"
    val home = vm.screen == "home"
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    var filters by remember { mutableStateOf(false) }
    val rows = vm.sections
    val fallback = rows.firstOrNull { vm.visible(it.id).isNotEmpty() }?.id
    var restoring by remember { mutableStateOf(home || vm.anchor != null) }
    val returnKey = vm.anchor?.first
    val destination = if (returnKey != null && rows.any { it.id == returnKey } && vm.visible(returnKey).isNotEmpty())
        returnKey else rows.getOrNull(vm.anchorRow)?.id?.takeIf { vm.visible(it).isNotEmpty() } ?: fallback

    BackHandler(list.firstVisibleItemIndex > 0) {
        scope.launch { list.scrollToItem(0); field.tryRequestFocus() }
    }
    LaunchedEffect(Unit) {
        if (!restoring) field.tryRequestFocus()
    }
    LaunchedEffect(restoring, destination, vm.loading.size, vm.hidden) {
        if (!home && !search) return@LaunchedEffect
        if (restoring && destination != null) list.scrollToItem(rows.indexOfFirst { it.id == destination })
        else if (restoring && vm.loading.isEmpty() && vm.hidden != null && (!home || rows.isEmpty() ||
            rows.take(3).all { vm.pages[it.id] != null || vm.errors[it.id] != null })) {
            restoring = false
            if (home && rows.isEmpty() && !vm.session.restricted && vm.errors.isEmpty()) files.tryRequestFocus() else field.tryRequestFocus()
        }
    }
    Column(Modifier.fillMaxSize()) {
        TopNavigation(tab, navigate)
        if (home) Hero(vm.featured()?.second)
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
        LazyRow(contentPadding = PaddingValues(horizontal = ScreenPadding, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (!search) item {
                OutlinedButton(onClick = {
                    if (home) menu = strings.getString(R.string.catalog_customize) to vm.homeActions() else filters = true
                }, modifier = Modifier.focusRequester(field)) {
                    Text(if (home) strings.getString(R.string.catalog_customize) else "Filters · ${vm.options.sort}")
                }
            }
            items(vm.retryActions()) { ActionButton(it) }
            if (home) if (!vm.session.restricted) item { OutlinedButton(onClick = nav.files, modifier = Modifier.focusRequester(files)) { Text(stringResource(R.string.catalog_files)) } }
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
        } else LazyColumn(Modifier.weight(1f), state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(rows, key = { _, row -> row.id }) { index, row ->
                SectionRow(vm, nav, row, index, restoring && row.id == destination,
                    { restoring = false }, { label, actions -> menu = label to actions })
            }
            if (rows.isEmpty() && !search) item { Text(if (vm.loading.isEmpty()) strings.getString(if (vm.session.restricted) R.string.catalog_empty else R.string.catalog_empty_files) else "Loading…", Modifier.padding(ScreenPadding)) }
        }
    }
    menu?.let { Menu(it.first, it.second) { menu = null } }
    if (filters) FilterMenu(vm, nav) { filters = false }
}

@Composable
private fun SectionRow(vm: CatalogViewModel, nav: CatalogNavigation, row: Section, rowIndex: Int,
    restore: Boolean, restored: () -> Unit, menu: (String, List<CatalogAction>) -> Unit) {
    val page = vm.pages[row.id]
    val items = vm.visible(row.id)
    val list = rememberLazyListState()
    val focus = remember { FocusRequester() }
    val home = vm.screen == "home"
    val wide = row.id == "continue" || row.id == "episode"
    val index = if (home && vm.anchor == null) items.indexOfFirst { it.canPlay && !it.requiresConfirmation }.coerceAtLeast(0).coerceAtMost(items.lastIndex)
        else items.indexOfFirst { it.key == vm.anchor?.second }.takeIf { it >= 0 } ?: vm.anchorIndex.coerceAtMost(items.lastIndex)
    LaunchedEffect(row.id) { if (page == null && vm.errors[row.id] == null) vm.load(row.id) }
    LaunchedEffect(restore, index) {
        if (restore && index >= 0) {
            list.scrollToItem(index)
            withFrameNanos { }
            focus.tryRequestFocus()
            restored()
        }
    }
    Row(Modifier.padding(horizontal = ScreenPadding), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${row.title} · ${page?.total ?: "…"}", style = MaterialTheme.typography.titleMedium)
        if (home) OutlinedButton(onClick = { menu(row.title, vm.rowActions(row, nav)) }) { Text(stringResource(R.string.catalog_options)) }
        if (vm.errors[row.id] != null) OutlinedButton(onClick = { vm.retry(row.id) }) { Text(stringResource(R.string.catalog_retry)) }
    }
    if (items.isEmpty() && page != null && page.nextCursor == null) Text("No visible titles", Modifier.padding(start = ScreenPadding))
    LazyRow(state = list, contentPadding = PaddingValues(horizontal = ScreenPadding, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        itemsIndexed(items, key = { _, item -> item.key }) { i, item ->
            val actions = vm.actions(item, row.id, nav)
            CompositionLocalProvider(LocalCardPlay provides { _, restart ->
                if (vm.live && item.canPlay) {
                    val id = item.movieId
                    if (id != null) { vm.prepare(id, row.id, item, restart); nav.play(id, restart) }
                }
            }) {
                PosterCard(item.poster(appContainer().api), { vm.open(item, row.id, nav.open) },
                    if (restore && i == index) Modifier.focusRequester(focus) else Modifier,
                    wide = wide, width = if (wide) 230.dp else 116.dp,
                    quickActions = { menu(item.title, actions) }) {
                    vm.anchor = row.id to item.key
                    vm.anchorIndex = i
                    vm.anchorRow = rowIndex
                    vm.preview(row.id, item.key)
                }
            }
        }
        if (page?.nextCursor != null && row.id != "suggest") item {
            OutlinedButton(onClick = { vm.load(row.id, true) }) { Text(stringResource(R.string.catalog_more)) }
        }
    }
}

@Composable
private fun Hero(item: BrowseItem?) {
    val cinematic = LocalBrowse.current.cinematic
    var art by remember(cinematic, item?.key) { mutableStateOf<String?>(null) }
    LaunchedEffect(cinematic, item?.key, item?.artwork) {
        if (!cinematic) return@LaunchedEffect
        delay(250)
        art = item?.wideArt()
    }
    Row(Modifier.fillMaxWidth().height(113.dp).padding(horizontal = ScreenPadding)) {
        Column(Modifier.weight(1f)) {
            Text(item?.caption().orEmpty(), maxLines = 1, style = MaterialTheme.typography.headlineSmall)
            Text(item?.meta().orEmpty(), color = OttlibColors.Accent, maxLines = 1)
            Text(item?.overview.orEmpty(), maxLines = 2, color = OttlibColors.Muted)
        }
        if (art != null) AsyncImage(appContainer().api.resolve(art), null, Modifier.width(205.dp).fillMaxHeight(), contentScale = ContentScale.Crop)
    }
}
