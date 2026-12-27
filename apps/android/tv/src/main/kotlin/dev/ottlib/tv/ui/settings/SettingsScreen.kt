package dev.ottlib.tv.ui.settings

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.ListItem
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import kotlinx.coroutines.flow.map
import dev.ottlib.core.data.PlaybackSettings
import dev.ottlib.core.model.PictureMode
import dev.ottlib.core.player.languageName
import dev.ottlib.core.presentation.Choice
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.player.autoPlaySummary
import dev.ottlib.core.presentation.settings.SettingsViewModel
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.BuildConfig
import dev.ottlib.tv.ui.components.ChoiceDialog
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.TopDestination
import dev.ottlib.tv.ui.components.TopNavigation
import dev.ottlib.tv.ui.profiles.rememberSwitchProfileFocus

private enum class SettingsDialog { Audio, Subtitles, SkipBack, SkipForward, Picture, AutoPlay }

@Composable
fun SettingsScreen(catalogNav: dev.ottlib.core.presentation.catalog.CatalogNavigation, onNavigate: (TopDestination) -> Unit,
                   onOpenHidden: () -> Unit, onChangeServer: () -> Unit, onAskSettings: (() -> Unit)?) {
    val ask = dev.ottlib.tv.ui.components.rememberAskShortcut(onAskSettings)
    val container = appContainer()
    val session by container.catalogSession.collectAsStateWithLifecycle()
    val viewModel = viewModel { SettingsViewModel(container.connection, container.playbackPreferences, container.api, container.deviceIdentity, session?.restricted == true) }
    val pending by container.recovery.pending.collectAsStateWithLifecycle()
    val diskError by container.recovery.storageError.collectAsStateWithLifecycle()
    val server by viewModel.server.collectAsStateWithLifecycle()
    val playback by viewModel.playback.collectAsStateWithLifecycle()
    val languages by viewModel.languageOptions.collectAsStateWithLifecycle()
    val deviceId by viewModel.deviceId.collectAsStateWithLifecycle()
    val autoSkip by viewModel.autoSkipDefaults.collectAsStateWithLifecycle()
    var dialog by remember { mutableStateOf<SettingsDialog?>(null) }
    val hiddenCount by remember { container.hiddenTitles.titles.map { it.size } }.collectAsStateWithLifecycle(initialValue = 0)
    val switchFocus = rememberSwitchProfileFocus()

    Column(Modifier.fillMaxSize()) {
        TopNavigation(TopDestination.Settings, onNavigate)
        Column(
            Modifier.width(760.dp).padding(horizontal = ScreenPadding, vertical = 16.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val first = remember { androidx.compose.ui.focus.FocusRequester() }
            val options = dev.ottlib.tv.ui.components.LocalBrowse.current
            SectionTitle(stringResource(dev.ottlib.tv.R.string.browse_profile_settings))
            ListItem(selected = false, onClick = options::changeArt, modifier = Modifier.focusRequester(first),
                headlineContent = { Text(stringResource(dev.ottlib.tv.R.string.browse_home_artwork)) },
                trailingContent = { Text(if (options.cinematic) stringResource(dev.ottlib.tv.R.string.browse_cinematic) else stringResource(dev.ottlib.tv.R.string.browse_standard)) })
            session?.takeIf { it.enabled }?.let { bound ->
                androidx.compose.runtime.key(bound.viewer, bound.scope) {
                    HomeSettings(bound, catalogNav)
                }
            }
            ListItem(selected = false, onClick = options::changeSize, headlineContent = { Text(stringResource(dev.ottlib.tv.R.string.browse_large_text)) },
                trailingContent = { Text(if (options.large) "On" else "Off") })
            ListItem(selected = false, onClick = options::changeMotion, headlineContent = { Text(stringResource(dev.ottlib.tv.R.string.browse_reduce_motion)) },
                trailingContent = { Text(if (options.reduced) "On" else "Off") })
            androidx.compose.runtime.LaunchedEffect(Unit) { if (ask?.returning != true) first.requestFocus() }
            ProfileSettingsSection(switchFocus)
            if (ask != null) ListItem(selected = false, onClick = ask.open, modifier = Modifier.focusRequester(ask.focus),
                headlineContent = { Text(stringResource(dev.ottlib.core.presentation.R.string.ask_settings)) })
            if (container.canMaintain.collectAsStateWithLifecycle().value) dev.ottlib.tv.ui.components.LibrarySyncButton()
            else Text(stringResource(dev.ottlib.tv.R.string.browse_maintenance_pc), color = OttlibColors.Muted)
            dev.ottlib.tv.ui.components.UpdateBanner(Modifier.padding(vertical = 4.dp))

            SectionTitle("Server")
            ListItem(
                selected = false,
                onClick = { viewModel.changeServer(onChangeServer) },
                headlineContent = { Text(server?.name ?: "Not connected") },
                supportingContent = { Text(listOfNotNull(viewModel.serverUrl, server?.version?.let { "server $it" }).joinToString("  ·  ")) },
                trailingContent = { Text("Change", color = OttlibColors.Accent) },
            )

            session?.let { bound ->
                androidx.compose.runtime.key(bound.viewer, bound.scope) { HouseholdSection(bound) }
            }
            SectionTitle("Playback")
            ListItem(selected = false, onClick = { viewModel.unifiedControls(!playback.unifiedControls) },
                headlineContent = { Text("Unified player controls") },
                trailingContent = { Text(if (playback.unifiedControls) "On" else "Off") })
            ListItem(selected = false, onClick = { viewModel.matchFrameRate(!playback.matchFrameRate) },
                headlineContent = { Text("Match display refresh rate") },
                supportingContent = { Text("The screen may briefly go black as playback starts or stops.") },
                trailingContent = { Text(if (playback.matchFrameRate) "On" else "Off") })
            ListItem(selected = false, onClick = { viewModel.autoRecover(!playback.autoRecover) },
                headlineContent = { Text("Try server conversion once after a decoder failure") },
                trailingContent = { Text(if (playback.autoRecover) "On" else "Off") })
            if (diskError) Text("Cannot store progress reliably. Check device storage.")
            if (pending.isNotEmpty() || diskError) {
                androidx.tv.material3.Button(onClick = { container.recovery.retry() }) { Text("Retry pending saves (${pending.size})") }
                pending.forEach { row ->
                    androidx.tv.material3.Button(onClick = { container.recovery.discard(row) }) {
                        Text("Discard ${if (row.complete) "completion" else "progress"} for title #${row.movieId}")
                    }
                }
            }
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.Audio },
                headlineContent = { Text("Preferred audio language") },
                supportingContent = { Text(playback.audioLanguage?.let(::languageName) ?: "File default") },
            )
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.Subtitles },
                headlineContent = { Text("Subtitles") },
                supportingContent = { Text(playback.subtitleLanguage?.let(::languageName) ?: "Off (forced subtitles still show)") },
            )
            ListItem(
                selected = false,
                onClick = { viewModel.setLanguagesFollowLastChoice(!playback.languagesFollowLastChoice) },
                headlineContent = { Text("New titles use my last track choice") },
                supportingContent = {
                    Text(
                        if (playback.languagesFollowLastChoice) "Changing audio or subtitles during playback also updates the languages above"
                        else "Track changes are remembered for this title and its series",
                    )
                },
                trailingContent = { Text(if (playback.languagesFollowLastChoice) "On" else "Off", color = if (playback.languagesFollowLastChoice) OttlibColors.Accent else OttlibColors.Muted) },
            )
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.SkipBack },
                headlineContent = { Text("Skip back") },
                supportingContent = { Text("${playback.skipBackSeconds} seconds  ·  ← on the remote") },
            )
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.SkipForward },
                headlineContent = { Text("Skip forward") },
                supportingContent = { Text("${playback.skipForwardSeconds} seconds  ·  → on the remote (hold to go faster)") },
            )
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.Picture },
                headlineContent = { Text("Default picture") },
                supportingContent = { Text("${playback.defaultPictureMode.label}  ·  ${playback.defaultPictureMode.description}") },
            )
            ListItem(
                selected = false,
                onClick = { dialog = SettingsDialog.AutoPlay },
                headlineContent = { Text("Auto-play next") },
                supportingContent = { Text(autoPlaySummary(playback.autoPlayNextSeconds)) },
            )
            autoSkip?.let { defaults ->
                AutoSkipSetting("Skip credits in movies", defaults.movie) { viewModel.setAutoSkipDefaults(defaults.copy(movie = it)) }
                AutoSkipSetting("Skip credits in series", defaults.tv) { viewModel.setAutoSkipDefaults(defaults.copy(tv = it)) }
            }
            Text(
                "During playback, hold OK for picture options. Audio and subtitle tracks are in the player's settings and CC buttons; your choice is remembered for each title.",
                style = MaterialTheme.typography.bodySmall,
                color = OttlibColors.Muted,
                modifier = Modifier.padding(start = 16.dp),
            )

            if (session?.restricted != true) SectionTitle("Library")
            if (session?.restricted != true) ListItem(
                selected = false,
                onClick = onOpenHidden,
                headlineContent = { Text("Hidden titles") },
                supportingContent = { Text(if (hiddenCount == 0) "Nothing hidden on this TV" else "$hiddenCount hidden on this TV only") },
                trailingContent = { Text("Manage", color = OttlibColors.Accent) },
            )

            SectionTitle("App updates")
            UpdateSettingsSection(container.updates)

            SectionTitle("About")
            Text("Ottlib TV ${BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted, modifier = Modifier.padding(start = 16.dp))
            deviceId?.let { Text("Device ID $it", style = MaterialTheme.typography.bodySmall, color = OttlibColors.Muted, modifier = Modifier.padding(start = 16.dp)) }
        }
    }

    val languageChoices = languages.map { Choice<String?>(languageName(it), it) }
    when (dialog) {
        SettingsDialog.Audio -> ChoiceDialog("Preferred audio language", listOf(Choice<String?>("File default", null)) + languageChoices, playback.audioLanguage, onSelect = viewModel::setAudioLanguage, onDismiss = { dialog = null })
        SettingsDialog.Subtitles -> ChoiceDialog("Subtitles", listOf(Choice<String?>("Off", null)) + languageChoices, playback.subtitleLanguage, onSelect = viewModel::setSubtitleLanguage, onDismiss = { dialog = null })
        SettingsDialog.SkipBack -> ChoiceDialog("Skip back", secondsChoices(PlaybackSettings.SKIP_BACK_CHOICES), playback.skipBackSeconds, onSelect = viewModel::setSkipBackSeconds, onDismiss = { dialog = null })
        SettingsDialog.SkipForward -> ChoiceDialog("Skip forward", secondsChoices(PlaybackSettings.SKIP_FORWARD_CHOICES), playback.skipForwardSeconds, onSelect = viewModel::setSkipForwardSeconds, onDismiss = { dialog = null })
        SettingsDialog.Picture -> ChoiceDialog("Default picture", PictureMode.entries.map { Choice("${it.label} — ${it.description}", it) }, playback.defaultPictureMode, onSelect = viewModel::setDefaultPictureMode, onDismiss = { dialog = null })
        SettingsDialog.AutoPlay -> ChoiceDialog("Auto-play next", autoPlayChoices(), playback.autoPlayNextSeconds, onSelect = viewModel::setAutoPlayNextSeconds, onDismiss = { dialog = null })
        null -> Unit
    }
}

private fun secondsChoices(values: List<Int>) = values.map { Choice("$it seconds", it) }
private fun autoPlayChoices() = PlaybackSettings.AUTO_PLAY_CHOICES.map { Choice(if (it == 0) "Off" else "After $it seconds", it) }

/** An on/off row for the profile's auto-skip default; the player's Credits panel overrides it per movie or series. */
@Composable
private fun AutoSkipSetting(title: String, enabled: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        selected = false,
        onClick = { onChange(!enabled) },
        headlineContent = { Text(title) },
        supportingContent = { Text(if (enabled) "Up next starts when the credits do" else "A Skip credits button shows during the credits") },
        trailingContent = { Text(if (enabled) "On" else "Off", color = if (enabled) OttlibColors.Accent else OttlibColors.Muted) },
    )
}

@Composable
internal fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, color = OttlibColors.Foreground, modifier = Modifier.padding(top = 16.dp, bottom = 4.dp))
}
