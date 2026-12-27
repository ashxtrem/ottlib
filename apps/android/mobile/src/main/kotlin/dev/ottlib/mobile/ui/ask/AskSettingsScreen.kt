package dev.ottlib.mobile.ui.ask

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.mobile.ui.components.ChoiceDialog
import dev.ottlib.mobile.ui.components.gutter
import dev.ottlib.mobile.ui.components.windowWidth

@Composable
internal fun AskSettingsScreen(vm: AskSettingsViewModel, onBack: () -> Unit) {
    var reviewing by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<AskErase?>(null) }
    val close: () -> Unit = { if (reviewing) reviewing = false else onBack() }
    BackHandler(reviewing) { close() }
    Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(horizontal = windowWidth().gutter)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(close) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(S.ask_back)) }
                Text(stringResource(if (reviewing) S.ask_memory else S.ask_settings), style = MaterialTheme.typography.titleLarge)
            }
            if (vm.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (vm.saved) Text(stringResource(S.ask_saved), color = MaterialTheme.colorScheme.primary)
            if (!vm.owner && !vm.personal) Text(stringResource(S.ask_denied))
            if (vm.issue != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(askMessage(vm.issue)), Modifier.weight(1f), color = MaterialTheme.colorScheme.error)
                    TextButton(vm::load, enabled = !vm.busy) { Text(stringResource(S.ask_reload)) }
                }
            }
            key(reviewing) {
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 30.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (reviewing) {
                        MemorySettings(vm)
                    } else {
                        vm.preferences?.let { prefs ->
                            Text(stringResource(S.ask_personal, vm.name), style = MaterialTheme.typography.titleMedium)
                            Toggle(stringResource(S.ask_learn), prefs.memory, !vm.busy) { vm.updatePreferences(prefs.copy(memory = it)) }
                            Toggle(stringResource(S.ask_remember), prefs.history, !vm.busy) { vm.updatePreferences(prefs.copy(history = it)) }
                            Toggle(stringResource(S.ask_personalize), prefs.personalization, !vm.busy) {
                                vm.updatePreferences(prefs.copy(personalization = it))
                            }
                            OutlinedButton({ reviewing = true }, enabled = vm.memory != null && !vm.busy) {
                                Text(stringResource(S.ask_memory))
                            }
                            for (action in listOf(AskErase.Memory, AskErase.History, AskErase.Everything)) {
                                TextButton({ confirm = action }, enabled = !vm.busy) { Text(stringResource(action.label)) }
                            }
                        }
                        vm.admin?.let { AdminSettings(vm, it) }
                    }
                }
            }
        }
    }
    vm.edit?.let { fact ->
        AlertDialog(onDismissRequest = { vm.editFact(null) },
            title = { Text(stringResource(fact.group.label)) },
            text = {
                Column {
                    OutlinedTextField(fact.value, { vm.editFact(fact.copy(value = it)) },
                        singleLine = true, enabled = !vm.busy,
                        isError = fact.value.isNotBlank() && !fact.valid,
                        supportingText = { Text(stringResource(S.ask_count, fact.value.length, 160)) })
                    if (fact.index != null) TextButton({ confirm = AskErase.Fact }, enabled = !vm.busy) {
                        Text(stringResource(S.ask_forget))
                    }
                    vm.issue?.let { Text(stringResource(askMessage(it)), color = MaterialTheme.colorScheme.error) }
                }
            },
            confirmButton = { Button(vm::saveFact, enabled = !vm.busy && fact.valid) { Text(stringResource(S.ask_save)) } },
            dismissButton = { TextButton({ vm.editFact(null) }, enabled = !vm.busy) { Text(stringResource(S.ask_cancel)) } })
    }
    confirm?.let { action -> AskConfirmation(action, { confirm = null; vm.erase(action) }, { confirm = null }) }
}

@Composable
private fun MemorySettings(vm: AskSettingsViewModel) {
    val memory = vm.memory ?: return
    var markdown by remember { mutableStateOf(false) }
    FilterChip(markdown, { markdown = !markdown }, { Text(stringResource(S.ask_memory_file)) })
    if (markdown) {
        Text(memory.markdown.ifBlank { stringResource(S.ask_memory_empty) })
        return
    }
    for (group in AskFactGroup.entries) {
        Text(stringResource(group.label), style = MaterialTheme.typography.titleMedium)
        val values = memory.facts(group)
        values.forEachIndexed { index, text ->
            OutlinedButton({ vm.editFact(AskFactEdit(group, index, text)) }, enabled = !vm.busy) { Text(text) }
        }
        if (values.size < 24) TextButton({ vm.editFact(AskFactEdit(group, null)) }, enabled = !vm.busy) {
            Text(stringResource(S.ask_add))
        }
    }
    if (memory.hints.isNotEmpty()) {
        Text(stringResource(S.ask_hints), style = MaterialTheme.typography.titleMedium)
        memory.hints.forEach { Text(it) }
    }
}

@Composable
private fun AdminSettings(vm: AskSettingsViewModel, draft: AskSettingsDraft) {
    val settings = draft.settings
    var choice by remember { mutableStateOf<AskOption?>(null) }
    val auto = stringResource(S.ask_auto)
    HorizontalDivider()
    Text(stringResource(S.ask_server), style = MaterialTheme.typography.titleLarge)
    Text(stringResource(S.ask_no_billing), style = MaterialTheme.typography.bodyMedium)
    Toggle(stringResource(S.ask_enabled), settings.enabled, !vm.busy) {
        vm.change(draft.copy(settings = settings.copy(enabled = it)))
    }
    Text(stringResource(S.ask_provider), style = MaterialTheme.typography.titleMedium)
    draft.providers.forEach { provider ->
        val selected = provider.id == settings.provider
        OutlinedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(listOfNotNull(providerName(provider.id), provider.version).joinToString(" · "),
                    style = MaterialTheme.typography.titleMedium)
                Text(stringResource(askProviderState(provider.state)))
                val checked = draft.checks[provider.id]
                Text(if (checked != null) stringResource(S.ask_checked, askDate(checked)) else stringResource(S.ask_no_check),
                    style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilledTonalButton({ vm.change(draft.chooseProvider(provider.id)) },
                        enabled = !vm.busy && !selected && provider.state == "ready") {
                        Text(stringResource(if (selected) S.ask_selected else S.ask_select))
                    }
                    TextButton({ vm.probe(provider.id) }, enabled = !vm.busy) { Text(stringResource(S.ask_refresh)) }
                }
            }
        }
    }
    for (option in AskOption.entries) {
        val value = option.current(draft)
        OutlinedButton({ choice = option }, enabled = !vm.busy) {
            Text(stringResource(option.label) + " · " + value.ifEmpty { auto })
        }
        if ((option == AskOption.Model && draft.modelUnavailable) || (option == AskOption.Effort && draft.effortUnavailable)) {
            Text(stringResource(S.ask_unsupported), color = MaterialTheme.colorScheme.error)
        }
    }
    Toggle(stringResource(S.ask_allow_fallback), settings.fallback, !vm.busy) {
        vm.change(draft.copy(settings = settings.copy(fallback = it)))
    }
    Text(stringResource(S.ask_profiles), style = MaterialTheme.typography.titleMedium)
    draft.profiles.forEach { profile ->
        Toggle(profile.name, profile.id in settings.allowedProfileIds, !vm.busy) { vm.change(draft.toggleProfile(profile.id)) }
    }
    Button(vm::save, enabled = !vm.busy) { Text(stringResource(S.ask_save)) }
    choice?.let { option ->
        ChoiceDialog(stringResource(option.label), option.choices(draft, auto), option.current(draft),
            { vm.change(option.select(draft, it)) }, { choice = null })
    }
}

@Composable
private fun Toggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().toggleable(checked, enabled, Role.Switch, onValueChange = change).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, Modifier.weight(1f))
        Switch(checked, null, enabled = enabled)
    }
}
