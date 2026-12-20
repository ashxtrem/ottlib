package dev.ottlib.core.presentation.connect

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.data.ConnectResult
import dev.ottlib.core.data.ConnectionManager
import dev.ottlib.core.data.ProfileSession
import dev.ottlib.core.discovery.DiscoveredServer
import dev.ottlib.core.discovery.ServerDiscovery
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.HttpUrl

data class ConnectUiState(
    val wakeHost: String? = null,
    val waking: Boolean = false,
    val connecting: String? = null,
    val error: String? = null,
    val connected: Boolean = false,
    /** True while trying the saved server on launch; the picker is hidden until that fails. */
    val restoring: Boolean = false,
    /** `host:port` of a server waiting for its access PIN; the screen shows PIN entry instead of the picker. */
    val pinFor: String? = null,
    /** Set with [connected]: Home, or the profile picker when the server needs a profile picked first. */
    val outcome: ConnectOutcome? = null,
)

class ConnectViewModel(
    private val connection: ConnectionManager,
    private val profiles: ProfileSession,
    discovery: ServerDiscovery,
    autoConnect: Boolean,
    private val app: dev.ottlib.core.presentation.AppContainer,
) : ViewModel() {
    private val state = MutableStateFlow(ConnectUiState(restoring = autoConnect))
    val uiState: StateFlow<ConnectUiState> = state.asStateFlow()
    private var attempt: Job? = null
    private var pinServer: HttpUrl? = null

    val servers: StateFlow<List<DiscoveredServer>> = discovery.servers()
        .catch { emit(emptyList()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    init {
        viewModelScope.launch {
            val url = connection.savedServer() ?: return@launch
            if (runCatching { app.wake.read(url) }.getOrNull() != null) state.update { it.copy(wakeHost = url.host) }
        }
        if (autoConnect) viewModelScope.launch {
            val saved = connection.savedServer()
            if (saved == null) state.update { it.copy(restoring = false) } else connect(saved, silent = true)
        }
    }

    fun wake() {
        if (state.value.waking) {
            attempt?.cancel()
            state.update { it.copy(waking = false) }
            return
        }
        attempt?.cancel()
        attempt = viewModelScope.launch {
            state.update { it.copy(waking = true, error = null) }
            try {
                val url = checkNotNull(connection.savedServer())
                check(url.host == state.value.wakeHost)
                app.wake.send(url)
                val reached = kotlinx.coroutines.withTimeoutOrNull(30_000L) {
                    var ready = false
                    while (!ready) {
                        kotlinx.coroutines.delay(2000L)
                        try { app.api.serverInfo(url); ready = true }
                        catch (_: java.io.IOException) { }
                    }
                    true
                }
                if (reached == true) connect(url, false)
                else state.update { it.copy(error = "Server did not respond in 30 seconds. Turn it on and connect manually.") }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { state.update { it.copy(error = "Could not wake server. Turn it on and connect manually.") } }
            finally { state.update { it.copy(waking = false) } }
        }
    }

    fun connect(server: DiscoveredServer) {
        ConnectionManager.parse(server.url)?.let { connect(it, silent = false) }
    }

    fun connectTo(address: String) {
        val url = ConnectionManager.parse(address)
        if (url == null) state.update { it.copy(error = "“$address” is not a valid address. Try 192.168.1.20 or 192.168.1.20:8081.") }
        else connect(url, silent = false)
    }

    fun submitPin(pin: String) {
        val url = pinServer ?: return
        if (pin.isNotBlank()) run(url, silent = false) { connection.signIn(url, pin.trim()) }
    }

    /** Back to the server picker. */
    fun cancelPin() {
        attempt?.cancel()
        pinServer = null
        state.update { it.copy(pinFor = null, connecting = null, error = null) }
    }

    private fun connect(url: HttpUrl, silent: Boolean) = run(url, silent) { connection.connect(url) }

    private fun run(url: HttpUrl, silent: Boolean, action: suspend () -> ConnectResult) {
        attempt?.cancel()
        attempt = viewModelScope.launch {
            state.update { it.copy(connecting = "${url.host}:${url.port}", error = null) }
            when (val result = action()) {
                is ConnectResult.Connected -> {
                    val profile = try { profiles.resolve() } catch (error: CancellationException) { throw error } catch (error: Exception) {
                        state.update { it.copy(connecting = null, restoring = false, error = error.message ?: "Couldn't load the server's profiles.") }
                        return@launch
                    }
                    state.update { it.copy(connecting = null, connected = true, pinFor = null, outcome = connectOutcome(profile)) }
                }
                is ConnectResult.PinRequired -> {
                    pinServer = result.url
                    state.update { it.copy(connecting = null, restoring = false, pinFor = "${url.host}:${url.port}", error = result.message) }
                }
                is ConnectResult.Incompatible -> state.update { it.copy(connecting = null, restoring = false, error = result.message) }
                is ConnectResult.Unreachable -> state.update {
                    it.copy(
                        connecting = null,
                        restoring = false,
                        error = if (silent) "Couldn't reach your Ottlib server at ${url.host}:${url.port}. Pick a server or enter its address." else result.message,
                    )
                }
            }
        }
    }
}
