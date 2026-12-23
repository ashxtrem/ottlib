package dev.ottlib.tv.ui.library

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.ottlib.core.network.MovieSort
import dev.ottlib.core.presentation.Choice
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.library.LibraryChoices
import dev.ottlib.core.presentation.library.LibraryPreset
import dev.ottlib.core.presentation.library.LibraryViewModel
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.SuggestionSource
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.suggestions.rememberSuggestions
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.ChoiceDialog
import dev.ottlib.tv.ui.components.EmptyMessage
import dev.ottlib.tv.ui.components.ErrorMessage
import dev.ottlib.tv.ui.components.FilterButton
import dev.ottlib.tv.ui.components.FooterFocus
import dev.ottlib.tv.ui.components.LoadingMessage
import dev.ottlib.tv.ui.components.PosterGrid
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.TopDestination
import dev.ottlib.tv.ui.components.TopNavigation
import dev.ottlib.tv.ui.components.tryRequestFocus
import dev.ottlib.tv.ui.suggestions.PERSON_SUGGESTIONS_HEADING
import dev.ottlib.tv.ui.suggestions.personSuggestions

private enum class LibraryDialog { Sort, Watched, Genre, Type }

private val sortChoices = LibraryChoices.sort
private val watchedChoices = LibraryChoices.watched
private val typeChoices = LibraryChoices.type

@Composable
fun LibraryScreen(onOpenMovie: (Long) -> Unit, onNavigate: (TopDestination) -> Unit) {
    LibraryGrid(onOpenMovie, preset = null) { TopNavigation(TopDestination.Library, onNavigate) }
}

/**
 * The filterable library grid under [header]. A [preset] (actor or collection) stays applied through every filter change,
 * and gets its own view model so it never shares state with the top-level library. An actor's grid ends with what else
 * they are in that the library lacks.
 */
@Composable
fun LibraryGrid(onOpenMovie: (Long) -> Unit, preset: LibraryPreset?, onOpenSuggested: (SuggestedTitle) -> Unit = {}, header: @Composable () -> Unit) {
    val container = appContainer()
    val viewModel = viewModel(key = preset?.let { "library-$it" }) { LibraryViewModel(container.api, container.librarySync, container.hiddenTitles.keys, preset, container.activeViewer) }
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var dialog by remember { mutableStateOf<LibraryDialog?>(null) }
    val firstPoster = remember { FocusRequester() }
    val filters = state.filters
    val actor = preset?.actor
    val suggestions = rememberSuggestions(actor?.let(SuggestionSource::Person))
    val find = rememberQuickFind()
    // Read once per entry: Back from a suggestion's details puts focus on its card again.
    val returnTo = remember { viewModel.openedSuggestion }
    val returnFocus = remember { FocusRequester() }

    Column(Modifier.fillMaxSize()) {
        header()
        Row(Modifier.padding(horizontal = ScreenPadding, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            FilterButton("Sort", sortChoices.first { it.value == filters.sort }.label, filters.sort != MovieSort.Title, onClick = { dialog = LibraryDialog.Sort })
            FilterButton("Show", watchedChoices.first { it.value == filters.watched }.label, filters.watched != null, onClick = { dialog = LibraryDialog.Watched })
            FilterButton("Genre", filters.genre ?: "Any", filters.genre != null, onClick = { dialog = LibraryDialog.Genre })
            FilterButton("Type", typeChoices.first { it.value == filters.mediaType }.label, filters.mediaType != null, onClick = { dialog = LibraryDialog.Type })
            Spacer(Modifier.width(12.dp))
            state.total?.let { Text(if (it == 1) "1 title" else "$it titles", style = MaterialTheme.typography.titleSmall, color = OttlibColors.Muted) }
        }
        if (state.error != null || state.paused) {
            val retry = remember { FocusRequester() }
            LaunchedEffect(Unit) { if (state.items.isEmpty()) retry.tryRequestFocus() }
            androidx.tv.material3.OutlinedButton(onClick = viewModel::retry, modifier = Modifier.padding(horizontal = 24.dp).focusRequester(retry)) {
                androidx.tv.material3.Text(state.error?.let { "Retry · $it" } ?: stringResource(dev.ottlib.tv.R.string.browse_hidden_load_more))
            }
        }
        when {
            state.items.isEmpty() && state.error != null -> EmptyMessage(state.error!!)
            state.items.isEmpty() && state.loading -> LoadingMessage()
            state.items.isEmpty() && state.paused -> EmptyMessage(stringResource(dev.ottlib.tv.R.string.browse_hidden_titles))
            state.items.isEmpty() -> EmptyMessage("Nothing matches these filters.")
            else -> PosterGrid(
                state.items,
                onOpen = {
                    // filters already carry the preset's actor and collection, so the queue holds only this grid's titles.
                    if (filters.collectionId != null) {
                        container.playbackSequence.choose(it.id, dev.ottlib.core.model.QueueContext("collection"))
                    } else container.playbackSequence.clear()
                    onOpenMovie(it.id)
                },
                onNearEnd = viewModel::loadMore,
                onFocused = { viewModel.lastFocusedId = it.id },
                focusItemId = viewModel.lastFocusedId,
                focusRequester = firstPoster,
                footer = {
                    if (actor != null && state.nextCursor == null) personSuggestions(
                        actor, suggestions, onOpen = { viewModel.openedSuggestion = it.key; onOpenSuggested(it) }, find = find,
                        cardModifier = { if (it.key == returnTo) Modifier.focusRequester(returnFocus) else Modifier },
                    )
                },
                footerFocus = suggestions.indexOfFirst { it.key == returnTo }.takeIf { it >= 0 }?.let { FooterFocus(it + PERSON_SUGGESTIONS_HEADING, returnFocus) },
            )
        }
    }

    LaunchedEffect(filters, state.items.isNotEmpty()) {
        // The grid itself focuses the suggestion this screen was left for.
        val returning = viewModel.openedSuggestion != null && suggestions.any { it.key == viewModel.openedSuggestion }
        viewModel.openedSuggestion = null
        if (state.items.isNotEmpty() && !returning) firstPoster.tryRequestFocus()
    }

    when (dialog) {
        LibraryDialog.Sort -> ChoiceDialog("Sort by", sortChoices, filters.sort, onSelect = { viewModel.setFilters(filters.copy(sort = it)) }, onDismiss = { dialog = null })
        LibraryDialog.Watched -> ChoiceDialog("Show", watchedChoices, filters.watched, onSelect = { viewModel.setFilters(filters.copy(watched = it)) }, onDismiss = { dialog = null })
        LibraryDialog.Genre -> ChoiceDialog(
            "Genre",
            listOf(Choice<String?>("Any", null)) + state.genres.map { Choice<String?>(it, it) },
            filters.genre,
            onSelect = { viewModel.setFilters(filters.copy(genre = it)) },
            onDismiss = { dialog = null },
        )
        LibraryDialog.Type -> ChoiceDialog("Type", typeChoices, filters.mediaType, onSelect = { viewModel.setFilters(filters.copy(mediaType = it)) }, onDismiss = { dialog = null })
        null -> Unit
    }
}
