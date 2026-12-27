package dev.ottlib.mobile.ui.settings

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.data.PlaybackSettings
import dev.ottlib.core.data.ProfileState
import dev.ottlib.core.data.canSwitchProfile
import dev.ottlib.core.data.current
import dev.ottlib.core.model.PictureMode
import dev.ottlib.core.player.languageName
import dev.ottlib.core.presentation.Choice
import dev.ottlib.core.presentation.catalog.CatalogNavigation
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.player.autoPlaySummary
import dev.ottlib.core.presentation.settings.SettingsViewModel
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.BuildConfig
import dev.ottlib.mobile.ui.components.ChoiceDialog
import kotlinx.coroutines.flow.map

private enum class SettingsDialog { Audio, Subtitles, SkipBack, SkipForward, Picture, AutoPlay }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SettingsScreen(
    onAskSettings: (() -> Unit)?,
    catalogNav: CatalogNavigation,
    scanner: PairingScanner,
    onOpenHidden: () -> Unit,
    onChangeServer: () -> Unit,
    onSwitchProfile: () -> Unit,
    onManageProfiles: () -> Unit,
) {
    val container = appContainer()
    val session by container.catalogSession.collectAsStateWithLifecycle()
    val profile by container.profileSession.state.collectAsStateWithLifecycle()
    val viewModel = viewModel { SettingsViewModel(container.connection, container.playbackPreferences, container.api, container.deviceIdentity, session?.restricted == true) }
    val pending by container.recovery.pending.collectAsStateWithLifecycle()
    val diskError by container.recovery.storageError.collectAsStateWithLifecycle()
    val server by viewModel.server.collectAsStateWithLifecycle()
    val playback by viewModel.playback.collectAsStateWithLifecycle()
    val languages by viewModel.languageOptions.collectAsStateWithLifecycle()
    val deviceId by viewModel.deviceId.collectAsStateWithLifecycle()
    val autoSkip by viewModel.autoSkipDefaults.collectAsStateWithLifecycle()
    var dialog by rememberSaveable { mutableStateOf<SettingsDialog?>(null) }
    val hiddenCount by remember { container.hiddenTitles.titles.map { it.size } }.collectAsStateWithLifecycle(initialValue = 0)

    Scaffold(topBar = { TopAppBar(title = { Text("Settings") }) }) { padding ->
        // Settings read best as one column, so wide windows centre it instead of stretching rows across the screen.
        Box(Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(bottom = 24.dp)) {
                session?.takeIf { it.enabled }?.let { bound ->
                    SectionTitle("Home")
                    androidx.compose.runtime.key(bound.scope) { HomeSettings(bound, catalogNav) }
                }
                SectionTitle("Server")
                Setting(server?.name ?: "Not connected", listOfNotNull(viewModel.serverUrl, server?.version?.let { "server $it" }).joinToString("  ·  "), trailing = "Change") {
                    viewModel.changeServer(onChangeServer)
                }

                val current = profile.current
                if (current != null) {
                    SectionTitle("Profiles")
                    if (profile is ProfileState.Selected && profile.canSwitchProfile) {
                        Setting("Switch profile", "Watching as ${current.name}", trailing = "Switch", onClick = onSwitchProfile)
                    }
                    if (session?.restricted != true) Setting("Manage profiles", "Names, colours and PINs", trailing = "Manage", onClick = onManageProfiles)
                }

                if (onAskSettings != null) Setting(
                    androidx.compose.ui.res.stringResource(dev.ottlib.core.presentation.R.string.ask_settings),
                    androidx.compose.ui.res.stringResource(dev.ottlib.core.presentation.R.string.ask_title),
                    onClick = onAskSettings,
                )
                session?.let { bound ->
                    androidx.compose.runtime.key(bound.viewer, bound.scope) { HouseholdSection(bound, scanner) }
                }
                SectionTitle("Playback")
                Setting("Automatic recovery", "Try server conversion once after a decoder failure", trailing = if (playback.autoRecover) "On" else "Off") {
                    viewModel.autoRecover(!playback.autoRecover)
                }
                if (diskError) Text("Cannot store progress reliably. Check device storage.")
                if (pending.isNotEmpty() || diskError) {
                    androidx.compose.material3.Button(onClick = { container.recovery.retry() }) { Text("Retry pending saves (${pending.size})") }
                    pending.forEach { row ->
                        androidx.compose.material3.Button(onClick = { container.recovery.discard(row) }) {
                            Text("Discard ${if (row.complete) "completion" else "progress"} for title #${row.movieId}")
                        }
                    }
                }
                Setting("Preferred audio language", playback.audioLanguage?.let(::languageName) ?: "File default") { dialog = SettingsDialog.Audio }
                Setting("Subtitles", playback.subtitleLanguage?.let(::languageName) ?: "Off (forced subtitles still show)") { dialog = SettingsDialog.Subtitles }
                ListItem(
                    headlineContent = { Text("New titles use my last track choice") },
                    supportingContent = {
                        Text(
                            if (playback.languagesFollowLastChoice) "Changing audio or subtitles during playback also updates the languages above"
                            else "Track changes are remembered for this title and its series",
                        )
                    },
                    trailingContent = { Switch(checked = playback.languagesFollowLastChoice, onCheckedChange = viewModel::setLanguagesFollowLastChoice) },
                    modifier = Modifier.clickable { viewModel.setLanguagesFollowLastChoice(!playback.languagesFollowLastChoice) },
                )
                Setting("Skip back", "${playback.skipBackSeconds} seconds  ·  double-tap the left of the video") { dialog = SettingsDialog.SkipBack }
                Setting("Skip forward", "${playback.skipForwardSeconds} seconds  ·  double-tap the right of the video") { dialog = SettingsDialog.SkipForward }
                Setting("Default picture", "${playback.defaultPictureMode.label}  ·  ${playback.defaultPictureMode.description}") { dialog = SettingsDialog.Picture }
                Setting("Auto-play next", autoPlaySummary(playback.autoPlayNextSeconds)) { dialog = SettingsDialog.AutoPlay }
                autoSkip?.let { defaults ->
                    SwitchSetting("Skip credits in movies", defaults.movie) { viewModel.setAutoSkipDefaults(defaults.copy(movie = it)) }
                    SwitchSetting("Skip credits in series", defaults.tv) { viewModel.setAutoSkipDefaults(defaults.copy(tv = it)) }
                }
                Text(
                    "During playback: swipe up or down on the left for brightness and on the right for volume, swipe sideways to seek, " +
                        "and pinch to fill the screen. The picture button has every picture option.",
                    style = MaterialTheme.typography.bodySmall,
                    color = OttlibColors.Muted,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )

                SectionTitle("Library")
                if (session?.restricted != true) Setting("Hidden titles", if (hiddenCount == 0) "Nothing hidden on this device" else "$hiddenCount hidden on this device only", trailing = "Manage", onClick = onOpenHidden)

                SectionTitle("App updates")
                if (!container.canMaintain.collectAsStateWithLifecycle().value) {
                    Text(stringResource(dev.ottlib.mobile.R.string.browse_maintenance_pc), Modifier.padding(16.dp))
                }
                UpdateSettingsSection(container.updates)

                SectionTitle("About")
                Text("Ottlib ${BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted, modifier = Modifier.padding(horizontal = 16.dp))
                deviceId?.let { Text("Device ID $it", style = MaterialTheme.typography.bodySmall, color = OttlibColors.Muted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
            }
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

@Composable
internal fun Setting(title: String, value: String, trailing: String? = null, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = { Text(value) },
        trailingContent = trailing?.let { { Text(it, color = OttlibColors.Accent) } },
        modifier = Modifier.clickable(onClick = onClick),
    )
}

/** The profile's auto-skip default; the player's Credits row overrides it per movie or series. */
@Composable
private fun SwitchSetting(title: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = { Text(if (checked) "Up next starts when the credits do" else "A Skip credits button shows during the credits") },
        trailingContent = { Switch(checked = checked, onCheckedChange = onChange) },
        modifier = Modifier.clickable { onChange(!checked) },
    )
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, color = OttlibColors.Accent, modifier = Modifier.padding(start = 16.dp, top = 20.dp, bottom = 4.dp))
}
