package dev.ottlib.tv.ui.suggestions

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.OutlinedButton
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.ratingsLine
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.SuggestedTitleDetails
import dev.ottlib.core.presentation.suggestions.SuggestedTitleViewModel
import dev.ottlib.core.presentation.suggestions.find
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.AmbientBackdrop
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.tryRequestFocus
import dev.ottlib.tv.ui.details.CastCard
import dev.ottlib.tv.ui.details.TitleLogo
import kotlinx.coroutines.launch

/** As many people as fit across the screen: most open nothing, so focus could not scroll to the rest. */
private const val CAST_SHOWN = 8
private const val SCROLL_STEP = 240f

/**
 * Read about a title the library lacks, then send it to Hashlark. Find has the initial focus and works from what the card
 * knew, so it never waits for the details. The cast the library knows can be opened; [onOpenActor] shows their titles.
 */
@Composable
fun SuggestedTitleScreen(title: SuggestedTitle, onOpenActor: (String) -> Unit, onBack: () -> Unit) {
    val container = appContainer()
    val viewModel = viewModel(key = "suggested-${title.key}") { SuggestedTitleViewModel(container.api, title) }
    val state by viewModel.details.collectAsStateWithLifecycle()
    val details = (state as? LoadState.Loaded)?.value
    val canFind = rememberQuickFind() != null
    val primary = remember { FocusRequester() }
    val restore = remember { FocusRequester() }
    // Read once per entry: Back from an actor's titles returns to their card.
    val returnTo = remember { viewModel.openedActor }
    val scroll = rememberScrollState()

    Box(Modifier.fillMaxSize()) {
        AmbientBackdrop(details?.backdropUrl ?: title.posterUrl, blurred = details?.backdropUrl == null, strength = if (details?.backdropUrl != null) 0.6f else 0.35f)
        Column(
            Modifier.fillMaxSize().scrollPastText(scroll).padding(horizontal = ScreenPadding, vertical = 32.dp).verticalScroll(scroll),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Not in your library", style = MaterialTheme.typography.labelLarge, color = OttlibColors.Accent)
            TitleLogo(details?.logoUrl, details?.title ?: title.title)
            Text(details?.let { listOf(it.meta, it.ratings.ratingsLine()).filter(String::isNotEmpty).joinToString("  ·  ") } ?: title.facts, style = MaterialTheme.typography.titleMedium, color = OttlibColors.Muted)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                if (canFind) Button(onClick = { container.findLauncher.find(title, details?.imdbId) }, modifier = Modifier.focusRequester(primary)) { Text("Find in Hashlark") }
                else OutlinedButton(onClick = onBack, modifier = Modifier.focusRequester(primary)) { Text("Back") }
                if (state is LoadState.Failed) OutlinedButton(onClick = viewModel::load) { Text("Try again") }
            }
            when (val current = state) {
                LoadState.Loading -> Text("Loading details…", style = MaterialTheme.typography.bodyLarge, color = OttlibColors.Muted)
                is LoadState.Failed -> Text(current.message, style = MaterialTheme.typography.bodyLarge, color = OttlibColors.Muted)
                is LoadState.Loaded -> About(current.value, onOpenActor = { viewModel.openedActor = it; onOpenActor(it) }, returnTo = returnTo, restore = restore)
            }
        }
    }
    LaunchedEffect(Unit) {
        viewModel.openedActor = null
        withFrameNanos { }
        if (returnTo == null || !runCatching { restore.requestFocus() }.getOrDefault(false)) primary.tryRequestFocus()
    }
}

@Composable
private fun About(details: SuggestedTitleDetails, onOpenActor: (String) -> Unit, returnTo: String?, restore: FocusRequester) {
    Column(Modifier.fillMaxWidth(.75f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(details.overview ?: "No description available.", style = MaterialTheme.typography.bodyLarge, color = OttlibColors.Foreground)
        if (details.genres.isNotEmpty()) Text(details.genres.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
        if (details.directors.isNotEmpty()) Text(details.directors.joinToString(prefix = "Directed by "), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
    }
    if (details.cast.isNotEmpty()) {
        // Focus alone scrolls to a photo; the names under the row have to come along.
        val whole = remember { BringIntoViewRequester() }
        val scope = rememberCoroutineScope()
        Column(Modifier.bringIntoViewRequester(whole).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Cast", style = MaterialTheme.typography.titleMedium, color = OttlibColors.Foreground)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                details.cast.take(CAST_SHOWN).forEach { member ->
                    CastCard(
                        member,
                        onClick = if (member.name in details.actorsInLibrary) ({ onOpenActor(member.name) }) else null,
                        onFocused = { scope.launch { whole.bringIntoView() } },
                        modifier = if (member.name == returnTo) Modifier.focusRequester(restore) else Modifier,
                    )
                }
            }
        }
    }
}

/** Up and Down move the focus as usual, and scroll where there is nothing to focus: a long description, or a cast that opens nothing. */
@Composable
private fun Modifier.scrollPastText(scroll: ScrollState): Modifier {
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    return onKeyEvent { event ->
        val down = when (event.key) {
            Key.DirectionDown -> true
            Key.DirectionUp -> false
            else -> return@onKeyEvent false
        }
        if (event.type == KeyEventType.KeyDown && !focus.moveFocus(if (down) FocusDirection.Down else FocusDirection.Up)) {
            scope.launch { scroll.animateScrollBy(if (down) SCROLL_STEP else -SCROLL_STEP) }
        }
        true
    }
}
