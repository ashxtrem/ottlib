package dev.ottlib.tv.ui.catalog

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import coil3.compose.AsyncImage
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.suggestions.SuggestionSource
import dev.ottlib.core.presentation.suggestions.rememberSuggestions
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.*
import dev.ottlib.tv.ui.suggestions.SuggestionsRow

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
    val list = rememberLazyListState()
    val actionsState = rememberLazyListState()
    val episodes = season?.let { vm.visible(it.id) }.orEmpty()
    val episodeFocus = remember { FocusRequester() }
    val target = episodes.indexOfFirst { it.key == vm.anchor?.second }.takeIf { it >= 0 }
        ?: vm.anchorIndex.coerceAtMost(episodes.lastIndex)
    val versions = detail != null && detail.versions.isNotEmpty() &&
        (detail.versions.size > 1 || detail.item.requiresConfirmation || !detail.item.canPlay)
    val retries = vm.retryActions()
    val episodeOffset = 4 + retries.size + (if (versions) 1 else 0)
    val compact = false
    val suggestions = rememberSuggestions(detail?.item?.movieId?.let(SuggestionSource::Title))
    // Read once per entry: Back from a suggestion's details puts focus on its card again.
    val returnTo = remember { vm.openedSuggestion }
    val returnFocus = remember { FocusRequester() }
    var menu by remember { mutableStateOf<Pair<String, List<CatalogAction>>?>(null) }
    LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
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
                    if (art != null) AsyncImage(appContainer().api.resolve(art), null, Modifier.width(if (compact) 88.dp else 218.dp)
                        .height(132.dp), contentScale = ContentScale.Fit)
                }
            }
            item {
                LazyRow(state = actionsState, horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(5.dp)) {
                    val actions = vm.actions(item, source, nav, detail)
                    itemsIndexed(actions) { i, action ->
                        ActionButton(action, (if (i == 0 && vm.live) Modifier.focusRequester(focus) else Modifier)
                            .onFocusChanged { if (it.isFocused) vm.anchor = null })
                    }
                }
            }
            if (versions) item {
                Text("Versions · choose a file to play", style = MaterialTheme.typography.titleMedium)
                vm.versionActions(detail, source, nav).forEach { action ->
                    ActionButton(action.copy(run = { menu = strings.getString(R.string.catalog_select_version) to listOf(action) }))
                }
            }
            if (detail.seasons.isNotEmpty()) item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(5.dp)) {
                    items(detail.seasons, key = { it.id }) { option ->
                        OutlinedButton(onClick = { vm.anchor = null; vm.season(option) }, modifier = Modifier.semantics { selected = option == season }) {
                            Text((if (option == season) "✓ " else "") + option.label())
                        }
                    }
                }
            }
        }
        items(retries) { action -> ActionButton(action) }
        if (season != null) {
            item {
                Text(season.summary(), style = MaterialTheme.typography.titleMedium)
                if (season.gaps.isNotEmpty()) Text("Missing · ${season.gaps.joinToString()}", color = OttlibColors.Warning)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(5.dp)) {
                    items(vm.seasonActions(season) { label, confirm -> menu = label to listOf(confirm) }) { ActionButton(it) }
                }
            }
            itemsIndexed(episodes, key = { _, episode -> episode.key }) { index, episode ->
                fun focused() {
                    vm.anchor = season.id to episode.key
                    vm.anchorIndex = index
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    CompositionLocalProvider(LocalCardPlay provides { _, restart ->
                        episode.movieId?.let { id -> if (vm.live) { vm.prepare(id, null, episode, restart); nav.play(id, restart) } }
                    }) {
                        PosterCard(episode.poster(appContainer().api), { vm.open(episode, null, nav.open) }, wide = true,
                            modifier = if (target == index) Modifier.focusRequester(episodeFocus) else Modifier,
                            width = 174.dp, allowCardActions = vm.live, onFocused = ::focused,
                            quickActions = { menu = episode.title to vm.actions(episode, null, nav) })
                    }
                    Column(Modifier.weight(1f)) {
                        Text(episode.meta())
                        episode.overview?.let { Text(it, maxLines = 2) }
                        ActionButton(vm.actions(episode, null, nav).first(), Modifier.onFocusChanged { if (it.isFocused) focused() })
                    }
                }
            }
            if (vm.pages[season.id]?.nextCursor != null) item {
                OutlinedButton(onClick = { vm.load(season.id, true) }) { Text(stringResource(R.string.catalog_episodes)) }
            }
        }
        if (vm.live && suggestions.isNotEmpty()) item {
            SuggestionsRow(
                suggestions, onOpen = { vm.openedSuggestion = it.key; nav.suggested(it) },
                cardModifier = { if (it.key == returnTo) Modifier.focusRequester(returnFocus) else Modifier },
            )
        }
        item {
            OutlinedButton(onClick = back, modifier = if (detail == null || !vm.live) Modifier.focusRequester(focus) else Modifier) { Text(stringResource(R.string.catalog_back)) }
        }
    }
    LaunchedEffect(detail?.item?.key) {
        val returning = vm.openedSuggestion != null && vm.live && suggestions.any { it.key == vm.openedSuggestion }
        if (detail != null) vm.openedSuggestion = null
        if (detail == null) {
            focus.tryRequestFocus()
        } else if (returning) {
            withFrameNanos { }
            // The row sits just above the closing Back button.
            list.scrollToItem((list.layoutInfo.totalItemsCount - 2).coerceAtLeast(0))
            withFrameNanos { }
            returnFocus.tryRequestFocus()
        } else if (vm.anchor != null && vm.anchor?.first == season?.id && target >= 0) {
            list.scrollToItem(episodeOffset + target)
            withFrameNanos { }
            episodeFocus.tryRequestFocus()
        } else {
            list.scrollToItem(if (vm.live) 0 else (list.layoutInfo.totalItemsCount - 1).coerceAtLeast(0))
            if (vm.live) actionsState.scrollToItem(0)
            withFrameNanos { }
            focus.tryRequestFocus()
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
    LaunchedEffect(Unit) { focus.tryRequestFocus() }
}
