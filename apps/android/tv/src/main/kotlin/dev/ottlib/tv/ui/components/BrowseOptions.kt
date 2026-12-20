package dev.ottlib.tv.ui.components

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ottlib.core.presentation.appContainer

class BrowseOptions(private val store: android.content.SharedPreferences) {
    var cinematic by mutableStateOf(store.getBoolean("cinematic", false))
        private set
    var large by mutableStateOf(store.getBoolean("large", false))
        private set
    var reduced by mutableStateOf(store.getBoolean("reduced", false))
        private set

    fun changeArt() { cinematic = !cinematic; store.edit().putBoolean("cinematic", cinematic).apply() }
    fun changeSize() { large = !large; store.edit().putBoolean("large", large).apply() }
    fun changeMotion() { reduced = !reduced; store.edit().putBoolean("reduced", reduced).apply() }
}

val LocalBrowse = compositionLocalOf<BrowseOptions> { error("Missing browse options") }
val LocalCardPlay = compositionLocalOf<(Long, Boolean) -> Unit> { { _, _ -> } }

@Composable
fun BrowseOptionsProvider(play: (Long, Boolean) -> Unit, content: @Composable () -> Unit) {
    val server by appContainer().connection.activeServer.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val options = remember(server) { BrowseOptions(context.getSharedPreferences("browse-${server.toString().hashCode()}", 0)) }
    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalBrowse provides options,
        LocalCardPlay provides play,
        LocalDensity provides Density(density.density, if (options.large) maxOf(density.fontScale, 1.2f) else density.fontScale),
        content = content,
    )
}
