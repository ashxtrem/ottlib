package dev.ottlib.tv.ui.ask

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.*
import dev.ottlib.core.model.AskHistoryEntry
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.ConfirmDialog
import dev.ottlib.tv.ui.components.tryRequestFocus

@Composable
internal fun AskHistory(vm: AskViewModel, entries: List<AskHistoryEntry>, onRestore: () -> Unit) {
    var action by remember { mutableStateOf<AskErase?>(null) }
    var target by remember { mutableStateOf<String?>(null) }
    val back = remember { FocusRequester() }
    LaunchedEffect(Unit) { back.tryRequestFocus() }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        OutlinedButton(onClick = vm::closeHistory, modifier = Modifier.focusRequester(back)) { Text(stringResource(S.ask_back)) }
        Text(stringResource(S.ask_history), Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall)
        if (vm.historyBusy) AskSpinner()
        if (entries.isNotEmpty()) OutlinedButton(
            onClick = { target = null; action = AskErase.History }, enabled = !vm.historyBusy,
        ) { Text(stringResource(S.ask_clear_history)) }
    }
    vm.issue?.let {
        Text(stringResource(askMessage(it)), color = OttlibColors.Error)
        OutlinedButton(onClick = vm::showHistory) { Text(stringResource(S.ask_retry)) }
    }
    if (entries.isEmpty() && !vm.historyBusy && vm.issue == null) Text(stringResource(S.ask_empty_history))
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(entries, key = { it.id }) { entry ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                ListItem(
                    selected = false, onClick = { if (!vm.historyBusy) { onRestore(); vm.restore(entry.id) } },
                    modifier = Modifier.weight(1f),
                    headlineContent = { Text(entry.text, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                    supportingContent = {
                        Text(askDate(entry.createdAtMs) + " · " + stringResource(S.ask_complete, entry.libraryCount, entry.discoverCount))
                    },
                )
                OutlinedButton(onClick = { target = entry.id; action = AskErase.Exchange }) { Text(stringResource(S.ask_remove)) }
            }
        }
    }
    action?.let { erase -> AskConfirmation(erase, { action = null; vm.forget(target); back.tryRequestFocus() }, { action = null }) }
}

@Composable
internal fun AskConfirmation(erase: AskErase, confirm: () -> Unit, cancel: () -> Unit) {
    ConfirmDialog(stringResource(erase.label), stringResource(erase.confirmation),
        stringResource(erase.label), confirm, cancel)
}
