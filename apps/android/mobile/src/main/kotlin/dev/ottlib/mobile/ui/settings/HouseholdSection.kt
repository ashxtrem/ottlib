package dev.ottlib.mobile.ui.settings

import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.mobile.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.*
import androidx.material3.Button
import androidx.material3.Text
import dev.ottlib.core.presentation.*
import dev.ottlib.core.presentation.catalog.CatalogSession
import dev.ottlib.core.model.RemoteCommand
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import androidx.activity.compose.rememberLauncherForActivityResult
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

@Composable
private fun Field(value: String, label: String, change: (String) -> Unit) {
    androidx.compose.material3.OutlinedTextField(value, change, singleLine = true, label = { Text(label) })
}

@Composable
internal fun HouseholdSection(session: CatalogSession) {
    val app = appContainer()
    val scope = rememberCoroutineScope()
    val controls = remember { HouseholdControls(app, session, scope) }
    LaunchedEffect(controls) { runCatching { controls.loadWake() } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(16.dp)) {
        if (controls.historyEnabled) ViewingHistory(controls)
        if (controls.pairing) RemoteSettings(controls)
        if (!session.restricted) {
            var edit by remember { mutableStateOf(false) }
            Button(onClick = { edit = !edit }) { Text(stringResource(R.string.household_wake)) }
            if (edit) {
                Text(stringResource(R.string.household_wake_help, session.viewer.origin.host))
                Field(controls.mac, stringResource(R.string.household_mac)) { controls.mac = it.take(17) }
                Button(onClick = { controls.saveWake(controls.mac) }) { Text(stringResource(R.string.household_save_wake)) }
                Button(onClick = { controls.saveWake("") }) { Text(stringResource(R.string.household_disable_wake)) }
            }
        }
        controls.message?.let { message ->
            Text(when (message) {
                HouseholdNotice.WakeOff -> stringResource(R.string.household_wake_off)
                HouseholdNotice.WakeSaved -> stringResource(R.string.household_wake_saved)
                HouseholdNotice.Connected -> stringResource(R.string.household_connected, controls.connectedName)
                HouseholdNotice.Cleared -> stringResource(R.string.household_cleared)
                HouseholdNotice.Invalid -> stringResource(R.string.household_invalid)
                HouseholdNotice.Failed -> stringResource(R.string.household_failed)
            })
        }
    }
}

@Composable
private fun ViewingHistory(c: HouseholdControls) {
    var visible by remember { mutableStateOf(false) }
    var clear by remember { mutableStateOf(false) }
    Button(onClick = {
        visible = !visible
        clear = false
        if (visible) c.page(0, "", "")
    }) { Text(stringResource(R.string.household_history)) }
    if (!visible) return
    var from by remember { mutableStateOf("") }
    var to by remember { mutableStateOf("") }
    Field(from, stringResource(R.string.household_from_date)) { from = it.take(10) }
    Field(to, stringResource(R.string.household_through)) { to = it.take(10) }
    Button(onClick = { c.page(0, from, to) }) { Text(stringResource(R.string.household_dates)) }
    c.history?.let { page ->
        Text(stringResource(R.string.household_totals, page.total, page.completed, page.viewedMs / 60000, page.handoffs))
        if (c.offset > 0) Button(onClick = { c.page(c.offset - 30) }) { Text(stringResource(R.string.household_previous)) }
        page.items.forEach { row ->
            val result = when {
                row.method != "android_app" -> stringResource(R.string.household_handoff, row.method)
                row.completed -> stringResource(R.string.household_completed, formatPosition(row.viewedMs))
                else -> formatPosition(row.viewedMs)
            }
            Text(stringResource(R.string.household_row, row.startedAt.take(10), row.title, result))
        }
        if (c.offset + page.items.size < page.total) Button(onClick = { c.page(c.offset + 30) }) { Text(stringResource(R.string.household_next)) }
        Button(onClick = { if (clear) c.clear(); clear = !clear }) {
            Text(stringResource(if (clear) R.string.household_manage else R.string.household_clear))
        }
        if (clear) Button(onClick = { clear = false }) { Text(stringResource(R.string.household_cancel)) }
    }
}

@Composable
private fun RemoteSettings(c: HouseholdControls) {
    var visible by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    Button(onClick = { visible = !visible }) { Text(stringResource(R.string.household_remote)) }
    if (!visible) return
    LaunchedEffect(c) {
        while (isActive) {
            runCatching { c.refreshDevices() }.onFailure { c.devices = emptyList() }
            delay(4000)
        }
    }
    Text(stringResource(R.string.household_pair))
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    val defaultName = stringResource(R.string.household_default_phone)
    var device by remember { mutableStateOf(defaultName) }
    val scan = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let {
            val invite = c.readQr(it)
            if (invite == null) c.message = HouseholdNotice.Invalid
            else { name = invite.tvName; code = invite.code }
        }
    }
    Button(onClick = { scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)) }) {
        Text(stringResource(R.string.household_scan))
    }
    Field(name, stringResource(R.string.household_tv_name)) { name = it.take(60) }
    Field(code, stringResource(R.string.household_pair_code)) { code = it.take(32) }
    Field(device, stringResource(R.string.household_phone_name)) { device = it.take(60) }
    Button(onClick = { c.confirm(name, code, device); code = "" }, enabled = code.length == 32 && name.isNotBlank() && device.isNotBlank()) {
        Text(stringResource(R.string.household_confirm))
    }
    c.devices.forEach { device ->
        Text(stringResource(R.string.household_device, device.tvName, device.deviceName, java.util.Date(device.expiresAtMs)))
        key(device.id) { Commands(c, device.id) }
        Button(onClick = { c.revoke(device.id) }) { Text(stringResource(R.string.household_disconnect, device.deviceName)) }
    }
}

@Composable
private fun Commands(c: HouseholdControls, id: String) {
    var value by remember { mutableStateOf("") }
    Text(stringResource(R.string.household_tv_pick))
    for ((action, label) in listOf("play" to R.string.household_play, "pause" to R.string.household_pause, "stop" to R.string.household_stop)) {
        Button(onClick = { c.send(id, RemoteCommand(action)) }) { Text(stringResource(label)) }
    }
    Field(value, stringResource(R.string.household_text_seconds)) { value = it.take(128) }
    Button(onClick = { c.send(id, RemoteCommand("text", text = value)) }) { Text(stringResource(R.string.household_search)) }
    value.toLongOrNull()?.takeIf { it in 0L..9007199254740L }?.let { number ->
        Button(onClick = { c.send(id, RemoteCommand("seek", positionMs = number * 1000L)) }) { Text(stringResource(R.string.household_seek, number)) }
    }
}
