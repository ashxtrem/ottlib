package dev.ottlib.mobile.ui.catalog

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.mobile.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.material3.*
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.suggestions.SuggestionSource
import dev.ottlib.core.presentation.suggestions.rememberSuggestions
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.*
import dev.ottlib.mobile.ui.suggestions.SuggestionsRow

@Composable
fun TitleScreen(vm: CatalogViewModel, source: String?, nav: CatalogNavigation, back: () -> Unit) {
    val strings = androidx.compose.ui.platform.LocalContext.current
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val detail = vm.detail
    val season = vm.selected
    val focus = remember { FocusRequester() }
    val compact = windowWidth() == WindowWidth.Compact
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    val episodeState = rememberLazyListState()
    val suggestions = rememberSuggestions(detail?.item?.movieId?.let(SuggestionSource::Title))
    val titleContent: LazyListScope.() -> Unit = {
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
                        else item.wideArt() ?: item.posterUrl
                    if (art != null && (compact || detail.seasons.isEmpty())) AsyncImage(appContainer().api.resolve(art), null, Modifier.width(if (compact) 88.dp else 218.dp)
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
            if (vm.live && item.available && item.canPlay && !item.requiresConfirmation) {
                item.movieId?.let { id ->
                    item { PlayOnTv(id, item.caption(), vm.session) }
                }
            }
            if (detail.versions.isNotEmpty() && (detail.versions.size > 1 || item.requiresConfirmation || !item.canPlay)) item {
                Text("Versions · choose a file to play", style = MaterialTheme.typography.titleMedium)
                vm.versionActions(detail, source, nav).forEach { action ->
                    ActionButton(action.copy(run = { menu = strings.getString(R.string.catalog_select_version) to listOf(action) }))
                }
            }
            if (compact && detail.seasons.isNotEmpty()) item {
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
    }
    val episodeContent: LazyListScope.() -> Unit = {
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
                    PosterCard(episode.poster(appContainer().api), { vm.open(episode, null, nav.open) },
                        Modifier.width(if (compact) 132.dp else 140.dp), wide = true)
                    Column(Modifier.weight(1f)) {
                        Text(episode.meta(), maxLines = 2)
                        if (!compact) episode.overview?.let { Text(it, maxLines = 3) }
                        ActionButton(vm.actions(episode, null, nav).first())
                        TextButton(onClick = { menu = episode.title to vm.actions(episode, null, nav) }) { Text(stringResource(R.string.catalog_more)) }
                    }
                }
            }
            if (vm.pages[season.id]?.nextCursor != null) item {
                OutlinedButton(onClick = { vm.load(season.id, true) }) { Text(stringResource(R.string.catalog_episodes)) }
            }
        }
    }
    val closeContent: LazyListScope.() -> Unit = {
        if (vm.live && suggestions.isNotEmpty()) item { SuggestionsRow(suggestions, appContainer().findLauncher) }
        item {
            OutlinedButton(onClick = back, modifier = if (detail == null || !vm.live) Modifier.focusRequester(focus) else Modifier) { Text(stringResource(R.string.catalog_back)) }
        }
    }


    if (compact || detail == null || detail.seasons.isEmpty()) {
        LazyColumn(Modifier.fillMaxSize().safeDrawingPadding(), state = episodeState, contentPadding = PaddingValues(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            titleContent()
            episodeContent()
            closeContent()
        }
    } else {
        Row(Modifier.fillMaxSize().safeDrawingPadding()) {
            LazyColumn(Modifier.weight(0.42f), contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                titleContent()
                items(detail.seasons, key = { it.id }) { option ->
                    FilterChip(selected = option == season, onClick = { vm.season(option) },
                        label = { Text(option.summary()) }, modifier = Modifier.fillMaxWidth())
                }
                closeContent()
            }
            LazyColumn(Modifier.weight(0.58f), state = episodeState, contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                episodeContent()
            }
        }
    }
    menu?.let { Menu(it.first, it.second) { menu = null } }
}

@Composable
internal fun EpisodePicker(vm: CatalogViewModel, current: Long, play: (Long) -> Unit, close: () -> Unit) {
    androidx.lifecycle.compose.LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    val focus = remember { FocusRequester() }
    val season = vm.selected
    Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedButton(onClick = close, modifier = Modifier.focusRequester(focus)) { Text(stringResource(R.string.catalog_back_playback)) }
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

}
