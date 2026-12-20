package dev.ottlib.tv.ui.catalog

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.*
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.*

@Composable
internal fun ActionButton(action: CatalogAction, modifier: Modifier = Modifier) {
    OutlinedButton(onClick = action.run, enabled = action.enabled, modifier = modifier) {
        Text(action.label)
    }
}

@Composable
internal fun Menu(title: String, choices: List<CatalogAction>, dismiss: () -> Unit) {
    Dialog(onDismissRequest = dismiss) {
        val focus = remember { FocusRequester() }
        Column(Modifier.background(OttlibColors.Surface).verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, color = OttlibColors.Foreground, style = MaterialTheme.typography.titleLarge)
            (choices + CatalogAction("Back", run = dismiss)).forEachIndexed { i, action ->
                ActionButton(action.copy(run = { dismiss(); action.run() }),
                    if (i == choices.indexOfFirst { it.enabled }.let { if (it < 0) choices.size else it }) Modifier.focusRequester(focus) else Modifier)
            }
        }
        LaunchedEffect(Unit) { focus.tryRequestFocus() }
    }
}

@Composable
internal fun Entry(value: String, hint: String, modifier: Modifier = Modifier, update: (String) -> Unit) {
    TvTextField(value, update, hint, modifier.fillMaxWidth())
}

@Composable
internal fun VoiceSearch(update: (String) -> Unit) {
    val context = LocalContext.current
    val intent = remember {
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            ?.firstOrNull()?.let { update(it.take(128)) }
    }
    var available by remember { mutableStateOf(intent.resolveActivity(context.packageManager) != null) }
    if (available) OutlinedButton(onClick = { runCatching { launcher.launch(intent) }.onFailure { available = false } }) { Text(stringResource(R.string.catalog_voice)) }
}

@Composable
internal fun FilterMenu(vm: CatalogViewModel, nav: CatalogNavigation, close: () -> Unit) {
    val strings = androidx.compose.ui.platform.LocalContext.current
    val current = vm.options.rules
    val focus = remember { FocusRequester() }
    var name by remember { mutableStateOf(vm.filters.find { it.id == vm.options.filterId }?.name.orEmpty()) }
    var genre by remember { mutableStateOf(current.genre.orEmpty()) }
    var director by remember { mutableStateOf(current.director.orEmpty()) }
    var language by remember { mutableStateOf(current.audioLanguage.orEmpty()) }
    var runtime by remember { mutableStateOf(current.maxRuntime?.toString().orEmpty()) }
    var rating by remember { mutableStateOf(current.minRating?.toString().orEmpty()) }
    val valid = (runtime.isBlank() || (runtime.toIntOrNull() ?: 0) in 1..1440) &&
        (rating.isBlank() || (rating.toDoubleOrNull() ?: -1.0) in 0.0..10.0)
    val rules = current.copy(genre = genre.trim().ifEmpty { null }, director = director.trim().ifEmpty { null },
        audioLanguage = language.trim().ifEmpty { null }, maxRuntime = runtime.toIntOrNull(), minRating = rating.toDoubleOrNull())
    Dialog(onDismissRequest = close) {
        Column(Modifier.background(OttlibColors.Surface).verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Filters · ${vm.pages.values.firstOrNull()?.total ?: 0} current matches", color = OttlibColors.Foreground)
            Entry(genre, "Genre", Modifier.focusRequester(focus)) { genre = it.take(100) }
            Entry(language, "Audio language") { language = it.take(100) }
            Entry(director, "Director") { director = it.take(100) }
            Entry(runtime, "Up to 1440 minutes") { runtime = it.take(4) }
            Entry(rating, "Minimum rating (0–10)") { rating = it.take(4) }
            ActionButton(CatalogAction("Preview", valid) { vm.change(vm.options.copy(rules = rules, seek = null)); close() })
            if (!vm.session.restricted) Entry(name, "Filter name") { name = it.take(100) }
            if (!vm.session.restricted) ActionButton(CatalogAction(if (vm.options.filterId == null) strings.getString(R.string.catalog_save_filter) else strings.getString(R.string.catalog_update_filter),
                vm.live && name.isNotBlank() && valid) {
                vm.change(vm.options.copy(rules = rules, seek = null))
                vm.save(name.trim())
                close()
            })
            vm.discoveryActions(nav).forEach { action ->
                ActionButton(action.copy(run = { action.run(); close() }))
            }
            OutlinedButton(onClick = close) { Text(stringResource(R.string.catalog_back)) }
        }
        LaunchedEffect(Unit) { focus.tryRequestFocus() }
    }
}
