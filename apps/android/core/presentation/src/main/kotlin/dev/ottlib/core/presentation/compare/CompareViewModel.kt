package dev.ottlib.core.presentation.compare

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.ContinueWatchingPublisher
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch

/** What the screen should do after a copy was deleted. */
sealed interface CompareEvent {
    /** The copy being viewed was deleted: carry on with a copy that still exists. */
    data class OpenOther(val movieId: Long) : CompareEvent

    /** No other copies are left to compare. */
    data object Close : CompareEvent
}

class CompareViewModel(
    private val api: OttlibApi,
    private val continueWatching: ContinueWatchingPublisher,
    private val appScope: CoroutineScope,
    val movieId: Long,
) : ViewModel() {
    private val viewer = api.watchViewer()
    private var loading: kotlinx.coroutines.Job? = null
    private val state = MutableStateFlow<LoadState<CopyComparison>>(LoadState.Loading)
    val comparison: StateFlow<LoadState<CopyComparison>> = state.asStateFlow()
    private val pending = MutableStateFlow<CopyColumn?>(null)
    val pendingDelete = pending.asStateFlow()
    private val working = MutableStateFlow(false)
    val deleting: StateFlow<Boolean> = working.asStateFlow()
    private val failure = MutableStateFlow<String?>(null)
    /** The server's reason a delete was refused or failed, until dismissed. */
    val deleteError: StateFlow<String?> = failure.asStateFlow()
    private val outcomes = Channel<CompareEvent>(Channel.BUFFERED)
    val events = outcomes.receiveAsFlow()

    init { load() }

    fun load() {
        loading?.cancel()
        state.value = LoadState.Loading
        loading = viewModelScope.launch {
            state.value = try {
                val bound = checkNotNull(viewer)
                val current = api.movie(movieId, bound)
                val details = api.comparison(movieId, bound)
                check(bound == api.watchViewer())
                LoadState.Loaded(compareCopies(current, details.movies.distinctBy { it.id }.filterNot { it.id == movieId })
                    .copy(deletableIds = details.deletableIds.toSet()))
            } catch (error: CancellationException) { throw error } catch (error: Exception) { LoadState.Failed(error.userMessage()) }
        }
    }

    fun dismissError() { failure.value = null }

    /** Permanently deletes [copyId]'s file on the server; the server refuses to delete the only copy. */
    fun delete(copyId: Long) {
        val bound = viewer ?: return
        val comparison = (state.value as? LoadState.Loaded)?.value ?: return
        if (working.value || bound != api.watchViewer() || !comparison.eligible(copyId)) return
        pending.value = comparison.columns.first { it.movieId == copyId }
        working.value = true
        viewModelScope.launch {
            try {
                check(api.maintenanceStatus(bound).canMaintain) { "Open OttLib on the server PC to manage files." }
                check(copyId in api.comparison(movieId, bound).deletableIds) { "This version is now comparison only." }
                val survivor = api.deleteConfirmedCopy(copyId, bound).survivorId
                if (bound != api.watchViewer()) return@launch
                appScope.launch { if (bound == api.watchViewer()) continueWatching.remove(copyId) }
                check(survivor > 0 && survivor != copyId) { "The server did not identify a surviving copy." }
                when {
                    copyId == movieId -> outcomes.send(CompareEvent.OpenOther(survivor))
                    comparison.columns.size == 2 -> outcomes.send(CompareEvent.Close)
                    else -> load()
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure.value = error.userMessage()
                load()
            } finally {
                pending.value = null
                working.value = false
            }
        }
    }
}
