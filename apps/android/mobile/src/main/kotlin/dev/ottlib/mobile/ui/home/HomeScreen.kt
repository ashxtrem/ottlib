package dev.ottlib.mobile.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.data.ProfileState
import dev.ottlib.core.data.canSwitchProfile
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.home.HomeRow
import dev.ottlib.core.presentation.home.HomeViewModel
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.EmptyMessage
import dev.ottlib.mobile.ui.components.ErrorMessage
import dev.ottlib.mobile.ui.components.LibrarySyncAction
import dev.ottlib.mobile.ui.components.LoadingMessage
import dev.ottlib.mobile.ui.components.PosterCard
import dev.ottlib.mobile.ui.components.UpdateBanner
import dev.ottlib.mobile.ui.components.WindowWidth
import dev.ottlib.mobile.ui.components.gutter
import dev.ottlib.mobile.ui.components.posterWidth
import dev.ottlib.mobile.ui.components.windowWidth
import dev.ottlib.mobile.ui.profiles.ProfileChip

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(onOpenMovie: (Long) -> Unit, onPlay: (Long) -> Unit, onSwitchProfile: () -> Unit) {
    val container = appContainer()
    val viewModel = viewModel { HomeViewModel(container.api, container.librarySync, container.hiddenTitles.keys, container.activeViewer) }
    val errors by viewModel.rowErrors.collectAsStateWithLifecycle()
    val state by viewModel.rows.collectAsStateWithLifecycle()
    val hero by viewModel.hero.collectAsStateWithLifecycle()
    val profile by container.profileSession.state.collectAsStateWithLifecycle()
    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose { }
    }
    val width = windowWidth()

    Scaffold(topBar = { TopAppBar(title = { Text("Ottlib", fontWeight = FontWeight.Bold, color = OttlibColors.Accent) }, actions = {
        LibrarySyncAction()
        (profile as? ProfileState.Selected)?.takeIf { it.canSwitchProfile }?.let { ProfileChip(it.profile, onClick = onSwitchProfile) }
    }) }) { padding ->
        Column(Modifier.padding(padding)) {
            UpdateBanner(Modifier.padding(horizontal = width.gutter, vertical = 8.dp))
            if (errors.isNotEmpty()) {
                androidx.compose.material3.OutlinedButton(onClick = viewModel::load, modifier = Modifier.padding(horizontal = 32.dp)) {
                    Text("Retry · " + errors.entries.joinToString { "${it.key} — ${it.value}" }, maxLines = 1)
                }
            }
            when (val current = state) {
                LoadState.Loading -> LoadingMessage()
                is LoadState.Failed -> ErrorMessage(current.message) { viewModel.load() }
                is LoadState.Loaded -> if (current.value.isEmpty()) {
                    if (errors.isEmpty()) EmptyMessage("Your library is empty.\nAdd folders and run a scan from the Ottlib web app.")
                } else {
                    // Opening or playing a title (from a row or the hero) queues the rest of its row; Continue watching queues nothing.
                    val queueFrom = { row: HomeRow -> container.playbackSequence.select(if (row.key == "continue") emptyList() else row.items.map { it.id }, shelf = row.key.removePrefix("shelf-").toLongOrNull()) }
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        hero?.let { featured ->
                            // The row the hero was picked from (Continue, else Unwatched), else any row holding it.
                            val holds = { row: HomeRow -> row.items.any { it.id == featured.item.id } }
                            val heroRow = current.value.firstOrNull { it.key == "continue" && holds(it) }
                                ?: current.value.firstOrNull { it.key == "unwatched" && holds(it) }
                                ?: current.value.firstOrNull(holds)
                            item(key = "hero") {
                                HomeHero(
                                    featured,
                                    width,
                                    onPlay = { if (heroRow != null) queueFrom(heroRow) else container.playbackSequence.select(emptyList(), shelf = null); onPlay(featured.item.id) },
                                    onDetails = { if (heroRow != null) queueFrom(heroRow) else container.playbackSequence.select(emptyList(), shelf = null); onOpenMovie(featured.item.id) },
                                )
                            }
                        }
                        items(current.value, key = { it.key }) { row -> PosterRow(row, width, viewModel) { id -> queueFrom(row); onOpenMovie(id) } }
                    }
                }
            }
        }
    }
}

@Composable
private fun PosterRow(row: HomeRow, width: WindowWidth, viewModel: HomeViewModel, onOpenMovie: (Long) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(row.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = width.gutter))
        LazyRow(contentPadding = PaddingValues(horizontal = width.gutter), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(row.items, key = { it.id }) { item ->
                val wide = row.key == HomeViewModel.CONTINUE_KEY
                val image = if (wide) androidx.compose.runtime.produceState<String?>(null, item.id) {
                    value = viewModel.backdrop(item.id)
                }.value else item.backdropUrl
                PosterCard(item.copy(backdropUrl = image), onClick = { onOpenMovie(item.id) },
                    wide = wide, modifier = Modifier.width(if (wide) 240.dp else width.posterWidth))
            }
        }
    }
}
