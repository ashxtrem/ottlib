package dev.ottlib.mobile.ui.ask

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.ottlib.core.model.AskHistoryEntry
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*

@Composable
internal fun AskHistory(vm: AskViewModel, entries: List<AskHistoryEntry>) {
    var remove by remember { mutableStateOf<AskErase?>(null) }
    var target by remember { mutableStateOf<String?>(null) }
    if (vm.historyBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
    vm.issue?.let {
        Text(stringResource(askMessage(it)), color = MaterialTheme.colorScheme.error)
        TextButton(vm::showHistory, enabled = !vm.historyBusy) { Text(stringResource(S.ask_retry)) }
    }
    if (entries.isEmpty() && !vm.historyBusy && vm.issue == null) Text(stringResource(S.ask_empty_history))
    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(bottom = 18.dp)) {
        if (entries.isNotEmpty()) item {
            TextButton({ target = null; remove = AskErase.History }, enabled = !vm.historyBusy) {
                Text(stringResource(S.ask_clear_history))
            }
        }
        items(entries, key = { it.id }) { entry ->
            ElevatedCard(onClick = { vm.restore(entry.id) }, enabled = !vm.historyBusy, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(askDate(entry.createdAtMs), style = MaterialTheme.typography.labelMedium)
                    Text(entry.text, style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(S.ask_complete, entry.libraryCount, entry.discoverCount))
                    TextButton({ target = entry.id; remove = AskErase.Exchange }, enabled = !vm.historyBusy) {
                        Text(stringResource(S.ask_remove))
                    }
                }
            }
        }
    }
    remove?.let { AskConfirmation(it, { vm.forget(target); remove = null }, { remove = null }) }
}

@Composable
internal fun AskConfirmation(action: AskErase, confirm: () -> Unit, cancel: () -> Unit) {
    AlertDialog(onDismissRequest = cancel, title = { Text(stringResource(action.label)) },
        text = { Text(stringResource(action.confirmation)) },
        confirmButton = { TextButton(confirm) { Text(stringResource(action.label)) } },
        dismissButton = { TextButton(cancel) { Text(stringResource(S.ask_cancel)) } })
}
