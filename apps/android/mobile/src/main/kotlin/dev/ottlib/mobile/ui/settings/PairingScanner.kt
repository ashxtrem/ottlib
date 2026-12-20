package dev.ottlib.mobile.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.catalog.CatalogSession

/** Keep the invitation in memory only. A different session cannot claim a pending scan. */
internal class PairingScanState : ViewModel() {
    private var owner: CatalogSession? = null
    private var payload by mutableStateOf<String?>(null)

    fun begin(session: CatalogSession) {
        payload = null
        owner = session
    }

    fun receive(result: String?, current: CatalogSession?) {
        if (result == null || !matches(current)) clear() else payload = result
    }

    private fun matches(session: CatalogSession?) = session != null &&
        session.viewer == owner?.viewer && session.scope == owner?.scope && session.capabilities.supports("pairing")

    fun pending(session: CatalogSession) = payload != null && matches(session)

    fun take(session: CatalogSession): String? {
        val result = payload.takeIf { matches(session) }
        clear()
        return result
    }

    fun changed(session: CatalogSession?) {
        if (!matches(session)) clear()
    }

    private fun clear() {
        owner = null
        payload = null
    }
}

internal class PairingScanner(val state: PairingScanState, val launch: (CatalogSession) -> Unit)

/** Register against the activity, outside the settings destination and its access gate. */
@Composable
internal fun rememberPairingScanner(session: CatalogSession?): PairingScanner {
    val app = appContainer()
    val state = viewModel<PairingScanState>()
    LaunchedEffect(session?.viewer, session?.scope) { state.changed(session) }
    val launcher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val current = app.catalogSession.value?.takeIf { it.viewer == app.api.watchViewer() }
        state.receive(result.contents, current)
    }
    return PairingScanner(state) { viewer ->
        state.begin(viewer)
        launcher.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false))
    }
}
