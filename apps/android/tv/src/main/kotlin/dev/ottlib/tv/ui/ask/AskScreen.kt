package dev.ottlib.tv.ui.ask

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.spinning
import dev.ottlib.tv.ui.components.tryRequestFocus
import kotlinx.coroutines.launch

@Composable
internal fun AskScreen(
    vm: AskViewModel, onOpen: (AskPick) -> Unit, onSettings: () -> Unit, onBack: () -> Unit,
    recognizer: AskVoice = rememberAskVoice(),
) {
    val context = LocalContext.current
    AskLifecycle(vm) { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
    val editor = remember { FocusRequester() }
    val action = remember { FocusRequester() }
    val voice = remember { FocusRequester() }
    val settings = remember { FocusRequester() }
    val history = remember { FocusRequester() }
    val cardFocus = remember(vm) { mutableMapOf<String, FocusRequester>() }
    // Save only layout and focus state. All text and pick IDs remain in the ViewModel.
    var returning by rememberSaveable { mutableStateOf("") }
    var expanded by rememberSaveable { mutableStateOf(false) }
    val compact = !expanded && vm.question.isNotBlank() && vm.draft.text.isEmpty() &&
        vm.draft.speechAttempt == null && vm.draft.transcript == null
    val scope = rememberCoroutineScope()
    val review: () -> Unit = {
        expanded = true
        scope.launch {
            withFrameNanos { }
            editor.tryRequestFocus()
        }
    }
    val speak = recognizer.bind(vm, review)
    val entries = vm.history
    val answer = vm.visible
    val scroll = rememberScrollState()
    BackHandler(entries != null) { vm.closeHistory() }
    BackHandler(vm.draft.speechAttempt != null || vm.draft.transcript != null) {
        vm.change(vm.draft.copy(speechAttempt = null, transcript = null))
        review()
    }
    LaunchedEffect(vm, entries != null) {
        if (entries != null) return@LaunchedEffect
        withFrameNanos { }
        val initial = when (returning) {
            "card" -> vm.restoreFocus()?.let { cardFocus[it.pickId] } ?: if (compact) action else editor
            "settings" -> settings
            "history" -> history
            else -> when {
                compact -> action
                speak != null && vm.draft.text.isBlank() -> voice
                else -> editor
            }
        }
        initial.tryRequestFocus()
        returning = ""
    }

    Column(Modifier.fillMaxSize().padding(horizontal = ScreenPadding, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (entries != null) {
            AskHistory(vm, entries, onRestore = { returning = ""; expanded = false })
            return@Column
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(stringResource(S.ask_heading, vm.name), style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!vm.draft.privateSearch) OutlinedButton(
                onClick = { returning = "history"; vm.showHistory() }, enabled = !answer.running,
                modifier = Modifier.focusRequester(history),
            ) { Text(stringResource(S.ask_history)) }
            OutlinedButton(onClick = { returning = "settings"; onSettings() }, modifier = Modifier.focusRequester(settings)) {
                Text(stringResource(S.ask_settings_short))
            }
            OutlinedButton(onClick = { vm.newConversation(); review() }, enabled = !answer.running) {
                Text(stringResource(S.ask_new))
            }
            OutlinedButton(onClick = onBack) { Text(stringResource(S.ask_back)) }
        }

        if (answer.running || answer.outcome != null) {
            Row(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (answer.running) AskSpinner()
                Text(answer.summary(), style = MaterialTheme.typography.titleMedium, color = OttlibColors.Accent)
                answer.code?.takeUnless { it == "NO_MATCHES" }?.let {
                    Text(stringResource(askMessage(it)), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                }
            }
        }
        vm.issue?.let { issue ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(askMessage(issue)), Modifier.weight(1f), color = OttlibColors.Error)
                if (vm.status == null) OutlinedButton(onClick = vm::refresh) { Text(stringResource(S.ask_retry)) }
                else OutlinedButton(onClick = { vm.dismissIssue(); review() }) { Text(stringResource(S.ask_dismiss)) }
            }
        }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            AskComposer(vm, speak, voice, editor, action, review, compact, onSubmitted = { expanded = false })
            answer.notices.forEach { Text(it.message(), color = OttlibColors.Accent) }
            AskResults(vm, cardFocus, open = { pick ->
                returning = "card"
                vm.focus(pick)
                onOpen(pick)
            }, refine = { pick ->
                vm.moreLike(pick, context.getString(S.ask_reference_text))
                review()
            }, restoreEditor = review)
        }
    }
}

@Composable
internal fun AskSpinner() {
    Icon(Icons.Filled.Refresh, null, modifier = Modifier.size(22.dp).spinning(true), tint = OttlibColors.Accent)
}

@Composable
internal fun AskRow(content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        content = content)
}
