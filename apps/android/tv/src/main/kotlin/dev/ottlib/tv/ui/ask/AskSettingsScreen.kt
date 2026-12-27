package dev.ottlib.tv.ui.ask

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.*
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.ChoiceDialog
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.TvTextField
import dev.ottlib.tv.ui.components.tryRequestFocus

@Composable
internal fun AskSettingsScreen(vm: AskSettingsViewModel, onBack: () -> Unit) {
    var reviewing by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<AskErase?>(null) }
    val back = remember { FocusRequester() }
    val memory = remember { FocusRequester() }
    val close: () -> Unit = { if (reviewing) reviewing = false else onBack() }
    val list = rememberScrollState()
    var returnToMemory by remember { mutableStateOf(false) }
    BackHandler(reviewing) { close() }
    LaunchedEffect(reviewing) {
        withFrameNanos { }
        if (!reviewing && returnToMemory) memory.tryRequestFocus() else back.tryRequestFocus()
    }
    Column(Modifier.fillMaxSize().padding(horizontal = ScreenPadding, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically) {
            OutlinedButton(onClick = close, modifier = Modifier.focusRequester(back)) { Text(stringResource(S.ask_back)) }
            Text(stringResource(if (reviewing) S.ask_memory else S.ask_settings),
                style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
            if (vm.busy) AskSpinner()
            if (vm.saved) Text(stringResource(S.ask_saved), color = OttlibColors.Accent)
            if (!reviewing && vm.admin != null) Button(onClick = vm::save) { Text(stringResource(S.ask_save)) }
        }
        if (!vm.owner && !vm.personal) Text(stringResource(S.ask_denied))
        if (vm.issue != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(askMessage(vm.issue)), Modifier.weight(1f), color = OttlibColors.Error)
            OutlinedButton(onClick = { back.tryRequestFocus(); vm.load() }) { Text(stringResource(S.ask_reload)) }
        }
        if (reviewing) {
            MemorySettings(vm)
        } else Column(Modifier.fillMaxWidth().verticalScroll(list).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            vm.preferences?.let { prefs ->
                Text(stringResource(S.ask_personal, vm.name), style = MaterialTheme.typography.titleLarge)
                Toggle(stringResource(S.ask_learn), prefs.memory) { vm.updatePreferences(prefs.copy(memory = it)) }
                Toggle(stringResource(S.ask_remember), prefs.history) { vm.updatePreferences(prefs.copy(history = it)) }
                Toggle(stringResource(S.ask_personalize), prefs.personalization) {
                    vm.updatePreferences(prefs.copy(personalization = it))
                }
                ListItem(selected = false, onClick = {
                    if (vm.memory != null && !vm.busy) { returnToMemory = true; reviewing = true }
                }, modifier = Modifier.focusRequester(memory), headlineContent = { Text(stringResource(S.ask_memory)) })
                AskRow {
                    for (erase in listOf(AskErase.Memory, AskErase.History, AskErase.Everything)) {
                        OutlinedButton(onClick = { if (!vm.busy) confirm = erase }) { Text(stringResource(erase.label)) }
                    }
                }
            }
            vm.admin?.let { AdminSettings(vm, it) }
        }
    }
    vm.edit?.let { FactDialog(vm, it) { confirm = AskErase.Fact } }
    confirm?.let { action -> AskConfirmation(action, { confirm = null; vm.erase(action) }, { confirm = null }) }
}

@Composable
private fun MemorySettings(vm: AskSettingsViewModel) {
    val memory = vm.memory ?: return
    var markdown by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Choice(S.ask_memory_file, markdown) { markdown = !markdown }
        if (markdown) Preview(memory.markdown.ifBlank { stringResource(S.ask_memory_empty) })
        for (group in AskFactGroup.entries) {
            Text(stringResource(group.label), style = MaterialTheme.typography.titleLarge)
            val values = memory.facts(group)
            values.forEachIndexed { index, text ->
                ListItem(selected = false, onClick = { vm.editFact(AskFactEdit(group, index, text)) },
                    headlineContent = { Text(text) }, trailingContent = { Text(stringResource(S.ask_edit)) })
            }
            if (values.size < 24) OutlinedButton(onClick = { vm.editFact(AskFactEdit(group, null)) }) {
                Text(stringResource(S.ask_add))
            }
        }
        if (memory.hints.isNotEmpty()) {
            Text(stringResource(S.ask_hints), style = MaterialTheme.typography.titleLarge)
            Preview(memory.hints.joinToString("\n"))
        }
    }
}

@Composable
private fun FactDialog(vm: AskSettingsViewModel, fact: AskFactEdit, forget: () -> Unit) {
    val focus = remember { FocusRequester() }
    Dialog(onDismissRequest = { vm.editFact(null) }) {
        Surface(shape = RoundedCornerShape(16.dp), colors = SurfaceDefaults.colors(containerColor = OttlibColors.Surface)) {
            Column(Modifier.width(610.dp).padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(fact.group.label), style = MaterialTheme.typography.titleLarge)
                TvTextField(fact.value, { vm.editFact(fact.copy(value = it)) }, stringResource(S.ask_add),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus))
                Text(stringResource(S.ask_count, fact.value.length, 160),
                    color = if (fact.value.isNotBlank() && !fact.valid) OttlibColors.Error else OttlibColors.Muted)
                vm.issue?.let { Text(stringResource(askMessage(it)), color = OttlibColors.Error) }
                AskRow {
                    Button(onClick = vm::saveFact, enabled = fact.valid) { Text(stringResource(S.ask_save)) }
                    OutlinedButton(onClick = { vm.editFact(null) }) { Text(stringResource(S.ask_cancel)) }
                    if (fact.index != null) OutlinedButton(onClick = forget) { Text(stringResource(S.ask_forget)) }
                }
            }
        }
        LaunchedEffect(Unit) { focus.tryRequestFocus() }
    }
}

@Composable
private fun AdminSettings(vm: AskSettingsViewModel, draft: AskSettingsDraft) {
    val settings = draft.settings
    var choice by remember { mutableStateOf<AskOption?>(null) }
    val auto = stringResource(S.ask_auto)
    Text(stringResource(S.ask_server), style = MaterialTheme.typography.titleLarge)
    Text(stringResource(S.ask_no_billing), color = OttlibColors.Muted)
    Toggle(stringResource(S.ask_enabled), settings.enabled) {
        vm.change(draft.copy(settings = settings.copy(enabled = it)))
    }
    Text(stringResource(S.ask_provider), style = MaterialTheme.typography.titleMedium)
    draft.providers.forEach { provider ->
        val selected = provider.id == settings.provider
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(Modifier.weight(1f)) {
                Text(listOfNotNull(providerName(provider.id), provider.version).joinToString(" · "),
                    style = MaterialTheme.typography.titleMedium)
                Text(stringResource(askProviderState(provider.state)))
                val checked = draft.checks[provider.id]
                Text(if (checked != null) stringResource(S.ask_checked, askDate(checked)) else stringResource(S.ask_no_check),
                    style = MaterialTheme.typography.bodySmall, color = OttlibColors.Muted)
            }
            OutlinedButton(onClick = { vm.probe(provider.id) }) { Text(stringResource(S.ask_refresh)) }
            OutlinedButton(onClick = { vm.change(draft.chooseProvider(provider.id)) }, enabled = provider.state == "ready") {
                Text(stringResource(if (selected) S.ask_selected else S.ask_select))
            }
        }
    }
    for (option in AskOption.entries) {
        val value = option.current(draft)
        val unavailable = (option == AskOption.Model && draft.modelUnavailable) ||
            (option == AskOption.Effort && draft.effortUnavailable)
        ListItem(selected = false, onClick = { if (!vm.busy) choice = option },
            headlineContent = { Text(stringResource(option.label)) },
            supportingContent = if (unavailable) ({ Text(stringResource(S.ask_unsupported)) }) else null,
            trailingContent = { Text(value.ifEmpty { auto }, Modifier.widthIn(max = 420.dp)) })
    }
    Toggle(stringResource(S.ask_allow_fallback), settings.fallback) {
        vm.change(draft.copy(settings = settings.copy(fallback = it)))
    }
    Text(stringResource(S.ask_profiles), style = MaterialTheme.typography.titleMedium)
    draft.profiles.forEach { profile ->
        Toggle(profile.name, profile.id in settings.allowedProfileIds) { vm.change(draft.toggleProfile(profile.id)) }
    }
    Button(onClick = vm::save) { Text(stringResource(S.ask_save)) }
    choice?.let { option ->
        ChoiceDialog(stringResource(option.label), option.choices(draft, auto), option.current(draft),
            { vm.change(option.select(draft, it)) }, { choice = null })
    }
}

@Composable
private fun Toggle(label: String, selected: Boolean, toggle: (Boolean) -> Unit) {
    ListItem(selected = selected, onClick = { toggle(!selected) }, headlineContent = {
        Text(if (selected) stringResource(S.ask_checked_label, label) else label)
    })
}
