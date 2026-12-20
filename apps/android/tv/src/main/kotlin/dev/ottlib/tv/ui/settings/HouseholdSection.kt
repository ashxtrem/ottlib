package dev.ottlib.tv.ui.settings

import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.ui.Modifier
import androidx.compose.foundation.focusable
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.*
import androidx.tv.material3.Button
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.*
import dev.ottlib.core.presentation.catalog.CatalogSession
import dev.ottlib.core.model.RemoteCommand
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import androidx.compose.ui.graphics.asImageBitmap
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

@Composable
private fun Field(value: String, label: String, change: (String) -> Unit) {
    dev.ottlib.tv.ui.components.TvTextField(value, change, label)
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
    c.history?.let { page ->
        Text("${page.total} entries · ${page.completed} completed · ${page.viewedMs / 60000} min · ${page.handoffs} handoffs")
        if (c.offset > 0) Button(onClick = { c.page(c.offset - 30) }) { Text(stringResource(R.string.household_previous)) }
        androidx.compose.foundation.lazy.LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(page.items.size) { index ->
            val row = page.items[index]
            val result = when {
                row.method != "android_app" -> "Handoff · ${row.method}"
                row.completed -> "Completed · ${formatPosition(row.viewedMs)}"
                else -> formatPosition(row.viewedMs)
            }
            Text("${row.startedAt.take(10)} · ${row.title} · $result",
                Modifier.width(240.dp).focusable().padding(6.dp))
            }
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
    var name by remember { mutableStateOf("Living room") }
    Field(name, "TV name") { name = it.take(60) }
    Button(onClick = { c.invite(name) }, enabled = name.isNotBlank()) { Text(stringResource(R.string.household_phone)) }
    c.invitation?.let { invite ->
        LaunchedEffect(invite) {
            delay((invite.expiresAtMs - System.currentTimeMillis()).coerceAtLeast(0))
            c.invitation = null
        }
        val bitmap = remember(invite) {
            val matrix = QRCodeWriter().encode(c.qr(invite), BarcodeFormat.QR_CODE, 480, 480,
                mapOf(com.google.zxing.EncodeHintType.CHARACTER_SET to "UTF-8"))
            val pixels = IntArray(480 * 480) { if (matrix[it % 480, it / 480]) android.graphics.Color.BLACK else android.graphics.Color.WHITE }
            android.graphics.Bitmap.createBitmap(pixels, 480, 480, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap()
        }
        Text("${invite.tvName} · ${invite.code} · valid for 90 seconds")
        androidx.compose.foundation.Image(bitmap, "Pairing QR code", Modifier.size(200.dp))
    }
    c.devices.forEach { device ->
        Text("${device.tvName} · ${device.deviceName} · expires ${java.util.Date(device.expiresAtMs)}")
        Button(onClick = { c.revoke(device.id) }) { Text("Disconnect ${device.deviceName}") }
    }
}
