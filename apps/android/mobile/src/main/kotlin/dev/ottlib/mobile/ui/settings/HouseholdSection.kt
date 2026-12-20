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
                Text("Send a wake packet only when requested for ${session.viewer.origin.host}. Enable Wake-on-LAN on the server first.")
                Field(controls.mac, "Server MAC (00:11:22:33:44:55)") { controls.mac = it.take(17) }
                Button(onClick = { controls.saveWake(controls.mac) }) { Text(stringResource(R.string.household_save_wake)) }
                Button(onClick = { controls.saveWake("") }) { Text(stringResource(R.string.household_disable_wake)) }
            }
        }
        if (controls.message.isNotEmpty()) Text(controls.message)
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
    Field(from, "From (YYYY-MM-DD)") { from = it.take(10) }
    Field(to, "Through (YYYY-MM-DD)") { to = it.take(10) }
    Button(onClick = { c.page(0, from, to) }) { Text(stringResource(R.string.household_dates)) }
    c.history?.let { page ->
        Text("${page.total} entries · ${page.completed} completed · ${page.viewedMs / 60000} min · ${page.handoffs} handoffs")
        if (c.offset > 0) Button(onClick = { c.page(c.offset - 30) }) { Text(stringResource(R.string.household_previous)) }
        page.items.forEach { row ->
            val result = when {
                row.method != "android_app" -> "Handoff · ${row.method}"
                row.completed -> "Completed · ${formatPosition(row.viewedMs)}"
                else -> formatPosition(row.viewedMs)
            }
            Text("${row.startedAt.take(10)} · ${row.title} · $result")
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
    var visible by remember { mutableStateOf(false) }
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
    var device by remember { mutableStateOf("Phone") }
    val scan = rememberLauncherForActivityResult(ScanContract()) { result ->
        result.contents?.let {
            val invite = c.readQr(it)
            if (invite == null) c.message = "Invalid or expired invitation"
            else { name = invite.tvName; code = invite.code }
        }
    }
    Button(onClick = { scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)) }) {
        Text(stringResource(R.string.household_scan))
    }
    Field(name, "TV name") { name = it.take(60) }
    Field(code, "Pairing code") { code = it.take(32) }
    Field(device, "Phone name") { device = it.take(60) }
    Button(onClick = { c.confirm(name, code, device); code = "" }, enabled = code.length == 32 && name.isNotBlank() && device.isNotBlank()) {
        Text(stringResource(R.string.household_confirm))
    }
    c.devices.forEach { device ->
        Text("${device.tvName} · ${device.deviceName} · expires ${java.util.Date(device.expiresAtMs)}")
        key(device.id) { Commands(c, device.id) }
        Button(onClick = { c.revoke(device.id) }) { Text("Disconnect ${device.deviceName}") }
    }
}

@Composable
private fun Commands(c: HouseholdControls, id: String) {
    var value by remember { mutableStateOf("") }
    for (action in listOf("play", "pause", "stop")) {
        Button(onClick = { c.send(id, RemoteCommand(action)) }) { Text(action.replaceFirstChar(Char::uppercase)) }
    }
    Field(value, "Search text, seconds or movie ID") { value = it.take(128) }
    Button(onClick = { c.send(id, RemoteCommand("text", text = value)) }) { Text(stringResource(R.string.household_search)) }
    value.toLongOrNull()?.takeIf { it in 0L..9007199254740L }?.let { number ->
        Button(onClick = { c.send(id, RemoteCommand("seek", positionMs = number * 1000L)) }) { Text("Seek to $number seconds") }
        if (number > 0) Button(onClick = { c.send(id, RemoteCommand("choose", movieId = number)) }) { Text("Play movie $number") }
    }
}
