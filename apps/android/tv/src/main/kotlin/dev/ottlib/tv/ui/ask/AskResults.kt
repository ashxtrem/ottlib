package dev.ottlib.tv.ui.ask

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.catalog.poster
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.suggestions.toSuggestedTitle
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.catalog.forViewer
import dev.ottlib.tv.ui.components.PosterCard
import dev.ottlib.tv.ui.components.tryRequestFocus
import dev.ottlib.tv.ui.suggestions.SuggestionCard

@Composable
internal fun AskResults(
    vm: AskViewModel, focus: MutableMap<String, FocusRequester>, open: (AskPick) -> Unit,
    refine: (AskPick) -> Unit, restoreEditor: () -> Unit,
) {
    val answer = vm.visible
    val find = rememberQuickFind()
    val ids = answer.picks.map { it.pickId }.toSet()
    var focused by remember { mutableStateOf<String?>(null) }
    // Streaming may append to either section. Only losing the focused title needs intervention.
    LaunchedEffect(ids) {
        focus.keys.retainAll(ids)
        if (focused != null && focused !in ids) {
            val next = vm.restoreFocus()
            if (next == null) restoreEditor() else focus[next.pickId]?.tryRequestFocus()
            focused = next?.pickId
        }
    }
    val groups = listOf(answer.library, answer.discover).filter { it.isNotEmpty() }
    for (picks in groups) key(picks.first().section) {
        PickRow(vm, picks, focus, open, refine, find) { focused = it }
    }
    if (answer.stage == "discovery" && answer.discover.isEmpty()) Text(stringResource(S.ask_discovery))
}

@Composable
private fun PickRow(
    vm: AskViewModel, picks: List<AskPick>, focus: MutableMap<String, FocusRequester>,
    open: (AskPick) -> Unit, refine: (AskPick) -> Unit, find: ((SuggestedTitle) -> Unit)?,
    focused: (String?) -> Unit,
) {
    var selected by remember { mutableStateOf(vm.restoreFocus()?.pickId) }
    val current = picks.firstOrNull { it.pickId == selected } ?: picks.first()
    val whole = remember { BringIntoViewRequester() }
    var active by remember { mutableStateOf(false) }
    val api = appContainer().api
    LaunchedEffect(active) { if (active) whole.bringIntoView() }
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(whole)
        .onFocusChanged { state ->
            if (active && !state.hasFocus) focused(null)
            active = state.hasFocus
        }.focusGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Text(stringResource(current.section), style = MaterialTheme.typography.titleLarge)
            if (current is AskPick.Discover) Text(stringResource(S.ask_external), color = OttlibColors.Accent)
        }
        AskRow {
            for (pick in picks) key(pick.pickId) {
                val modifier = Modifier.focusRequester(focus.getOrPut(pick.pickId) { FocusRequester() })
                val onFocused: () -> Unit = {
                    vm.focus(pick)
                    selected = pick.pickId
                    focused(pick.pickId)
                }
                when (pick) {
                    is AskPick.Library -> {
                        val item = pick.item.forViewer(vm.session.protectedMedia)
                        PosterCard(item.poster(api), { open(pick) }, modifier, allowCardActions = false, onFocused = onFocused)
                    }
                    is AskPick.Discover -> {
                        val item = pick.suggestion.toSuggestedTitle(api::resolve)
                        SuggestionCard(item, { open(pick) }, find?.let { { it(item) } }, modifier, onFocused)
                    }
                }
            }
        }
        Text(current.reason, style = MaterialTheme.typography.bodyLarge)
        AskRow {
            OutlinedButton(onClick = { open(current) }) { Text(stringResource(S.ask_details)) }
            if (!vm.draft.privateSearch) {
                OutlinedButton(onClick = { refine(current) }) { Text(stringResource(S.ask_more_like)) }
                for ((vote, label) in listOf("like" to S.ask_like, "dislike" to S.ask_dislike)) {
                    Choice(label, vm.votes[current.pickId] == vote) { vm.vote(current, vote) }
                }
            }
        }
    }
}
