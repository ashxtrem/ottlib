package dev.ottlib.tv.ui.catalog

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.*

@Composable
fun TitleScreen(vm: CatalogViewModel, source: String?, nav: CatalogNavigation, back: () -> Unit) {
    val detail = vm.detail
    val season = vm.selected
    val focus = remember { FocusRequester() }
    val compact = false
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (detail != null) {
            val item = detail.item
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text(item.caption(), style = MaterialTheme.typography.headlineSmall)
                        Text(item.meta(), color = OttlibColors.Accent)
                        item.overview?.let { Text(it, maxLines = 4, color = OttlibColors.Muted) }
                        if (item.directors.isNotEmpty()) Text(item.directors.joinToString(prefix = "Directed by "), maxLines = 2)
                    }
                    val art = if (compact) item.artwork["poster240"] ?: item.posterUrl
                        else item.artwork["backdrop960"] ?: item.backdropUrl ?: item.posterUrl
                    if (art != null) AsyncImage(appContainer().api.resolve(art), null, Modifier.width(if (compact) 88.dp else 218.dp)
                        .height(132.dp), contentScale = ContentScale.Fit)
                }
            }
            item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(5.dp)) {
                    val actions = vm.actions(item, source, nav, detail)
                    itemsIndexed(actions) { i, action ->
                        ActionButton(action, if (i == 0 && vm.live) Modifier.focusRequester(focus) else Modifier)
                    }
                }
            }
            if (detail.versions.isNotEmpty() && (detail.versions.size > 1 || item.requiresConfirmation || !item.canPlay)) item {
                Text("Versions · choose a file to play", style = MaterialTheme.typography.titleMedium)
                vm.versionActions(detail, source, nav).forEach { action ->
                    ActionButton(action.copy(run = { menu = "Play this version? Progress may differ across cuts." to listOf(action) }))
                }
            }
            if (detail.seasons.isNotEmpty()) item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(5.dp)) {
                    items(detail.seasons, key = { it.id }) { option ->
                        OutlinedButton(onClick = { vm.season(option) }) {
                            Text((if (option == season) "✓ " else "") + option.label())
                        }
                    }
                }
            }
        }
        items(vm.retryActions()) { action -> ActionButton(action) }
        if (season != null) {
            item {
                Text(season.summary(), style = MaterialTheme.typography.titleMedium)
                if (season.gaps.isNotEmpty()) Text("Missing · ${season.gaps.joinToString()}", color = OttlibColors.Warning)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(5.dp)) {
                    items(vm.seasonActions(season) { label, confirm -> menu = label to listOf(confirm) }) { ActionButton(it) }
                }
            }
            items(vm.visible(season.id), key = { it.key }) { episode ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CompositionLocalProvider(LocalCardPlay provides { _, restart ->
                        episode.movieId?.let { id -> if (vm.live) { vm.prepare(id, null, episode, restart); nav.play(id, restart) } }
                    }) {
                        PosterCard(episode.poster(appContainer().api), { vm.open(episode, null, nav.open) }, wide = true,
                            width = 174.dp, allowCardActions = vm.live,
                            quickActions = { menu = episode.title to vm.actions(episode, null, nav) })
                    }
                    Column(Modifier.weight(1f)) {
                        Text(episode.meta())
                        episode.overview?.let { Text(it, maxLines = 2) }
                        ActionButton(vm.actions(episode, null, nav).first())
                    }
                }
            }
            if (vm.pages[season.id]?.nextCursor != null) item {
                OutlinedButton(onClick = { vm.load(season.id, true) }) { Text("More episodes") }
            }
        }
        item {
            OutlinedButton(onClick = back, modifier = if (detail == null || !vm.live) Modifier.focusRequester(focus) else Modifier) { Text("Back") }
        }
    }
    LaunchedEffect(detail?.item?.key) { focus.tryRequestFocus() }
    menu?.let { Menu(it.first, it.second) { menu = null } }
}

@Composable
internal fun EpisodePicker(vm: CatalogViewModel, current: Long, play: (Long) -> Unit, close: () -> Unit) {
    val focus = remember { FocusRequester() }
    val season = vm.selected
    Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedButton(onClick = close, modifier = Modifier.focusRequester(focus)) { Text("Back to playback") }
        vm.detail?.let { title ->
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(title.seasons) { option -> OutlinedButton(onClick = { vm.season(option) }) { Text(option.label()) } }
            }
        }
        if (season != null) {
            Text(season.summary())
            if (season.gaps.isNotEmpty()) Text("Missing · ${season.gaps.joinToString()}", color = OttlibColors.Warning)
        }
        LazyColumn(Modifier.heightIn(max = 245.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(vm.retryActions() + vm.episodeActions(current, play)) { ActionButton(it) }
        }
    }
    LaunchedEffect(Unit) { focus.tryRequestFocus() }
}
