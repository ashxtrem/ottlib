package dev.ottlib.tv.navigation

import android.app.Activity
import android.widget.Toast
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.catalog.*
import dev.ottlib.core.presentation.ask.canAsk
import dev.ottlib.core.presentation.ask.canConfigureAsk
import dev.ottlib.tv.ui.catalog.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.ottlib.core.data.ProfileState
import dev.ottlib.core.data.current
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.connect.ConnectOutcome
import dev.ottlib.core.presentation.suggestions.SuggestedTitleRoute
import dev.ottlib.core.presentation.sync.SyncOutcomeToasts
import dev.ottlib.tv.ui.components.TopDestination
import dev.ottlib.tv.ui.compare.CompareScreen
import dev.ottlib.tv.ui.connect.ConnectScreen
import dev.ottlib.tv.ui.details.DetailsScreen
import dev.ottlib.tv.ui.hidden.HiddenTitlesScreen
import dev.ottlib.tv.ui.home.HomeScreen
import dev.ottlib.tv.ui.library.FilteredLibraryScreen
import dev.ottlib.tv.ui.library.LibraryScreen
import dev.ottlib.tv.ui.player.PlayerScreen
import dev.ottlib.tv.ui.profiles.ProfilesScreen
import dev.ottlib.tv.ui.search.SearchScreen
import dev.ottlib.tv.ui.settings.SettingsScreen
import dev.ottlib.tv.ui.suggestions.SuggestedTitleScreen
import kotlinx.coroutines.flow.MutableStateFlow

@Composable
fun OttlibNavHost(deepLinkMovieId: MutableStateFlow<dev.ottlib.tv.LaunchTarget?>) {
    val permissions = appContainer()
    androidx.lifecycle.compose.LifecycleResumeEffect(permissions) {
        permissions.refreshMaintenance()
        onPauseOrDispose { permissions.concealProtectedScreens() }
    }
    val nav = rememberNavController()
    SyncOutcomeToasts()
    val container = appContainer()
    val context = LocalContext.current
    // Find in Hashlark reports its outcome once per tap, wherever the viewer is by then.
    LaunchedEffect(container.findLauncher) {
        container.findLauncher.messages.collect { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
    }
    val activeServer by container.connection.activeServer.collectAsStateWithLifecycle()
    val pendingMovieId by deepLinkMovieId.collectAsStateWithLifecycle()

    // A movie link (Watch Next row) opens once a server is connected. On a cold start the Connect screen's own
    // "go Home and clear the back stack" runs after connecting, so the link is opened from onConnected instead.
    val negotiated by container.negotiated.collectAsStateWithLifecycle()
    val destination by nav.currentBackStackEntryAsState()
    LaunchedEffect(pendingMovieId, negotiated, destination) {
        val target = pendingMovieId ?: return@LaunchedEffect
        val viewer = negotiated ?: return@LaunchedEffect
        if (destination?.destination?.route in listOf(null, Routes.CONNECT, Routes.PROFILES)) return@LaunchedEffect
        val scope = container.catalogSession.value?.launchKey
        if (container.catalogSession.value?.protectedMedia == true || target.scope != scope) {
            deepLinkMovieId.value = null
            Toast.makeText(context, "This title belongs to a different server or profile.", Toast.LENGTH_LONG).show()
            return@LaunchedEffect
        }
        val movie = try { container.api.movie(target.movieId, viewer) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { null }
        deepLinkMovieId.value = null
        if (viewer == container.api.watchViewer() && movie != null && !movie.missing && scope == container.catalogSession.value?.launchKey) {
            container.playbackSequence.choose(movie.id, dev.ottlib.core.model.QueueContext("resume"))
            nav.navigate(Routes.details(movie.id))
        } else Toast.makeText(context, "This title is no longer available.", Toast.LENGTH_LONG).show()
    }

    // The picker opens from Switch profile (pushed, so Back returns) or from a 409 PROFILE_REQUIRED on any request
    // (the graph is dropped). Connect routes its own outcome; Unknown (while resolving) is never a reason to move.
    val profileState by container.profileSession.state.collectAsStateWithLifecycle()
    var lastProfileId by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(profileState) {
        profileState.current?.let { lastProfileId = it.id }
        val pick = profileState as? ProfileState.NeedsPick ?: return@LaunchedEffect
        val route = nav.currentDestination?.route
        if (route == null || route == Routes.CONNECT || route == Routes.PROFILES) return@LaunchedEffect
        if (pick.canCancel) nav.navigate(Routes.PROFILES)
        else nav.navigate(Routes.PROFILES) { popUpTo(nav.graph.id) { inclusive = true } }
    }

    val session by container.catalogSession.collectAsStateWithLifecycle()
    val remote = rememberRemote(container, nav, session)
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
    val navigateTop: (TopDestination) -> Unit = { nav.navigateTop(it) }

    dev.ottlib.tv.ui.components.BrowseOptionsProvider(play = { id, fromStart ->
        container.playbackSequence.clear()
        nav.navigate(Routes.player(id, fromStart))
        nav.currentBackStackEntry?.savedStateHandle?.set("directCardStart", true)
    }) {
    NavHost(nav, startDestination = Routes.CONNECT) {
        composable(Routes.CONNECT, arguments = listOf(navArgument("auto") { type = NavType.BoolType; defaultValue = true })) { entry ->
            ConnectScreen(
                autoConnect = entry.arguments?.getBoolean("auto") ?: true,
                onConnected = { outcome ->
                    if (outcome == ConnectOutcome.PickProfile) {
                        nav.navigate(Routes.PROFILES) { popUpTo(nav.graph.id) { inclusive = true } }
                    } else {
                        nav.navigate(Routes.HOME) { popUpTo(nav.graph.id) { inclusive = true } }
                    }
                },
            )
        }
        composable(Routes.PROFILES) {
            val activity = LocalContext.current as? Activity
            ProfilesScreen(
                currentId = lastProfileId,
                // Every screen below the picker belonged to the previous profile: start again from Home.
                onPicked = {
                    nav.navigate(Routes.HOME) { popUpTo(nav.graph.id) { inclusive = true } }
                },
                onCancelled = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) { popUpTo(nav.graph.id) { inclusive = true } } },
                onExit = { activity?.finish() },
            )
        }
        askRoutes(nav, catalogNav)
        composable(Routes.HOME) {
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val vm = viewModel(key = "home-${bound.scope}") { CatalogViewModel(container, bound, "home") }
                CatalogScreen(vm, catalogNav, TopDestination.Home, navigateTop, ask)
            } else HomeScreen(onOpenMovie = openMovie, onNavigate = navigateTop, onAsk = ask)
        }
        composable(Routes.LIBRARY) {
            if (blocked(nav, true)) return@composable
            LibraryScreen(onOpenMovie = openMovie, onNavigate = navigateTop) }
        composable("files") {
            if (blocked(nav, true)) return@composable
            dev.ottlib.tv.ui.library.LibraryGrid(openMovie, null) { dev.ottlib.tv.ui.components.TopNavigation(TopDestination.Library, navigateTop) } }
        composable("movie") {
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val vm = viewModel(key = "movie-${bound.scope}") { CatalogViewModel(container, bound, "movie") }
                CatalogScreen(vm, catalogNav, TopDestination.Movies, navigateTop)
            } else LibraryScreen(onOpenMovie = openMovie, onNavigate = navigateTop)
        }
        composable("series") {
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val vm = viewModel(key = "series-${bound.scope}") { CatalogViewModel(container, bound, "series") }
                CatalogScreen(vm, catalogNav, TopDestination.Series, navigateTop)
            } else LibraryScreen(onOpenMovie = openMovie, onNavigate = navigateTop)
        }
        composable("list") {
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val vm = viewModel(key = "list-${bound.scope}") { CatalogViewModel(container, bound, "list") }
                CatalogScreen(vm, catalogNav, TopDestination.MyList, navigateTop)
            } else LibraryScreen(onOpenMovie = openMovie, onNavigate = navigateTop)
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
        composable(Routes.SEARCH) {
            if (blocked(nav, false)) return@composable
            val bound = session
            if (bound?.enabled == true) {
                val vm = viewModel(key = "search-${bound.scope}") { CatalogViewModel(container, bound, "search") }
                LaunchedEffect(remote.search) {
                    remote.search?.let { vm.change(vm.options.copy(text = it)) }
                    remote.search = null
                }
                CatalogScreen(vm, catalogNav, TopDestination.Search, navigateTop, ask)
            } else SearchScreen(onOpenMovie = openMovie, onNavigate = navigateTop, remoteQuery = remote.search,
                consumed = { remote.search = null }, onAsk = ask)
        }
        composable(Routes.SETTINGS) {
            if (blocked(nav, false)) return@composable
            SettingsScreen(
                onAskSettings = askSettings,
                catalogNav = catalogNav,
                onNavigate = navigateTop,
                onOpenHidden = { nav.navigate(Routes.HIDDEN) },
                onChangeServer = { nav.navigate(Routes.connect(autoConnect = false)) { popUpTo(nav.graph.id) { inclusive = true } } },
            )
        }
        composable(Routes.HIDDEN) {
            if (blocked(nav, true)) return@composable
            HiddenTitlesScreen(onOpenMovie = openMovie) }
        composable(Routes.COMPARE, arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
            if (blocked(nav, true)) return@composable
            CompareScreen(
                onDetails = openMovie,
                movieId = entry.arguments!!.getLong("id"),
                // The viewed copy was deleted: its details page is gone too, so continue on a surviving copy.
                onOpenOther = { id -> nav.navigate(Routes.details(id)) { popUpTo(Routes.DETAILS) { inclusive = true } } },
                onBack = { nav.popBackStack() },
            )
        }
        composable(Routes.DETAILS, arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
            if (blocked(nav, true)) return@composable
            DetailsScreen(
                movieId = entry.arguments!!.getLong("id"),
                onOpenMovie = openMovie,
                onCompare = { nav.navigate(Routes.compare(it)) },
                onOpenActor = { nav.navigate(Routes.filteredByActor(it)) },
                onOpenCollection = { id, name -> nav.navigate(Routes.filteredByCollection(id, name)) },
                onOpenSuggested = catalogNav.suggested,
                onPlay = { id, fromStart ->
                        if (id != entry.arguments!!.getLong("id")) {
                            nav.navigate(Routes.details(id)) { popUpTo(Routes.DETAILS) { inclusive = true } }
                        }
                        nav.navigate(Routes.player(id, fromStart))
                    },
                onBack = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) },
            )
        }
        composable(
            Routes.FILTERED,
            arguments = listOf(
                navArgument("actor") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("collection") { type = NavType.LongType; defaultValue = Routes.NO_COLLECTION },
                navArgument("title") { type = NavType.StringType; defaultValue = "" },
            ),
        ) { entry ->
            if (blocked(nav, true)) return@composable
            val args = entry.arguments!!
            FilteredLibraryScreen(
                actor = args.getString("actor"),
                collectionId = args.getLong("collection").takeIf { it != Routes.NO_COLLECTION },
                title = args.getString("title").orEmpty(),
                onOpenMovie = openMovie,
                onOpenSuggested = catalogNav.suggested,
            )
        }
        composable(
            SuggestedTitleRoute.PATTERN,
            arguments = SuggestedTitleRoute.optionalArguments.map { navArgument(it) { type = NavType.StringType; defaultValue = "" } },
        ) { entry ->
            if (blocked(nav, true)) return@composable
            SuggestedTitleScreen(
                SuggestedTitleRoute.read(entry.arguments!!),
                onOpenActor = { nav.navigate(Routes.filteredByActor(it)) },
                onBack = { if (!nav.popBackStack()) nav.navigate(Routes.HOME) },
            )
        }
        composable(
            Routes.PLAYER,
            arguments = listOf(navArgument("id") { type = NavType.LongType }, navArgument("fromStart") { type = NavType.BoolType; defaultValue = false }),
        ) { entry ->
            if (container.negotiated.collectAsStateWithLifecycle().value == null) {
                LaunchedEffect(Unit) { if (nav.currentBackStackEntry == entry) nav.popBackStack() }
                return@composable
            }
            // A card can open the player directly, even from another title’s recommendations.
            val origin = if (entry.savedStateHandle.get<Boolean>("directCardStart") == true) Routes.PLAYER else Routes.DETAILS
            PlayerScreen(
                remote = remote,
                movieId = entry.arguments!!.getLong("id"),
                fromStart = entry.arguments!!.getBoolean("fromStart"),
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

/** Top-level tabs share one back stack rooted at Home, so Back from any tab returns Home, then exits. */
private fun NavHostController.navigateTop(destination: TopDestination) {
    val route = Routes.of(destination)
    navigate(route) {
        popUpTo(Routes.HOME) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}
