package dev.ottlib.tv.navigation

import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavHostController
import dev.ottlib.core.model.RemoteCommand
import dev.ottlib.core.presentation.AppContainer
import dev.ottlib.core.presentation.catalog.CatalogSession
import kotlinx.coroutines.*

internal class RemoteReceiver {
    var release: (() -> Unit)? = null
    var transport: ((RemoteCommand) -> Unit)? = null
    var search by mutableStateOf<String?>(null)
}

@Composable
internal fun rememberRemote(app: AppContainer, nav: NavHostController, session: CatalogSession?): RemoteReceiver {
    val owner = LocalLifecycleOwner.current
    val remote = remember(session?.scope, session?.viewer) { RemoteReceiver() }
    LaunchedEffect(owner, remote) {
        if (session == null || !session.capabilities.supports("pairing")) return@LaunchedEffect
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (isActive) {
                delay(1100)
                if (app.checkingPolicy.value) continue
                val entry = nav.currentBackStackEntry ?: continue
                val route = entry.destination.route
                if (route in listOf(null, Routes.CONNECT, Routes.PROFILES)) continue
                try {
                    val commands = app.api.catalog.household.receive(session.viewer).commands
                    for (command in commands) {
                        ensureActive()
                        if (app.checkingPolicy.value || nav.currentBackStackEntry != entry || app.catalogSession.value?.scope != session.scope ||
                            session.viewer != app.api.watchViewer() || entry.lifecycle.currentState != Lifecycle.State.RESUMED) break
                        when (command.action) {
                            "choose" -> {
                                val id = command.movieId ?: continue
                                if (route == Routes.PLAYER) (remote.release ?: continue).invoke()
                                app.playbackSequence.clear()
                                nav.navigate(Routes.player(id, false)) {
                                    if (route == Routes.PLAYER) popUpTo(Routes.PLAYER) { inclusive = true }
                                }
                                nav.currentBackStackEntry?.savedStateHandle?.set("directCardStart", true)
                            }
                            "text" -> if (session.enabled || !session.restricted) {
                                if (route == Routes.PLAYER) (remote.release ?: continue).invoke()
                                remote.search = command.text
                                if (route != Routes.SEARCH) nav.navigate(Routes.SEARCH) {
                                    if (route == Routes.PLAYER) popUpTo(Routes.PLAYER) { inclusive = true }
                                }
                            }
                            else -> if (route == Routes.PLAYER) remote.transport?.invoke(command)
                        }
                    }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { delay(3000) }
            }
        }
    }
    return remote
}
