package dev.ottlib.mobile.ui.catalog

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.mobile.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.*
import dev.ottlib.mobile.ui.search.RecentSearches

@Composable
fun CatalogScreen(vm: CatalogViewModel, nav: CatalogNavigation, switch: () -> Unit) {
    val strings = androidx.compose.ui.platform.LocalContext.current
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val width = windowWidth()
    val search = vm.screen == "search"
    val home = vm.screen == "home"
    var filters by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    Column(Modifier.fillMaxSize().padding(horizontal = width.gutter)) {
        if (search) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Entry(vm.options.text, "Titles, people or IMDb ID", Modifier.weight(1f)) {
                    vm.change(vm.options.copy(text = it.take(128)))
                }
                VoiceSearch { vm.change(vm.options.copy(text = it)) }
            }
            if (vm.options.text.isBlank()) RecentSearches(vm.recents, { vm.change(vm.options.copy(text = it)) }, vm::forget)
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(vm.retryActions()) { ActionButton(it) }
            if (home) {
                item { OutlinedButton(onClick = { menu = strings.getString(R.string.catalog_customize) to vm.homeActions() }) { Text(stringResource(R.string.catalog_customize)) } }
                item { OutlinedButton(onClick = nav.files) { Text(stringResource(R.string.catalog_files)) } }
                item { OutlinedButton(onClick = switch) { Text(stringResource(R.string.catalog_profile)) } }
            } else {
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
            LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (home) item { Feature(vm, nav) }
                items(vm.sections, key = { it.id }) { row ->
                    val page = vm.pages[row.id]
                    LaunchedEffect(row.id) { if (page == null && vm.errors[row.id] == null) vm.load(row.id) }
                    Row {
                        Text("${row.title} · ${page?.total ?: "…"}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        if (home) TextButton(onClick = { menu = row.title to vm.rowActions(row, nav) }) { Text("Options") }
                        if (vm.errors[row.id] != null) TextButton(onClick = { vm.retry(row.id) }) { Text(stringResource(R.string.catalog_retry)) }
                    }
                    val wide = row.id == "continue" || row.id == "episode"
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(vm.visible(row.id), key = { it.key }) { item ->
                            Column(Modifier.width(if (wide) 212.dp else width.posterWidth)) {
                                PosterCard(item.poster(appContainer().api), { vm.open(item, row.id, nav.open) }, Modifier.fillMaxWidth(), wide)
                                if (home) TextButton(onClick = { vm.hero = item }) { Text(stringResource(R.string.catalog_preview)) }
                            }
                        }
                        if (page?.nextCursor != null && row.id != "suggest") item {
                            OutlinedButton(onClick = { vm.load(row.id, true) }) { Text(stringResource(R.string.catalog_more)) }
                        }
                    }
                }
                if (home && vm.sections.isEmpty()) item { Text(if (vm.loading.isEmpty()) strings.getString(R.string.catalog_empty) else "Loading…") }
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
    val item = vm.hero ?: vm.sections.firstNotNullOfOrNull { vm.visible(it.id).firstOrNull() } ?: return
    val compact = windowWidth() == WindowWidth.Compact
    val art = item.artwork[if (compact) "backdrop480" else "backdrop960"] ?: item.backdropUrl
    if (art != null) AsyncImage(appContainer().api.resolve(art), null,
        Modifier.fillMaxWidth().height(if (compact) 150.dp else 210.dp), contentScale = ContentScale.Crop)
    Text(item.title, style = MaterialTheme.typography.headlineSmall, maxLines = 2)
    Text(item.meta(), color = OttlibColors.Accent, maxLines = 2)
    item.overview?.let { Text(it, maxLines = 2) }
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(vm.actions(item, vm.sections.find { row -> vm.visible(row.id).any { it.key == item.key } }?.id, nav)) { ActionButton(it) }
    }
}
