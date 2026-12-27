package dev.ottlib.mobile.navigation

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.ask.*
import dev.ottlib.core.presentation.catalog.CatalogNavigation
import dev.ottlib.mobile.ui.ask.AskScreen
import dev.ottlib.mobile.ui.ask.AskSettingsScreen
import dev.ottlib.mobile.ui.ask.rememberAskVoice

/** An Ask destination holds only a route name. Its questions and results live in the entry ViewModel. */
internal fun NavGraphBuilder.askRoutes(nav: NavHostController, catalog: CatalogNavigation) {
    composable(Routes.ASK) { entry ->
        val voice = rememberAskVoice()
        if (blocked(nav, true)) return@composable
        val app = appContainer()
        val session by app.catalogSession.collectAsStateWithLifecycle()
        val bound = session
        val vm = if (bound != null && bound.canAsk) viewModel { AskViewModel(app.askAccess(bound)) } else null
        if (vm == null || vm.invalid || vm.session.viewer != bound?.viewer || vm.session.scope != bound.scope) {
            LaunchedEffect(entry) { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
            return@composable
        }
        AskScreen(vm, onOpen = { app.openAskPick(vm, catalog, it) },
            onSettings = { nav.navigate(Routes.ASK_SETTINGS) { launchSingleTop = true } },
            onBack = { nav.popBackStack() }, recognizer = voice)
    }
    composable(Routes.ASK_SETTINGS) { entry ->
        if (blocked(nav, true)) return@composable
        val app = appContainer()
        val session by app.catalogSession.collectAsStateWithLifecycle()
        val maintenance by app.canMaintain.collectAsStateWithLifecycle()
        val bound = session
        if (bound == null || !bound.canAsk && !bound.canConfigureAsk) {
            LaunchedEffect(entry) { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
            return@composable
        }
        val owner = bound.canConfigureAsk && maintenance
        val vm = viewModel(key = "ask-settings-${bound.launchKey}-${bound.canAsk}-$owner") {
            AskSettingsViewModel(app.askAccess(bound, settings = true), owner)
        }
        if (vm.invalid) {
            LaunchedEffect(entry) { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
        } else AskSettingsScreen(vm) { nav.popBackStack() }
    }
}
