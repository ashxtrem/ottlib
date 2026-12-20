package dev.ottlib.mobile.navigation

import android.widget.Toast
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

@Composable
fun OttlibNavHost() {
    val permissions = appContainer()
    androidx.lifecycle.compose.LifecycleResumeEffect(permissions) {
        permissions.refreshMaintenance()
        onPauseOrDispose { }
    }
    val nav = rememberNavController()
    SyncOutcomeToasts()
    FindMessageToasts()
    val entry by nav.currentBackStackEntryAsState()
    val current = TopLevel.entries.firstOrNull { it.route == entry?.destination?.route }
    // Follows the window, not the device: a bottom bar on the Fold's cover screen, a rail when unfolded.
    val layoutType = if (current == null) NavigationSuiteType.None else NavigationSuiteScaffoldDefaults.calculateFromAdaptiveInfo(currentWindowAdaptiveInfo())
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
            TopLevel.entries.forEach { destination ->
                item(
                    selected = destination == current,
                    onClick = { if (destination != current) nav.navigateTop(destination) },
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
            composable(Routes.PROFILES_MANAGE) { ProfileManageScreen(onBack = { nav.popBackStack() }) }
            composable(Routes.HOME) { HomeScreen(onOpenMovie = openMovie, onPlay = { nav.navigate(Routes.player(it, fromStart = false)) }, onSwitchProfile = switchProfile) }
            composable(Routes.LIBRARY) { LibraryScreen(onOpenMovie = openMovie) }
            composable(
                Routes.FILTERED,
                arguments = listOf(
                    navArgument("actor") { type = NavType.StringType; nullable = true; defaultValue = null },
                    navArgument("collection") { type = NavType.LongType; defaultValue = -1L },
                    navArgument("title") { type = NavType.StringType; defaultValue = "Library" },
                ),
            ) { backStackEntry ->
                val args = backStackEntry.arguments!!
                FilteredLibraryScreen(
                    actor = args.getString("actor"),
                    collectionId = args.getLong("collection").takeIf { it > 0 },
                    title = args.getString("title") ?: "Library",
                    onOpenMovie = openMovie,
                    onBack = { nav.popBackStack() },
                )
            }
            composable(Routes.SEARCH) { SearchScreen(onOpenMovie = openMovie) }
            composable(Routes.SETTINGS) {
                SettingsScreen(
                    onOpenHidden = { nav.navigate(Routes.HIDDEN) },
                    onChangeServer = { nav.navigate(Routes.connect(autoConnect = false)) { popUpTo(nav.graph.id) { inclusive = true } } },
                    onSwitchProfile = switchProfile,
                    onManageProfiles = { nav.navigate(Routes.PROFILES_MANAGE) },
                )
            }
            composable(Routes.HIDDEN) { HiddenTitlesScreen(onOpenMovie = openMovie, onBack = { nav.popBackStack() }) }
            composable(Routes.DETAILS, arguments = listOf(navArgument("id") { type = NavType.LongType })) { backStackEntry ->
                DetailsScreen(
                    movieId = backStackEntry.arguments!!.getLong("id"),
                    onOpenMovie = openMovie,
                    onOpenActor = { nav.navigate(Routes.actor(it)) },
                    onOpenCollection = { id, name -> nav.navigate(Routes.collection(id, name)) },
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
                PlayerScreen(
                    movieId = backStackEntry.arguments!!.getLong("id"),
                    fromStart = backStackEntry.arguments!!.getBoolean("fromStart"),
                    onExit = { nav.popBackStack() },
                    onNext = { id ->
                        nav.navigate(Routes.details(id)) { popUpTo(Routes.DETAILS) { inclusive = true } }
                        nav.navigate(Routes.player(id, false))
                    },
                    onDetails = { id -> nav.navigate(Routes.details(id)) { popUpTo(Routes.DETAILS) { inclusive = true } } },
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
