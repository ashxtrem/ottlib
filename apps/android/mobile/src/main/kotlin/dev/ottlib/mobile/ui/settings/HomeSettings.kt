package dev.ottlib.mobile.ui.settings

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.mobile.R
import dev.ottlib.mobile.ui.catalog.ActionButton
import dev.ottlib.mobile.ui.catalog.Menu

@Composable
internal fun HomeSettings(session: CatalogSession, nav: CatalogNavigation) {
    var editing by rememberSaveable { mutableStateOf(false) }
    val title = stringResource(R.string.catalog_customize)
    Setting(title, stringResource(R.string.catalog_customize_hint)) { editing = true }
    if (!session.restricted) {
        Setting(stringResource(R.string.catalog_files), stringResource(R.string.catalog_files_hint), onClick = nav.files)
    }
    if (!editing) return

    val app = appContainer()
    val vm = viewModel(key = "customize-${session.scope}") { CatalogViewModel(app, session, "home") }
    LifecycleResumeEffect(vm) {
        vm.resume()
        onPauseOrDispose { vm.pause() }
    }
    var selected by remember { mutableStateOf<String?>(null) }
    val ready = vm.live && !vm.busy && vm.loading.isEmpty()
    AlertDialog(
        onDismissRequest = { editing = false },
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.catalog_row_hint))
                if (vm.busy || vm.loading.isNotEmpty()) LinearProgressIndicator(Modifier.fillMaxWidth())
                vm.retryActions().forEach { ActionButton(it) }
                vm.sections.forEachIndexed { index, row ->
                    OutlinedButton(onClick = { selected = row.id }, enabled = ready && vm.prefs != null,
                        modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.catalog_numbered_row, index + 1, row.title))
                    }
                }
                vm.homeActions().forEach { ActionButton(it.copy(enabled = ready && it.enabled)) }
            }
        },
        confirmButton = {
            TextButton(onClick = { editing = false }) { Text(stringResource(R.string.catalog_back)) }
        },
    )
    vm.sections.find { it.id == selected }?.let { row ->
        Menu(row.title, vm.rowActions(row, nav)) { selected = null }
    }
}
