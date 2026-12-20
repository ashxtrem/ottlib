package dev.ottlib.tv.ui.compare

import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.background
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.OutlinedButton
import androidx.tv.material3.Surface
import androidx.tv.material3.SurfaceDefaults
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.compare.CompareEvent
import dev.ottlib.core.presentation.compare.CompareViewModel
import dev.ottlib.core.presentation.compare.CopyColumn
import dev.ottlib.core.presentation.compare.CopyComparison
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.ConfirmDialog
import dev.ottlib.tv.ui.components.EmptyMessage
import dev.ottlib.tv.ui.components.ErrorMessage
import dev.ottlib.tv.ui.components.LoadingMessage
import dev.ottlib.tv.ui.components.ScreenPadding
import dev.ottlib.tv.ui.components.tryRequestFocus

/** The copies of one title side by side, with the better picture marked, and a guarded way to delete one. */
@Composable
fun CompareScreen(movieId: Long, onDetails: (Long) -> Unit, onOpenOther: (Long) -> Unit, onBack: () -> Unit) {
    val container = appContainer()
    val viewModel = viewModel(key = "compare-$movieId") { CompareViewModel(container.api, container.continueWatching, container.appScope, movieId) }
    val state by viewModel.comparison.collectAsStateWithLifecycle()
    val deleteError by viewModel.deleteError.collectAsStateWithLifecycle()
    var selected by remember { mutableStateOf<CopyColumn?>(null) }
    val inFlight by viewModel.pendingDelete.collectAsStateWithLifecycle()
    val deleting = inFlight != null
    val pendingDelete = inFlight ?: selected
    androidx.activity.compose.BackHandler(enabled = deleting) { }

    LaunchedEffect(viewModel) {
        viewModel.events.collect { event ->
            selected = null
            when (event) {
                is CompareEvent.OpenOther -> onOpenOther(event.movieId)
                CompareEvent.Close -> onBack()
            }
        }
    }

    val back = remember { FocusRequester() }
    val allowed by container.canMaintain.collectAsStateWithLifecycle()
    LaunchedEffect(allowed, deleteError, deleting) {
        if (!allowed || deleting || deleteError != null) selected = null
    }
    LaunchedEffect(state, pendingDelete, deleteError, allowed) {
        if (pendingDelete == null && deleteError == null) back.tryRequestFocus()
    }
    Column(Modifier.fillMaxSize().padding(top = 24.dp)) {
        OutlinedButton(enabled = !deleting, onClick = onBack, modifier = Modifier.padding(horizontal = ScreenPadding).focusRequester(back)) { Text("Back") }
        Text("Compare copies", style = MaterialTheme.typography.headlineMedium, color = OttlibColors.Foreground, modifier = Modifier.padding(horizontal = ScreenPadding))
        Text(if (allowed) stringResource(dev.ottlib.tv.R.string.browse_comparison_delete) else stringResource(dev.ottlib.tv.R.string.browse_comparison_help), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted, modifier = Modifier.padding(horizontal = ScreenPadding, vertical = 4.dp))
        when (val current = state) {
            LoadState.Loading -> LoadingMessage()
            is LoadState.Failed -> ErrorMessage(current.message, actionLabel = "Back", onAction = onBack)
            is LoadState.Loaded -> if (current.value.columns.size < 2) EmptyMessage("No other copies of this title are in your library.")
            else Copies(current.value, allowed && !deleting, { if (!deleting) onDetails(it) }, onDelete = { selected = it })
        }
    }

    if (allowed || deleting) pendingDelete?.let { copy ->
        ConfirmDialog(
            title = "Delete this copy from disk?",
            message = "This permanently deletes the video file from the server's drive. It does not go to the Recycle Bin and cannot be undone.",
            details = "${copy.fileName}\n${copy.filePath}\nThe other copies stay in your library. Subtitle files beside the video are not touched.",
            confirmLabel = "Delete file permanently",
            busy = deleting,
            onConfirm = { viewModel.delete(copy.movieId) },
            onDismiss = { selected = null },
        )
    }
    deleteError?.let { message ->
        ConfirmDialog(title = "Could not delete", message = message, confirmLabel = "OK", onConfirm = viewModel::dismissError, onDismiss = viewModel::dismissError)
    }
}

@Composable
private fun Copies(comparison: CopyComparison, allowed: Boolean, onDetails: (Long) -> Unit, onDelete: (CopyColumn) -> Unit) {

    LazyRow(
        modifier = Modifier.focusRestorer(),
        contentPadding = PaddingValues(horizontal = ScreenPadding, vertical = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        itemsIndexed(comparison.columns, key = { _, column -> column.movieId }) { index, column ->
            Surface(shape = RoundedCornerShape(12.dp), colors = SurfaceDefaults.colors(containerColor = OttlibColors.Surface)) {
                Column(Modifier.width(360.dp).verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(column.heading, style = MaterialTheme.typography.labelLarge, color = OttlibColors.Accent)
                    if (!column.isCurrent) {
                        OutlinedButton(onClick = { onDetails(column.movieId) }) { Text(stringResource(dev.ottlib.tv.R.string.browse_open_version)) }
                    }
                    if (allowed && comparison.eligible(column.movieId)) {
                        OutlinedButton(onClick = { onDelete(column) }) { Text("Delete this copy…") }
                    } else Text(stringResource(dev.ottlib.tv.R.string.browse_comparison_only), color = OttlibColors.Muted)
                    Text(column.fileName, style = MaterialTheme.typography.titleSmall, color = OttlibColors.Foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    comparison.rows.forEach { row ->
                        val cell = row.cells[index]
                        Column(Modifier.compareCell()) {
                            Text(row.label, style = MaterialTheme.typography.labelSmall, color = OttlibColors.Muted)
                            Text(
                                if (cell.best) "★ ${cell.text}" else cell.text,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = if (cell.best) FontWeight.Bold else FontWeight.Normal,
                                color = if (cell.best) OttlibColors.Success else OttlibColors.Foreground,
                                maxLines = 4,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }

}

@Composable
private fun Modifier.compareCell(): Modifier {
    var focused by remember { mutableStateOf(false) }
    return onFocusChanged { focused = it.isFocused }
        .background(if (focused) OttlibColors.SurfaceRaised else OttlibColors.Surface)
        .border(1.dp, if (focused) OttlibColors.Accent else OttlibColors.Surface)
        .padding(4.dp).focusable()
}
