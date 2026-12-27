package dev.ottlib.mobile.navigation

import android.widget.Toast
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.ask.canAsk
import dev.ottlib.core.presentation.ask.canConfigureAsk
import dev.ottlib.mobile.ui.catalog.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.adaptive.currentWindowAdaptiveInfo
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffold
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffoldDefaults
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteType
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.connect.ConnectOutcome
import dev.ottlib.core.presentation.suggestions.SuggestedTitleRoute
import dev.ottlib.core.presentation.sync.SyncOutcomeToasts
import dev.ottlib.mobile.ui.profiles.ProfileManageScreen
import dev.ottlib.mobile.ui.profiles.ProfilesScreen
import dev.ottlib.mobile.ui.connect.ConnectScreen
import dev.ottlib.mobile.ui.details.DetailsScreen
import dev.ottlib.mobile.ui.hidden.HiddenTitlesScreen
import dev.ottlib.mobile.ui.home.HomeScreen
import dev.ottlib.mobile.ui.library.FilteredLibraryScreen
import dev.ottlib.mobile.ui.library.LibraryScreen
import dev.ottlib.mobile.ui.player.PlayerScreen
import dev.ottlib.mobile.ui.search.SearchScreen
import dev.ottlib.mobile.ui.settings.SettingsScreen
import dev.ottlib.mobile.ui.suggestions.SuggestedTitleScreen

@Composable
fun OttlibNavHost() {
    val container = appContainer()
    val nav = rememberNavController()
    // The player remains visible while paused in PiP. Conceal it only once the activity stops.
    androidx.lifecycle.compose.LifecycleStartEffect(container) {
        onStopOrDispose { container.concealProtectedScreens() }
    }
    androidx.lifecycle.compose.LifecycleResumeEffect(container) {
        container.refreshMaintenance()
        onPauseOrDispose {
            if (nav.currentDestination?.route != Routes.PLAYER) container.concealProtectedScreens()
        }
    }
    SyncOutcomeToasts()
    FindMessageToasts()
    val entry by nav.currentBackStackEntryAsState()
    val current = TopLevel.entries.firstOrNull { it.route == entry?.destination?.route }
    // Follows the window, not the device: a bottom bar on the Fold's cover screen, a rail when unfolded.
    val asking = entry?.destination?.route in setOf(Routes.ASK, Routes.ASK_SETTINGS)
    val layoutType = if (current == null && !asking) NavigationSuiteType.None
        else NavigationSuiteScaffoldDefaults.calculateFromAdaptiveInfo(currentWindowAdaptiveInfo())
    val session by container.catalogSession.collectAsStateWithLifecycle()
    val scanner = dev.ottlib.mobile.ui.settings.rememberPairingScanner(session)
    val grouped = session?.enabled == true
    val maintain by container.canMaintain.collectAsStateWithLifecycle()
    val ask: (() -> Unit)? = if (session.canAsk) {
        { nav.navigate(Routes.ASK) { launchSingleTop = true } }
    } else null
    val askSettings: (() -> Unit)? = if (session.canAsk || (session.canConfigureAsk && maintain)) {
        { nav.navigate(Routes.ASK_SETTINGS) { launchSingleTop = true } }
    } else null
    val catalogNav = CatalogNavigation(
        open = { item, row ->
            val type = if (item.kind == "series") "show" else "title"
            nav.navigate("browse/$type/${android.net.Uri.encode(item.key)}/${android.net.Uri.encode(row ?: "-")}")
        },
        file = { nav.navigate(Routes.details(it)) },
        play = { id, restart ->
            nav.navigate(Routes.player(id, restart))
            nav.currentBackStackEntry?.savedStateHandle?.set("directCardStart", true)
        },
        files = { nav.navigate("files") },
        suggested = { nav.navigate(SuggestedTitleRoute.of(it)) },
    )
    val openMovie: (Long) -> Unit = { nav.navigate(Routes.details(it)) }
    val profileSession = appContainer().profileSession
    // Keeps the profile in use until a new pick; Back on the picker cancels and returns here.
    val switchProfile: () -> Unit = {
        profileSession.switch()
        nav.navigate(Routes.PROFILES) { launchSingleTop = true }
    }
    ProfileRequiredEffect(nav)

    NavigationSuiteScaffold(
        layoutType = layoutType,
        navigationSuiteItems = {
            TopLevel.entries.filter { grouped || it != TopLevel.MyList }.forEach { destination ->
                item(
                    selected = destination == current,
                    onClick = {
                        if (asking) {
                            // Do not put a private Ask entry in a tab's saved back stack.
                            if (nav.currentDestination?.route == Routes.ASK_SETTINGS) nav.popBackStack()
                            if (nav.currentDestination?.route == Routes.ASK) nav.popBackStack()
                        }
                        if (destination.route != nav.currentDestination?.route) nav.navigateTop(destination)
                    },
                    icon = { Icon(destination.icon, contentDescription = null) },
                    label = { Text(destination.label) },
                )
            }
        },
    ) {
        NavHost(nav, startDestination = Routes.CONNECT) {
            composable(Routes.CONNECT, arguments = listOf(navArgument("auto") { type = NavType.BoolType; defaultValue = true })) { backStackEntry ->
                ConnectScreen(
                    autoConnect = backStackEntry.arguments?.getBoolean("auto") ?: true,
                    onConnected = { outcome ->
                        val next = if (outcome == ConnectOutcome.PickProfile) Routes.PROFILES else Routes.HOME
                        nav.navigate(next) { popUpTo(nav.graph.id) { inclusive = true } }
                    },
                )
            }
            composable(Routes.PROFILES) {
                ProfilesScreen(
                    onPicked = { nav.navigate(Routes.HOME) { popUpTo(nav.graph.id) { inclusive = true } } },
                    onCancelled = { nav.popBackStack() },
                )
            }
            composable(Routes.PROFILES_MANAGE) {
                if (blocked(nav, true)) return@composable
                ProfileManageScreen(onBack = { nav.popBackStack() }) }
            askRoutes(nav, catalogNav)
            composable(Routes.HOME) {
                if (blocked(nav, false)) return@composable
                val bound = session
                if (bound?.enabled == true) {
                    val vm = viewModel(key = "home-${bound.scope}") { CatalogViewModel(container, bound, "home") }
                    CatalogScreen(vm, catalogNav, ask)
                } else HomeScreen(onOpenMovie = openMovie, onPlay = { nav.navigate(Routes.player(it, fromStart = false)) },
                    onSwitchProfile = switchProfile, onAsk = ask)
            }
            composable(Routes.LIBRARY) {
                if (blocked(nav, false)) return@composable
                val bound = session
                if (bound?.enabled == true) {
                    val vm = viewModel(key = "movie-${bound.scope}") { CatalogViewModel(container, bound, "movie") }
                    CatalogScreen(vm, catalogNav)
                } else LibraryScreen(onOpenMovie = openMovie)
            }
            composable("files") {
                if (blocked(nav, true)) return@composable
                LibraryScreen(openMovie, onBack = { nav.popBackStack() }) }
            composable("list") {
                if (blocked(nav, false)) return@composable
                val bound = session
                if (bound?.enabled == true) {
                    val vm = viewModel(key = "list-${bound.scope}") { CatalogViewModel(container, bound, "list") }
                    CatalogScreen(vm, catalogNav)
                } else LibraryScreen(onOpenMovie = openMovie)
            }
        composable("browse/{type}/{key}/{row}") { destination ->
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val args = destination.arguments!!
                val key = args.getString("key")!!
                val vm = viewModel(key = "detail-${bound.scope}-$key") {
                    CatalogViewModel(container, bound, args.getString("type")!!, key)
                }
                TitleScreen(vm, args.getString("row"), catalogNav) { nav.popBackStack() }
            } else {
                LaunchedEffect(Unit) { nav.popBackStack() }
            }
        }
            composable(
                Routes.FILTERED,
                arguments = listOf(
                    navArgument("actor") { type = NavType.StringType; nullable = true; defaultValue = null },
                    navArgument("collection") { type = NavType.LongType; defaultValue = -1L },
                    navArgument("title") { type = NavType.StringType; defaultValue = "Library" },
                ),
            ) { backStackEntry ->
                if (blocked(nav, true)) return@composable
                val args = backStackEntry.arguments!!
                FilteredLibraryScreen(
                    actor = args.getString("actor"),
                    collectionId = args.getLong("collection").takeIf { it > 0 },
                    title = args.getString("title") ?: "Library",
                    onOpenMovie = openMovie,
                    onOpenSuggested = catalogNav.suggested,
                    onBack = { nav.popBackStack() },
                )
            }
            composable(
                SuggestedTitleRoute.PATTERN,
                arguments = SuggestedTitleRoute.optionalArguments.map { navArgument(it) { type = NavType.StringType; defaultValue = "" } },
            ) { backStackEntry ->
                if (blocked(nav, true)) return@composable
                SuggestedTitleScreen(
                    SuggestedTitleRoute.read(backStackEntry.arguments!!),
                    onOpenActor = { nav.navigate(Routes.actor(it)) },
                    onBack = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) },
                )
            }
            composable(Routes.SEARCH) {
                if (blocked(nav, false)) return@composable
                val bound = session
                if (bound?.enabled == true) {
                    val vm = viewModel(key = "search-${bound.scope}") { CatalogViewModel(container, bound, "search") }
                    CatalogScreen(vm, catalogNav, ask)
                } else SearchScreen(onOpenMovie = openMovie, onAsk = ask)
            }
            composable(Routes.SETTINGS) {
                if (blocked(nav, false)) return@composable
                SettingsScreen(
                    onAskSettings = askSettings,
                    scanner = scanner,
                    catalogNav = catalogNav,
                    onOpenHidden = { nav.navigate(Routes.HIDDEN) },
                    onChangeServer = { nav.navigate(Routes.connect(autoConnect = false)) { popUpTo(nav.graph.id) { inclusive = true } } },
                    onSwitchProfile = switchProfile,
                    onManageProfiles = { nav.navigate(Routes.PROFILES_MANAGE) },
                )
            }
            composable(Routes.HIDDEN) {
                if (blocked(nav, true)) return@composable
                HiddenTitlesScreen(onOpenMovie = openMovie, onBack = { nav.popBackStack() }) }
            composable(Routes.DETAILS, arguments = listOf(navArgument("id") { type = NavType.LongType })) { backStackEntry ->
                if (blocked(nav, true)) return@composable
                DetailsScreen(
                    movieId = backStackEntry.arguments!!.getLong("id"),
                    onOpenMovie = openMovie,
                    onOpenActor = { nav.navigate(Routes.actor(it)) },
                    onOpenCollection = { id, name -> nav.navigate(Routes.collection(id, name)) },
                    onOpenSuggested = catalogNav.suggested,
                    onPlay = { id, fromStart ->
                        if (id != backStackEntry.arguments!!.getLong("id")) {
                            nav.navigate(Routes.details(id)) { popUpTo(Routes.DETAILS) { inclusive = true } }
                        }
                        nav.navigate(Routes.player(id, fromStart))
                    },
                    onBack = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) },
                )
            }
            composable(
                Routes.PLAYER,
                arguments = listOf(navArgument("id") { type = NavType.LongType }, navArgument("fromStart") { type = NavType.BoolType; defaultValue = false }),
            ) { backStackEntry ->
                if (container.negotiated.collectAsStateWithLifecycle().value == null) {
                    LaunchedEffect(Unit) { if (nav.currentBackStackEntry == backStackEntry) nav.popBackStack() }
                    return@composable
                }
                val origin = if (backStackEntry.savedStateHandle.get<Boolean>("directCardStart") == true) Routes.PLAYER else Routes.DETAILS
                PlayerScreen(
                    movieId = backStackEntry.arguments!!.getLong("id"),
                    fromStart = backStackEntry.arguments!!.getBoolean("fromStart"),
                    onExit = { nav.popBackStack() },
                    onNext = { id ->
                        if (origin == Routes.PLAYER) {
                            nav.navigate(Routes.player(id, false)) { popUpTo(Routes.PLAYER) { inclusive = true } }
                            nav.currentBackStackEntry?.savedStateHandle?.set("directCardStart", true)
                        } else {
                            nav.navigate(Routes.details(id)) { popUpTo(origin) { inclusive = true } }
                            nav.navigate(Routes.player(id, false))
                        }
                    },
                    onDetails = { id -> nav.navigate(Routes.details(id)) { popUpTo(origin) { inclusive = true } } },
                )
            }
        }
    }
}

/** How a Hashlark hand-off ended (sent, not installed, failed), shown wherever the viewer is when the answer arrives. */
@Composable
private fun FindMessageToasts() {
    val finder = appContainer().findLauncher
    val context = LocalContext.current
    LaunchedEffect(finder) {
        finder.messages.collect { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
    }
}

/** Top-level tabs share one back stack rooted at Home, so Back from any tab returns Home, then exits. */
private fun NavHostController.navigateTop(destination: TopLevel) {
    navigate(destination.route) {
        popUpTo(Routes.HOME) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}
