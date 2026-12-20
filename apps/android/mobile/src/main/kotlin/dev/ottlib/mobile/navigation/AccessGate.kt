package dev.ottlib.mobile.navigation

import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.mobile.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.layout.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import dev.ottlib.core.presentation.appContainer

/** Resolve policy before mounting any screen that can expose a previous viewer's data. */
@Composable
internal fun blocked(nav: NavHostController, legacy: Boolean): Boolean {
    val app = appContainer()
    val session by app.catalogSession.collectAsStateWithLifecycle()
    val viewer by app.negotiated.collectAsStateWithLifecycle()
    val checking by app.checkingPolicy.collectAsStateWithLifecycle()
    val selected = viewer
    val bound = session
    val restricted = bound?.restricted == true
    if (!checking && selected != null && selected == app.api.watchViewer() && (bound == null || bound.viewer == selected) &&
        (!restricted || (!legacy && bound?.enabled == true))) return false
    val focus = remember { FocusRequester() }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center,
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally) {
        Text(stringResource(if (restricted) R.string.household_secure else R.string.household_checking))
        Button(onClick = app::refreshMaintenance, modifier = Modifier.focusRequester(focus)) { Text(stringResource(R.string.household_retry)) }
        Button(onClick = {
            nav.navigate(Routes.connect(false)) { popUpTo(nav.graph.id) { inclusive = true } }
        }) { Text(stringResource(R.string.household_reconnect)) }
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    return true
}
