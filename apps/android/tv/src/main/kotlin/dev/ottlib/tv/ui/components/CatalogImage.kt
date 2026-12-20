package dev.ottlib.tv.ui.components

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import coil3.compose.AsyncImage
import coil3.compose.LocalPlatformContext
import coil3.network.HttpException
import coil3.request.ImageRequest
import coil3.request.crossfade
import dev.ottlib.core.presentation.appContainer
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

internal fun artworkDelay(status: Int, retryAfter: String?, attempt: Int): Long? {
    if (status != 503 || attempt !in 0..2) return null
    val seconds = retryAfter?.toLongOrNull() ?: 1L
    if (seconds > 10) return null
    return maxOf(1L shl attempt, seconds) * 1000L
}

/** Only failed requests observe the viewport. Cached adjacent rows wait until they are on screen. */
@Composable
internal fun CatalogImage(url: String, modifier: Modifier, fallback: String?, visible: () -> Boolean) {
    val app = appContainer()
    val context = LocalPlatformContext.current
    val owner = LocalLifecycleOwner.current
    val currentVisible by rememberUpdatedState(visible)
    key(url, fallback) {
        val session = remember { app.catalogSession.value }
        var attempt by remember { mutableIntStateOf(0) }
        var wait by remember { mutableStateOf<Long?>(null) }
        val source = if (attempt == 3) fallback ?: url else url
        val request = remember(context, source) { ImageRequest.Builder(context).data(source).crossfade(false).build() }
        key(attempt) {
            AsyncImage(model = request, contentDescription = null, modifier = modifier, contentScale = ContentScale.Crop,
                onError = { state ->
                    val response = (state.result.throwable as? HttpException)?.response
                    if (response != null) wait = artworkDelay(response.code, response.headers["Retry-After"], attempt)
                })
        }
        wait?.let { millis ->
            LaunchedEffect(millis, owner) {
                owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    snapshotFlow { currentVisible() }.collectLatest { shown ->
                        if (shown) {
                            delay(millis + kotlin.random.Random.nextLong(250))
                            if (currentVisible() && session != null && session.scope == app.catalogSession.value?.scope &&
                                session.viewer == app.api.watchViewer()) {
                                wait = null
                                attempt++
                            }
                        }
                    }
                }
            }
        }
    }
}
