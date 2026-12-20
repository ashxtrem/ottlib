package dev.ottlib.tv.ui.components

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.*
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun CardActions(item: PosterItem, details: () -> Unit, play: (Long, Boolean) -> Unit, dismiss: () -> Unit) {
    val app = appContainer()
    val viewer = remember { app.api.watchViewer() }
    val scope = rememberCoroutineScope()
    val first = remember { FocusRequester() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun update(remove: Boolean) {
        if (busy || viewer == null || viewer != app.api.watchViewer()) return
        busy = true
        scope.launch {
            try {
                if (remove) app.api.clearProgress(item.id, viewer) else app.api.setWatched(item.id, !item.watched, viewer)
                if (viewer == app.api.watchViewer() && (remove || !item.watched)) {
                    app.appScope.launch { if (viewer == app.api.watchViewer()) app.continueWatching.remove(item.id) }
                }
                dismiss()
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) { error = failure.userMessage() }
            finally { busy = false }
        }
    }

    Dialog(onDismissRequest = { if (!busy) dismiss() }) {
        Surface(colors = SurfaceDefaults.colors(containerColor = OttlibColors.Surface)) {
            Column(Modifier.width(430.dp).verticalScroll(rememberScrollState()).padding(28.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(item.title, style = MaterialTheme.typography.titleLarge)
                Button(onClick = { dismiss(); details() }, enabled = !busy, modifier = Modifier.focusRequester(first)) { Text(stringResource(dev.ottlib.tv.R.string.browse_details)) }
                if (!item.missing) {
                    OutlinedButton(onClick = { dismiss(); play(item.id, false) }, enabled = !busy) {
                        Text(if ((item.resumePositionMs ?: 0L) > 0) stringResource(dev.ottlib.tv.R.string.browse_resume) else stringResource(dev.ottlib.tv.R.string.browse_play))
                    }
                    if ((item.resumePositionMs ?: 0L) > 0) {
                        OutlinedButton(onClick = { dismiss(); play(item.id, true) }, enabled = !busy) { Text(stringResource(dev.ottlib.tv.R.string.browse_start_over)) }
                        OutlinedButton(onClick = { update(true) }, enabled = !busy) { Text(stringResource(dev.ottlib.tv.R.string.browse_remove_continue)) }
                    }
                }
                OutlinedButton(onClick = { update(false) }, enabled = !busy) {
                    Text(if (item.watched) stringResource(dev.ottlib.tv.R.string.browse_mark_unwatched) else stringResource(dev.ottlib.tv.R.string.browse_mark_watched))
                }
                error?.let { Text(it, color = OttlibColors.Error) }
            }
        }
        LaunchedEffect(Unit) { first.tryRequestFocus() }
    }
}
