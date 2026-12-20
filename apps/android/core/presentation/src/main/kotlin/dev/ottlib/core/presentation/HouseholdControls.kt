package dev.ottlib.core.presentation

import androidx.compose.runtime.*
import dev.ottlib.core.model.*
import dev.ottlib.core.presentation.catalog.CatalogSession
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.LocalDate
import java.time.ZoneId

class HouseholdControls(private val app: AppContainer, private val session: CatalogSession, private val scope: CoroutineScope) {
    private val api = app.api.catalog.household
    private val viewer = session.viewer
    val pairing = session.capabilities.supports("pairing")
    val historyEnabled = session.capabilities.supports("history")
    var invitation by mutableStateOf<Invitation?>(null)
    var devices by mutableStateOf(emptyList<RemoteDevice>())
    var history by mutableStateOf<History?>(null)
    var offset by mutableIntStateOf(0)
    var message by mutableStateOf("")
    var mac by mutableStateOf("")
    var busy by mutableStateOf(false)
    private var range: Pair<Long?, Long?> = null to null

    private fun task(block: suspend () -> Unit) {
        if (busy || session.scope != app.catalogSession.value?.scope) return
        busy = true
        message = ""
        scope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { message = "Request failed. Check the details, profile and server connection." }
            finally { busy = false }
        }
    }

    suspend fun refreshDevices() {
        if (pairing) devices = api.devices(viewer).devices
    }

    suspend fun loadWake() { mac = app.wake.read(viewer.origin).orEmpty() }
    fun saveWake(value: String) = task {
        check(viewer == app.api.watchViewer())
        app.wake.save(viewer.origin, value.trim())
        mac = value.trim()
        message = if (mac.isBlank()) "Wake disabled" else "Saved. Use Wake on the connection screen."
    }

    fun invite(name: String) = task {
        invitation = null
        invitation = api.invite(viewer, name.trim())
    }
    fun confirm(name: String, code: String, device: String) = task {
        api.confirm(viewer, name.trim(), code.trim(), device.trim())
        refreshDevices()
        message = "Connected to $name"
    }

    fun qr(value: Invitation) = Json.encodeToString(value)
    fun readQr(value: String): Invitation? = runCatching {
        Json.decodeFromString<Invitation>(value).also {
            require(it.tvName.length in 1..60 && it.code.length == 32 && it.expiresAtMs > System.currentTimeMillis())
        }
    }.getOrNull()

    fun revoke(id: String) = task { api.revoke(viewer, id); refreshDevices() }
    fun send(id: String, command: RemoteCommand) = task { api.send(viewer, id, command) }

    fun page(start: Int = 0, from: String? = null, to: String? = null) = task {
        fun day(input: String?, end: Boolean): Long? = input?.takeIf { it.isNotBlank() }?.let {
            LocalDate.parse(it).plusDays(if (end) 1L else 0L).atStartOfDay(ZoneId.systemDefault())
                .toInstant().toEpochMilli() - if (end) 1L else 0L
        }
        val dates = if (from != null || to != null) day(from, false) to day(to, true) else range
        history = api.history(viewer, start, dates.first, dates.second)
        offset = start
        range = dates
    }

    fun clear() = task {
        api.clear(viewer)
        history = null
        message = "History cleared. Watched status and My List are unchanged."
    }
}
