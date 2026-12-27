package dev.ottlib.mobile.ui.catalog

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.mobile.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.launch
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.*
import dev.ottlib.mobile.ui.search.RecentSearches

@Composable
fun CatalogScreen(vm: CatalogViewModel, nav: CatalogNavigation, onAsk: (() -> Unit)? = null) {
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val width = windowWidth()
    val search = vm.screen == "search"
    val home = vm.screen == "home"
    var filters by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val retries = vm.retryActions()
    val rows = vm.sections
    val empty = home && vm.hidden != null && vm.loading["home"] != true && vm.errors["home"] == null &&
        rows.all { row -> vm.pages[row.id]?.let { it.nextCursor == null && vm.visible(row.id).isEmpty() } == true }
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = width.gutter).padding(top = 8.dp)) {
        dev.ottlib.mobile.ui.ask.AskShortcut(onAsk)
        if (search) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Entry(vm.options.text, "Titles, people or IMDb ID", Modifier.weight(1f)) {
                    vm.change(vm.options.copy(text = it.take(128)))
                }
                VoiceSearch { vm.change(vm.options.copy(text = it)) }
            }
            if (vm.options.text.isBlank()) RecentSearches(vm.recents, { vm.change(vm.options.copy(text = it)) }, vm::forget)
        }
        if (!home || retries.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(retries) { ActionButton(it) }
            if (!home) {
                if (!search && vm.screen != "list") {
                    items(listOf("movie", "series", "unresolved")) { kind ->
                        FilterChip(selected = vm.options.rules.kind == kind, onClick = { vm.switchKind(kind) },
                            label = { Text(when (kind) { "movie" -> "Movies"; "series" -> "Series"; else -> "Unmatched" }) })
                    }
                }
                item { OutlinedButton(onClick = { filters = true }) { Text(stringResource(R.string.catalog_filters)) } }
                if (!search && vm.options.sort == "title" && vm.screen != "list") item {
                    OutlinedButton(onClick = {
                        menu = "Jump to" to (listOf("All") + ('A'..'Z').map(Char::toString)).map { letter ->
                            CatalogAction(letter) { vm.change(vm.options.copy(seek = letter.takeUnless { it == "All" })) }
                        }
                    }) { Text("A–Z") }
                }
            }
        }
        if (home || search) {
            LazyColumn(state = list, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (home) item {
                    Feature(vm, nav)
                    if (empty) {
                        Text(stringResource(if (vm.session.restricted) R.string.catalog_empty else R.string.catalog_empty_files))
                        if (!vm.session.restricted) OutlinedButton(onClick = nav.files) { Text(stringResource(R.string.catalog_files)) }
                    } else if (rows.isEmpty() && vm.loading["home"] == true) LinearProgressIndicator(Modifier.fillMaxWidth())
                }
                items(vm.sections, key = { it.id }) { row ->
                    val page = vm.pages[row.id]
                    val visible = remember(page, vm.hidden) { vm.visible(row.id) }
                    LaunchedEffect(row.id, page, vm.hidden) {
                        if (vm.errors[row.id] != null) return@LaunchedEffect
                        if (page == null) vm.load(row.id)
                        else if (home && vm.hidden != null && visible.isEmpty() && page.nextCursor != null) vm.load(row.id, true)
                    }
                    if (home && visible.isEmpty() && (page != null || vm.errors[row.id] != null)) return@items
                    Row {
                        Text("${row.title} · ${page?.total ?: "…"}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        if (vm.errors[row.id] != null) TextButton(onClick = { vm.retry(row.id) }) { Text(stringResource(R.string.catalog_retry)) }
                    }
                    Spacer(Modifier.height(8.dp))
                    val wide = row.id == "continue" || row.id == "episode"
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        itemsIndexed(visible, key = { _, item -> item.key }) { index, item ->
                            if (home && index >= visible.size - 3 && page?.nextCursor != null) {
                                LaunchedEffect(page.nextCursor) {
                                    if (vm.errors[row.id] == null) vm.load(row.id, true)
                                }
                            }
                            val preview = stringResource(R.string.catalog_preview)
                            PosterCard(item.poster(appContainer().api), { vm.open(item, row.id, nav.open) },
                                Modifier.width(if (wide) 212.dp else width.posterWidth), wide,
                                onLongClick = if (!home) null else ({
                                    val feature = CatalogAction(preview) {
                                        vm.preview(row.id, item.key)
                                        scope.launch { list.scrollToItem(0) }
                                    }
                                    menu = item.title to (listOf(feature) + vm.actions(item, row.id, nav) + vm.rowActions(row, nav))
                                }))
                        }
                        if (!home && page?.nextCursor != null && row.id != "suggest") item {
                            OutlinedButton(onClick = { vm.load(row.id, true) }) { Text(stringResource(R.string.catalog_more)) }
                        }
                    }
                }
            }
        } else {
            val page = vm.pages[vm.screen]
            key(vm.options) {
                LazyVerticalGrid(GridCells.Adaptive(width.posterWidth),
                    horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item(span = { GridItemSpan(maxLineSpan) }) { Text("${page?.total ?: "…"} titles · ${vm.options.sort}") }
                    items(vm.visible(vm.screen), key = { it.key }) { item ->
                        PosterCard(item.poster(appContainer().api), { vm.open(item, null, nav.open) }, Modifier.fillMaxWidth())
                    }
                    if (page?.nextCursor != null) item(span = { GridItemSpan(maxLineSpan) }) {
                        OutlinedButton(onClick = { vm.load(vm.screen, true) }) { Text(stringResource(R.string.catalog_more_items)) }
                    }
                }
            }
        }
    }
    if (filters) FilterMenu(vm, nav) { filters = false }
    menu?.let { Menu(it.first, it.second) { menu = null } }
}

@Composable
private fun Feature(vm: CatalogViewModel, nav: CatalogNavigation) {
    val (source, item) = vm.featured() ?: return
    val compact = windowWidth() == WindowWidth.Compact
    val art = item.wideArt(compact)
    var expanded by remember(source, item.key) { mutableStateOf(false) }
    val actions = vm.actions(item, source, nav)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            Text(item.caption(), style = MaterialTheme.typography.headlineSmall, maxLines = 2)
            Text(item.meta(), color = OttlibColors.Accent, maxLines = 2)
            item.overview?.let { Text(it, color = OttlibColors.Muted, maxLines = 2) }
        }
        if (!compact && art != null) AsyncImage(appContainer().api.resolve(art), null,
            Modifier.width(200.dp).aspectRatio(16f / 9), contentScale = ContentScale.Crop)
    }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (item.movieId != null && item.canPlay && !item.requiresConfirmation) {
            val play = actions.first()
            Button(onClick = play.run, enabled = play.enabled) { Text(play.label) }
        }
        OutlinedButton(onClick = { vm.open(item, source, nav.open) }) { Text(stringResource(R.string.catalog_details)) }
        IconButton(onClick = { expanded = true }) {
            Icon(Icons.Default.MoreVert, contentDescription = stringResource(R.string.catalog_actions))
        }
    }
    if (expanded) {
        val row = vm.sections.find { it.id == source }
        Menu(item.title, actions + row?.let { vm.rowActions(it, nav) }.orEmpty()) { expanded = false }
    }
}
