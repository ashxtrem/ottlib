package dev.ottlib.core.presentation.suggestions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.appContainer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Loads the titles the library lacks for one [source]; a failure (or an older server) just leaves the list empty. */
class SuggestionsViewModel(api: OttlibApi, source: SuggestionSource) : ViewModel() {
    private val state = MutableStateFlow<List<SuggestedTitle>>(emptyList())
    val items: StateFlow<List<SuggestedTitle>> = state.asStateFlow()

    init {
        viewModelScope.launch {
            try {
                val found = when (source) {
                    is SuggestionSource.Title -> api.titleSuggestions(source.movieId)
                    is SuggestionSource.Person -> api.personSuggestions(source.name)
                }
                state.value = found.map { it.toSuggestedTitle(api::resolve) }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) { /* stays empty */ }
        }
    }
}

/** Suggestions for [source]; empty for a restricted profile, which the server refuses them. */
@Composable
fun rememberSuggestions(source: SuggestionSource?): List<SuggestedTitle> {
    val container = appContainer()
    val session by container.catalogSession.collectAsStateWithLifecycle()
    if (source == null || session?.restricted == true) return emptyList()
    val viewModel = viewModel(key = "suggestions-$source") { SuggestionsViewModel(container.api, source) }
    val items by viewModel.items.collectAsStateWithLifecycle()
    return items
}

/** Sends a title straight to Hashlark, without opening its details; null while this device can't. */
@Composable
fun rememberQuickFind(): ((SuggestedTitle) -> Unit)? {
    val container = appContainer()
    val handoff by container.findLauncher.available.collectAsStateWithLifecycle()
    val canMaintain by container.canMaintain.collectAsStateWithLifecycle()
    return if (handoff && canMaintain) ({ container.findLauncher.find(it) }) else null
}
