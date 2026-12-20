package dev.ottlib.tv.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.*
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.R
import dev.ottlib.tv.ui.catalog.ActionButton
import dev.ottlib.tv.ui.catalog.Menu
import dev.ottlib.tv.ui.components.tryRequestFocus

@Composable
internal fun HomeSettings(session: CatalogSession, nav: CatalogNavigation) {
    val app = appContainer()
    var editing by rememberSaveable { mutableStateOf(false) }
    var returning by rememberSaveable { mutableStateOf(false) }
    val files = remember { FocusRequester() }
    ListItem(selected = false, onClick = { editing = true },
        headlineContent = { Text(stringResource(R.string.catalog_customize)) })
    if (!session.restricted) {
        ListItem(selected = false, modifier = Modifier.focusRequester(files), onClick = {
            returning = true
            nav.files()
        }, headlineContent = { Text(stringResource(R.string.catalog_files)) })
        LaunchedEffect(Unit) {
            if (returning) {
                withFrameNanos { }
                files.tryRequestFocus()
                returning = false
            }
        }
    }
    if (editing) {
        val vm = viewModel(key = "customize-${session.scope}") { CatalogViewModel(app, session, "home") }
        LifecycleResumeEffect(vm) {
            vm.resume()
            onPauseOrDispose { vm.pause() }
        }
        HomeEditor(vm, nav) { editing = false }
    }
}

@Composable
private fun HomeEditor(vm: CatalogViewModel, nav: CatalogNavigation, close: () -> Unit) {
    var selected by remember { mutableStateOf<String?>(null) }
    var lastRow by rememberSaveable { mutableIntStateOf(0) }
    var lastId by rememberSaveable { mutableStateOf<String?>(null) }
    val rows = vm.sections
    val focus = remember { FocusRequester() }
    val target = rows.indexOfFirst { it.id == lastId }.takeIf { it >= 0 }
        ?: lastRow.coerceAtMost(rows.lastIndex)
    Dialog(onDismissRequest = close) {
        Column(Modifier.background(OttlibColors.Surface).verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(stringResource(R.string.catalog_customize), style = MaterialTheme.typography.titleLarge)
            Text(stringResource(R.string.catalog_row_hint), color = OttlibColors.Muted)
            if (vm.busy || vm.loading.isNotEmpty()) Text(stringResource(R.string.catalog_loading))
            vm.retryActions().forEach { ActionButton(it) }
            rows.forEachIndexed { i, row ->
                key(row.id) {
                    OutlinedButton(onClick = {
                        if (!vm.busy && vm.loading.isEmpty()) {
                            lastRow = i
                            lastId = row.id
                            selected = row.id
                        }
                    }, modifier = if (target == i) Modifier.focusRequester(focus) else Modifier) {
                        Text(stringResource(R.string.catalog_numbered_row, i + 1, row.title))
                    }
                }
            }
            vm.homeActions().forEach { action ->
                ActionButton(action.copy(enabled = action.enabled && !vm.busy && vm.loading.isEmpty()))
            }
            OutlinedButton(onClick = close, modifier = if (rows.isEmpty()) Modifier.focusRequester(focus) else Modifier) {
                Text(stringResource(R.string.catalog_back))
            }
        }
        LaunchedEffect(rows, selected) {
            if (selected == null) {
                withFrameNanos { }
                focus.tryRequestFocus()
            }
        }
        rows.find { it.id == selected }?.let { row ->
            Menu(row.title, vm.rowActions(row, nav)) { selected = null }
        }
    }
}
