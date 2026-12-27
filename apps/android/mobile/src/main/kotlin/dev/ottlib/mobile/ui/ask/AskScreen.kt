package dev.ottlib.mobile.ui.ask

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.mobile.ui.components.WindowWidth
import dev.ottlib.mobile.ui.components.gutter
import dev.ottlib.mobile.ui.components.windowWidth
import dev.ottlib.mobile.ui.player.rememberTabletopSplit
import kotlinx.coroutines.launch

@Composable
internal fun AskScreen(
    vm: AskViewModel, onOpen: (AskPick) -> Unit, onSettings: () -> Unit, onBack: () -> Unit,
    recognizer: AskVoice = rememberAskVoice(),
) {
    val context = LocalContext.current
    AskLifecycle(vm) { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
    val width = windowWidth()
    val grid = rememberLazyGridState()
    val draftScroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val edit = remember { FocusRequester() }
    var area by remember { mutableStateOf(Rect.Zero) }
    val split = rememberTabletopSplit(area.top, area.height.toInt())
    val compact = split == null && width == WindowWidth.Compact
    var collapsed by rememberSaveable { mutableStateOf(false) }
    val review: () -> Unit = {
        collapsed = false
        scope.launch {
            if (compact) grid.scrollToItem(0) else draftScroll.scrollTo(0)
            withFrameNanos { }
            // Scrolling and a fold transition can dispose the compact editor between frames.
            if (!vm.invalid && vm.history == null) runCatching { edit.requestFocus() }
        }
    }
    val speak = recognizer.bind(vm, review)
    val history = vm.history
    BackHandler(enabled = history != null) { vm.closeHistory() }
    BackHandler(enabled = vm.draft.speechAttempt != null || vm.draft.transcript != null) {
        vm.change(vm.draft.copy(speechAttempt = null, transcript = null))
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(horizontal = width.gutter)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = if (history == null) onBack else vm::closeHistory) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(S.ask_back))
            }
            Text(if (history == null) stringResource(S.ask_heading, vm.name) else stringResource(S.ask_history),
                style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (history != null) {
            AskHistory(vm, history)
            return@Column
        }
        val answer = vm.visible
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
            if (!vm.draft.privateSearch) TextButton(vm::showHistory, enabled = !answer.running) {
                Text(stringResource(S.ask_history))
            }
            TextButton(onSettings) { Text(stringResource(S.ask_settings_short)) }
            TextButton(vm::newConversation, enabled = !answer.running) { Text(stringResource(S.ask_new)) }
        }
        AskProgress(vm, answer, review)
        val compose: @Composable () -> Unit = {
            if (compact && collapsed && vm.question.isNotEmpty()) {
                Column {
                    Text(vm.question, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    TextButton(review) { Text(stringResource(S.ask_another)) }
                }
            } else AskComposer(vm, edit, speak, review) { collapsed = true }
        }
        val open: (AskPick) -> Unit = { pick -> vm.focus(pick); onOpen(pick) }
        val refine: (AskPick) -> Unit = { pick ->
            vm.moreLike(pick, context.getString(S.ask_reference_text))
            review()
        }
        Box(Modifier.weight(1f).fillMaxWidth().onGloballyPositioned { area = it.boundsInWindow() }) {
            when {
                split != null -> Column {
                    AskResults(vm, grid, open, refine, Modifier.fillMaxWidth().height(split.top))
                    Spacer(Modifier.height(split.hinge))
                    Column(Modifier.weight(1f).verticalScroll(draftScroll)) { compose() }
                }
                compact -> AskResults(vm, grid, open, refine, Modifier.fillMaxSize(), compose)
                else -> Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                    Column(Modifier.weight(0.42f).verticalScroll(draftScroll)) { compose() }
                    AskResults(vm, grid, open, refine, Modifier.weight(0.58f).fillMaxHeight())
                }
            }
        }
    }
}

@Composable
private fun AskProgress(vm: AskViewModel, answer: AskAnswer, review: () -> Unit) {
    if (answer.running || answer.outcome != null) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (answer.running) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            Text(answer.summary(), Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium)
            if (answer.running) {
                OutlinedButton(vm::stop) { Text(stringResource(S.ask_stop)) }
            } else {
                if (answer.retryable) TextButton(vm::retry) { Text(stringResource(S.ask_retry)) }
                TextButton({ vm.editQuestion(); review() }) { Text(stringResource(S.ask_refine)) }
            }
        }
        answer.code?.takeUnless { it == "NO_MATCHES" }?.let { Text(stringResource(askMessage(it))) }
    }
    if (vm.status == null && vm.issue == null) LinearProgressIndicator(Modifier.fillMaxWidth())
    vm.issue?.let { code ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(askMessage(code)), Modifier.weight(1f), color = MaterialTheme.colorScheme.error)
            if (vm.status == null) TextButton(vm::refresh) { Text(stringResource(S.ask_retry)) }
            else TextButton(vm::dismissIssue) { Text(stringResource(S.ask_dismiss)) }
        }
    }
}
