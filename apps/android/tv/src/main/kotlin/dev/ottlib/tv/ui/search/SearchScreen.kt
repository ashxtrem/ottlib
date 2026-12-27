package dev.ottlib.tv.ui.search

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.search.SearchViewModel
import dev.ottlib.tv.ui.components.EmptyMessage
import dev.ottlib.tv.ui.components.LoadingMessage
import dev.ottlib.tv.ui.components.PosterGrid
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.TopDestination
import dev.ottlib.tv.ui.components.TopNavigation
import dev.ottlib.tv.ui.components.TvTextField
import dev.ottlib.tv.ui.components.tryRequestFocus

@Composable
fun SearchScreen(onOpenMovie: (Long) -> Unit, onNavigate: (TopDestination) -> Unit,
    remoteQuery: String? = null, consumed: () -> Unit = {}, onAsk: (() -> Unit)? = null,
) {
    val ask = dev.ottlib.tv.ui.components.rememberAskShortcut(onAsk)
    val container = appContainer()
    val viewModel = viewModel { SearchViewModel(container.api, container.hiddenTitles.keys, container.recentSearches, container.recentSearchScope) }
    LaunchedEffect(remoteQuery) { remoteQuery?.let { viewModel.onTextChange(it); consumed() } }
    val text by viewModel.text.collectAsStateWithLifecycle()
    val paging by viewModel.paging.collectAsStateWithLifecycle()
    val results by viewModel.results.collectAsStateWithLifecycle()
    val recents by viewModel.recents.collectAsStateWithLifecycle()
    val field = remember { FocusRequester() }
    val retryFocus = remember { FocusRequester() }
    val resultFocus = remember { FocusRequester() }
    val firstChip = remember { FocusRequester() }
    // A chip was used: its results take focus when they arrive. The chips stay until then so focus has somewhere to be.
    var awaitingRecent by remember { mutableStateOf(false) }
    val showChips = recents.isNotEmpty() && (text.isEmpty() || awaitingRecent)
    val hasResults = (results as? LoadState.Loaded)?.value?.isNotEmpty() == true
    val handoff by container.findLauncher.available.collectAsStateWithLifecycle()
    val canMaintain by container.canMaintain.collectAsStateWithLifecycle()
    val findAvailable = handoff && canMaintain
    // Nothing matched and the server hands Find to Hashlark: offer the typed text there.
    val offerFind = !paging.hiddenOnly && findAvailable && text.isNotBlank() && (results as? LoadState.Loaded)?.value?.isEmpty() == true
    val findFocus = remember { FocusRequester() }

    Column(Modifier.fillMaxSize()) {
        TopNavigation(TopDestination.Search, onNavigate, ask = ask)
        TvTextField(
            value = text,
            onValueChange = viewModel::onTextChange,
            placeholder = "Search titles or IMDb IDs",
            imeAction = ImeAction.Search,
            modifier = Modifier.padding(horizontal = ScreenPadding, vertical = 12.dp).width(640.dp).focusRequester(field)
                // ↓ goes to the recent chips while the box is empty, else to the results (or the Find button when nothing matched).
                .focusProperties {
                    down = when {
                        text.isEmpty() && showChips -> firstChip
                        paging.error != null || paging.paused -> retryFocus
                        hasResults -> resultFocus
                        offerFind -> findFocus
                        else -> FocusRequester.Default
                    }
                },
        )
        if (showChips) RecentChips(recents, onUse = { awaitingRecent = true; viewModel.useRecent(it) }, onRemove = viewModel::removeRecent, first = firstChip, field = field)
        if (paging.error != null || paging.paused) {
            androidx.tv.material3.OutlinedButton(onClick = viewModel::retry, modifier = Modifier.padding(horizontal = 24.dp).focusRequester(retryFocus)) {
                androidx.tv.material3.Text(paging.error?.let { "Retry · $it" } ?: stringResource(dev.ottlib.tv.R.string.browse_hidden_load_more))
            }
        }
        when (val current = results) {
            null -> EmptyMessage("Type a title. The remote's microphone button works here too.")
            LoadState.Loading -> LoadingMessage("Searching…")
            is LoadState.Failed -> EmptyMessage(current.message)
            is LoadState.Loaded -> if (current.value.isEmpty() && paging.hiddenOnly) {
                    EmptyMessage(if (paging.busy) "Searching…" else stringResource(dev.ottlib.tv.R.string.browse_hidden_match))
                } else if (current.value.isEmpty()) {
                if (offerFind) NoMatchFind(text.trim(), onFind = { container.findLauncher.find(text.trim()) }, focusRequester = findFocus)
                else EmptyMessage("No titles match “${text.trim()}”.")
            }
            else PosterGrid(current.value, onNearEnd = viewModel::loadMore, onOpen = { container.playbackSequence.clear(); onOpenMovie(it.id) }, onFocused = { viewModel.lastFocusedId = it.id }, focusItemId = viewModel.lastFocusedId, focusRequester = resultFocus)
        }
    }
    // Fresh screen: focus the search box. Returning from a movie: focus the poster the user opened.
    // After a chip: the first result once results arrive, or back to the box when nothing matched.
    val settled = results is LoadState.Loaded || results is LoadState.Failed
    LaunchedEffect(settled) {
        if (ask?.returning == true && !awaitingRecent && viewModel.lastFocusedId == null) return@LaunchedEffect
        when {
            awaitingRecent -> if (settled) {
                awaitingRecent = false
                if (hasResults) resultFocus.tryRequestFocus() else field.tryRequestFocus()
            }
            viewModel.lastFocusedId == null -> field.tryRequestFocus()
            settled -> resultFocus.tryRequestFocus()
        }
    }
}
