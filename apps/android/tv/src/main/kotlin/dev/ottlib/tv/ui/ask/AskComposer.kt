package dev.ottlib.tv.ui.ask

import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import dev.ottlib.core.model.ASK_TEXT_LIMIT
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.TvTextField
import dev.ottlib.tv.ui.components.tryRequestFocus
import kotlinx.coroutines.launch

@Composable
private fun DraftEditor(vm: AskViewModel, speak: (() -> Unit)?, voice: FocusRequester,
                        editor: FocusRequester, action: FocusRequester, review: () -> Unit) {
    val draft = vm.draft
    val status = vm.status
    val answer = vm.visible
    val keyboard = LocalSoftwareKeyboardController.current
    if (vm.question.isNotEmpty() && draft.text.isEmpty()) Preview(vm.question)
    AskRow {
        if (speak != null) OutlinedButton(onClick = speak,
            enabled = draft.speechAttempt == null && draft.transcript == null,
            modifier = Modifier.focusRequester(voice)) {
            Text(stringResource(if (draft.text.isBlank()) S.ask_speak else S.ask_again))
        }
        OutlinedButton(onClick = review) { Text(stringResource(S.ask_edit)) }
        if (draft.speechAttempt != null) {
            Text(stringResource(S.ask_listening))
            OutlinedButton(onClick = { vm.change(draft.copy(speechAttempt = null)); review() }) {
                Text(stringResource(S.ask_cancel))
            }
        } else Text(stringResource(if (speak != null) S.ask_voice_info else S.ask_no_voice),
            Modifier.widthIn(max = 490.dp), style = MaterialTheme.typography.bodySmall, color = OttlibColors.Muted)
    }
    draft.transcript?.let {
        Preview(it)
        AskRow {
            OutlinedButton(onClick = { vm.change(draft.applyTranscript(false)); review() }) { Text(stringResource(S.ask_replace)) }
            OutlinedButton(onClick = { vm.change(draft.applyTranscript(true)); review() }) { Text(stringResource(S.ask_append)) }
            OutlinedButton(onClick = { vm.change(draft.copy(transcript = null)); review() }) { Text(stringResource(S.ask_cancel)) }
        }
    }
    // The single-line editor already shows the whole of a short request.
    if (draft.text.length > 70) Preview(draft.text)
    TvTextField(draft.text, vm::editText,
        stringResource(if (vm.question.isBlank()) S.ask_example else S.ask_followup),
        modifier = Modifier.fillMaxWidth().focusRequester(editor), onSubmit = {
            keyboard?.hide()
            if (vm.canSend) action.tryRequestFocus()
        })
    AskRow {
        if ("library" in status?.scopes.orEmpty()) Choice(S.ask_library, draft.library) {
            vm.change(draft.copy(library = !draft.library))
        }
        if ("discover" in status?.scopes.orEmpty()) Choice(S.ask_discover, draft.discover) {
            vm.change(draft.copy(discover = !draft.discover))
        }
        Choice(S.ask_unwatched, draft.unwatched) { vm.change(draft.copy(unwatched = !draft.unwatched)) }
        Choice(S.ask_private, draft.privateSearch, !answer.running) { vm.change(draft.copy(privateSearch = !draft.privateSearch)) }
        Text(stringResource(S.ask_count, draft.text.length, ASK_TEXT_LIMIT),
            color = if (draft.text.length > ASK_TEXT_LIMIT) OttlibColors.Error else OttlibColors.Muted)
    }
    if (draft.privateSearch) Text(stringResource(S.ask_private_info), style = MaterialTheme.typography.bodyMedium)
    draft.reference?.let {
        OutlinedButton(onClick = { vm.selectReference(null); review() }) { Text(stringResource(S.ask_reference, it.label)) }
    }
    if (vm.ambiguous.isNotEmpty()) {
        Text(stringResource(S.ask_which))
        AskRow {
            vm.ambiguous.forEach { pick ->
                OutlinedButton(onClick = { vm.selectReference(pick); action.tryRequestFocus() }) {
                    Text(stringResource(pick.section) + " · " + pick.label)
                }
            }
        }
    }
}

@Composable
internal fun AskComposer(vm: AskViewModel, speak: (() -> Unit)?, voice: FocusRequester,
                         editor: FocusRequester, action: FocusRequester, review: () -> Unit,
                         compact: Boolean, onSubmitted: () -> Unit) {
    val draft = vm.draft
    val answer = vm.visible
    val status = vm.status
    val keyboard = LocalSoftwareKeyboardController.current
    if (!compact) DraftEditor(vm, speak, voice, editor, action, review)
    AskRow {
        // Keep one target mounted as Send → Stop → Refine so the remote never loses its focus.
        val refine = !answer.running && answer.outcome != null && draft.text.isEmpty()
        Button(
            onClick = {
                when {
                    answer.running -> vm.stop()
                    refine -> { vm.editQuestion(); review() }
                    else -> {
                        keyboard?.hide()
                        vm.send()
                        if (vm.visible.running) onSubmitted()
                    }
                }
            },
            enabled = vm.canSend || answer.running || refine,
            modifier = Modifier.focusRequester(action),
        ) { Text(stringResource(if (answer.running) S.ask_stop else if (refine) S.ask_refine else S.ask_send)) }
        if (answer.retryable) OutlinedButton(onClick = { vm.retry(); action.tryRequestFocus() }) {
            Text(stringResource(S.ask_retry))
        }
        if (compact) {
            OutlinedButton(onClick = review) { Text(stringResource(S.ask_another)) }
            if (draft.privateSearch) Text(stringResource(S.ask_private), color = OttlibColors.Accent)
            Text(vm.question, Modifier.widthIn(max = 430.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (status == null && vm.issue == null) AskSpinner()
        if (status != null && status.state != "ready" && answer.notices.none { it.code == "LOCAL_ONLY" }) {
            Text(stringResource(S.ask_local) + " · " + stringResource(askProviderState(status.state)))
        }
    }
}

@Composable
internal fun Choice(label: Int, selected: Boolean, enabled: Boolean = true, onClick: () -> Unit) {
    val name = stringResource(label)
    OutlinedButton(onClick = onClick, enabled = enabled) {
        Text(if (selected) stringResource(S.ask_checked_label, name) else name)
    }
}

@Composable
internal fun Preview(text: String, modifier: Modifier = Modifier) {
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    var focused by remember { mutableStateOf(false) }
    Text(text, modifier.fillMaxWidth().heightIn(max = 92.dp)
        .then(if (focused) Modifier.border(2.dp, OttlibColors.Accent) else Modifier)
        .onFocusChanged { focused = it.isFocused }
        .onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            val step = when (event.key) {
                Key.DirectionUp -> if (scroll.canScrollBackward) -1 else 0
                Key.DirectionDown -> if (scroll.canScrollForward) 1 else 0
                else -> 0
            }
            if (step == 0) return@onPreviewKeyEvent false
            scope.launch { scroll.scrollTo((scroll.value + step * scroll.viewportSize / 2).coerceIn(0, scroll.maxValue)) }
            true
        }
        .focusable(scroll.maxValue > 0).verticalScroll(scroll).padding(5.dp),
        style = MaterialTheme.typography.bodyLarge)
}
