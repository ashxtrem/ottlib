package dev.ottlib.mobile.ui.catalog

import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ottlib.core.model.RemoteDevice
import dev.ottlib.core.presentation.HouseholdControls
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.CatalogSession
import dev.ottlib.mobile.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun PlayOnTv(id: Long, title: String, expected: CatalogSession? = null) {
    val app = appContainer()
    val current by app.catalogSession.collectAsStateWithLifecycle()
    val session = current ?: return
    if (!session.capabilities.supports("pairing") || id <= 0) return
    if (expected != null && (expected.scope != session.scope || expected.viewer != session.viewer)) return
    var show by remember(session.scope, session.viewer, id) { mutableStateOf(false) }
    OutlinedButton(onClick = { show = true }) { Text(stringResource(R.string.household_play_tv)) }
    if (show) key(session.scope, session.viewer, id) {
        val scope = rememberCoroutineScope()
        val controls = remember { HouseholdControls(app, session, scope) }
        val context = LocalContext.current
        var choices by remember { mutableStateOf<List<RemoteDevice>?>(null) }
        var failed by remember { mutableStateOf(false) }
        var sending by remember { mutableStateOf(false) }
        LaunchedEffect(controls) {
            try { choices = controls.pairedDevices() }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) { failed = true }
        }
        AlertDialog(
            onDismissRequest = { show = false },
            title = { Text(stringResource(R.string.household_choose_tv, title)) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    when {
                        failed -> Text(stringResource(R.string.household_tv_failed))
                        choices == null || sending -> CircularProgressIndicator()
                        choices.isNullOrEmpty() -> Text(stringResource(R.string.household_no_tv))
                        else -> choices.orEmpty().forEach { device ->
                            TextButton(onClick = {
                                sending = true
                                scope.launch {
                                    try {
                                        controls.choose(device, id)
                                        Toast.makeText(context, context.getString(R.string.household_sent, device.tvName), Toast.LENGTH_SHORT).show()
                                        show = false
                                    } catch (error: CancellationException) { throw error }
                                    catch (_: Exception) { failed = true }
                                }
                            }) { Text(device.tvName) }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { show = false }) { Text(stringResource(R.string.household_cancel)) }
            },
        )
    }
}
