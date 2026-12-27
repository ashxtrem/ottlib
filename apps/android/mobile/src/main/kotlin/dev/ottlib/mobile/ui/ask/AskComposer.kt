package dev.ottlib.mobile.ui.ask

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.ottlib.core.model.ASK_TEXT_LIMIT
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AskComposer(vm: AskViewModel, edit: FocusRequester, speak: (() -> Unit)?, review: () -> Unit, sent: () -> Unit) {
    val draft = vm.draft
    val focus = LocalFocusManager.current
    val status = vm.status
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (vm.question.isNotEmpty()) Text(vm.question, style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            value = draft.text, onValueChange = vm::editText,
            label = { Text(stringResource(if (vm.question.isEmpty()) S.ask_prompt else S.ask_followup)) },
            placeholder = { Text(stringResource(S.ask_example)) },
            supportingText = { Text(stringResource(S.ask_count, draft.text.length, ASK_TEXT_LIMIT)) },
            isError = draft.text.length > ASK_TEXT_LIMIT,
            minLines = 2, maxLines = 6, modifier = Modifier.fillMaxWidth().focusRequester(edit),
        )
        if (draft.speechAttempt != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(S.ask_listening))
                TextButton({ vm.change(draft.copy(speechAttempt = null)) }) { Text(stringResource(S.ask_cancel)) }
            }
        }
        draft.transcript?.let {
            Text(it)
            FlowRow {
                TextButton({ vm.change(draft.applyTranscript(false)); review() }) { Text(stringResource(S.ask_replace)) }
                TextButton({ vm.change(draft.applyTranscript(true)); review() }) { Text(stringResource(S.ask_append)) }
                TextButton({ vm.change(draft.copy(transcript = null)) }) { Text(stringResource(S.ask_cancel)) }
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if ("library" in status?.scopes.orEmpty()) FilterChip(draft.library,
                { vm.change(draft.copy(library = !draft.library)) }, { Text(stringResource(S.ask_library)) })
            if ("discover" in status?.scopes.orEmpty()) FilterChip(draft.discover,
                { vm.change(draft.copy(discover = !draft.discover)) }, { Text(stringResource(S.ask_discover)) })
            FilterChip(draft.unwatched, { vm.change(draft.copy(unwatched = !draft.unwatched)) },
                { Text(stringResource(S.ask_unwatched)) })
            FilterChip(draft.privateSearch, { vm.change(draft.copy(privateSearch = !draft.privateSearch)) },
                { Text(stringResource(S.ask_private)) }, enabled = !vm.visible.running)
        }
        if (draft.privateSearch) Text(stringResource(S.ask_private_info), style = MaterialTheme.typography.bodySmall)
        draft.reference?.let { pick ->
            InputChip(true, { vm.selectReference(null) }, { Text(stringResource(S.ask_reference, pick.label)) })
        }
        if (vm.ambiguous.isNotEmpty()) {
            Text(stringResource(S.ask_which))
            vm.ambiguous.forEach { pick ->
                OutlinedButton({ vm.selectReference(pick) }) { Text(stringResource(pick.section) + " · " + pick.label) }
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (speak != null) OutlinedButton(speak, enabled = draft.speechAttempt == null && draft.transcript == null) {
                Text(stringResource(if (draft.text.isBlank()) S.ask_speak else S.ask_again))
            }
            Button({
                focus.clearFocus()
                vm.send()
                if (vm.visible.running) sent()
            }, enabled = vm.canSend) { Text(stringResource(S.ask_send)) }
        }
        Text(stringResource(if (speak == null) S.ask_no_voice else S.ask_voice_info), style = MaterialTheme.typography.bodySmall)
        if (status != null && status.state != "ready" && vm.visible.notices.none { it.code == "LOCAL_ONLY" }) {
            Text(stringResource(S.ask_local) + " · " + stringResource(askProviderState(status.state)),
                style = MaterialTheme.typography.bodySmall)
        }
    }
}
