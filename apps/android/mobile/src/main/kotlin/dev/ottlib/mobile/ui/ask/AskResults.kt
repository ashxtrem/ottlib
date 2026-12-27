package dev.ottlib.mobile.ui.ask

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.catalog.poster
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.suggestions.toSuggestedTitle
import dev.ottlib.mobile.ui.components.PosterCard
import dev.ottlib.mobile.ui.components.WindowWidth
import dev.ottlib.mobile.ui.components.windowWidth
import dev.ottlib.mobile.ui.suggestions.SuggestionCard

@Composable
internal fun AskResults(
    vm: AskViewModel, grid: LazyGridState, open: (AskPick) -> Unit, refine: (AskPick) -> Unit,
    modifier: Modifier, composer: (@Composable () -> Unit)? = null,
) {
    val answer = vm.visible
    val find = rememberQuickFind()
    val compact = windowWidth() == WindowWidth.Compact
    val groups = listOf(answer.library, answer.discover).filter { it.isNotEmpty() }
    val notices = answer.notices
    val intro = (if (composer == null) 0 else 1) + notices.size
    val target = vm.restoreFocus()
    // The other row may have grown while details were open. Restore by identity once, never on append.
    LaunchedEffect(vm) {
        if (target != null) {
            withFrameNanos { }
            val index = groups.flatMap { listOf("") + it.map { pick -> pick.pickId } }.indexOf(target.pickId)
            if (index >= 0 && grid.layoutInfo.visibleItemsInfo.none { it.key == target.pickId }) {
                grid.scrollToItem(intro + index)
            }
        }
    }
    LazyVerticalGrid(
        columns = if (compact) GridCells.Fixed(2) else GridCells.Adaptive(140.dp),
        state = grid, modifier = modifier, contentPadding = PaddingValues(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (composer != null) item("composer", { GridItemSpan(maxLineSpan) }) { composer() }
        notices.forEach { notice ->
            item("notice-${notice.code}", { GridItemSpan(maxLineSpan) }) {
                Text(notice.message(), color = MaterialTheme.colorScheme.primary)
            }
        }
        groups.forEach { picks ->
            val section = picks.first().section
            item(section, { GridItemSpan(maxLineSpan) }) {
                Text(stringResource(section), style = MaterialTheme.typography.titleMedium)
            }
            items(picks, key = { it.pickId }) { pick ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val api = appContainer().api
                    when (pick) {
                        is AskPick.Library -> PosterCard(pick.item.poster(api), { open(pick) }, Modifier.fillMaxWidth())
                        is AskPick.Discover -> {
                            val item = pick.suggestion.toSuggestedTitle(api::resolve)
                            SuggestionCard(item, { open(pick) }, find?.let { { it(item) } }, Modifier.fillMaxWidth())
                            Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.secondaryContainer) {
                                Text(stringResource(S.ask_external), Modifier.padding(6.dp), style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                    Text(pick.reason, style = MaterialTheme.typography.bodyMedium)
                    if (!vm.draft.privateSearch) PickActions(vm, pick, refine)
                }
            }
        }
        if (answer.stage == "discovery" && answer.discover.isEmpty()) {
            item("exploring", { GridItemSpan(maxLineSpan) }) { Text(stringResource(S.ask_discovery)) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickActions(vm: AskViewModel, pick: AskPick, refine: (AskPick) -> Unit) {
    val voted = vm.votes[pick.pickId]
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((vote, label) in listOf("like" to S.ask_like, "dislike" to S.ask_dislike)) {
            FilterChip(voted == vote, { vm.vote(pick, vote) }, { Text(stringResource(label)) },
                enabled = vm.pendingVote == null)
        }
    }
    TextButton({ refine(pick) }, contentPadding = PaddingValues(0.dp)) { Text(stringResource(S.ask_more_like)) }
}
