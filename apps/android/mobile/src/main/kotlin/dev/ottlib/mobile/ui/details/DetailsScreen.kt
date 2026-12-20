package dev.ottlib.mobile.ui.details

import android.widget.Toast
import kotlinx.coroutines.launch
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.model.CastMember
import dev.ottlib.core.model.OutsideRating
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.details.CollectionSummary
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.details.DetailsViewModel
import dev.ottlib.core.presentation.details.MissingPart
import dev.ottlib.core.presentation.metadata.MetadataViewModel
import dev.ottlib.core.presentation.openInExternalPlayer
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.ErrorMessage
import dev.ottlib.mobile.ui.components.LoadingMessage
import dev.ottlib.mobile.ui.components.WindowWidth
import dev.ottlib.mobile.ui.components.windowWidth

@Composable
fun DetailsScreen(
    movieId: Long,
    onPlay: (id: Long, fromStart: Boolean) -> Unit,
    onOpenMovie: (Long) -> Unit,
    onOpenActor: (String) -> Unit,
    onOpenCollection: (id: Long, name: String) -> Unit,
    onBack: () -> Unit,
) {
    val container = appContainer()
    val viewModel = viewModel(key = "details-$movieId") { DetailsViewModel(container.api, container.continueWatching, container.appScope, movieId, container.playbackSequence, container.hiddenTitles) }
    val state by viewModel.movie.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val nextMovie by viewModel.nextMovie.collectAsStateWithLifecycle()
    val hidden by viewModel.hidden.collectAsStateWithLifecycle()
    val recommendations by viewModel.recommendations.collectAsStateWithLifecycle()
    val logoUrl by viewModel.logoUrl.collectAsStateWithLifecycle()
    val ratings by viewModel.ratings.collectAsStateWithLifecycle()
    val castMembers by viewModel.castMembers.collectAsStateWithLifecycle()
    val collection by viewModel.collection.collectAsStateWithLifecycle()
    val handoff by container.findLauncher.available.collectAsStateWithLifecycle()
    val canMaintain by container.canMaintain.collectAsStateWithLifecycle()
    val findAvailable = handoff && canMaintain
    val context = LocalContext.current
    val handoffScope = androidx.compose.runtime.rememberCoroutineScope()
    val viewer by container.negotiated.collectAsStateWithLifecycle()
    val policy by container.catalogSession.collectAsStateWithLifecycle()
    val external = viewer?.takeUnless { policy?.protectedMedia == true }
    var menuOpen by rememberSaveable(movieId) { mutableStateOf(false) }
    var metadataOpen by rememberSaveable(movieId) { mutableStateOf(false) }
    LifecycleResumeEffect(viewModel) {
        viewModel.onResume()
        onPauseOrDispose { }
    }

    Box(Modifier.fillMaxSize().background(OttlibColors.Canvas)) {
        when (val current = state) {
            LoadState.Loading -> LoadingMessage()
            is LoadState.Failed -> ErrorMessage(current.message, actionLabel = "Back", onAction = onBack)
            is LoadState.Loaded -> {
                val actions = DetailsActions(
                    onPlay = { fromStart -> onPlay(movieId, fromStart) },
                    nextMovie = nextMovie,
                    onPlayNext = { nextMovie?.let { onPlay(it.id, false) } },
                    onToggleWatched = viewModel::toggleWatched,
                    recommendations = recommendations,
                    onOpenMovie = onOpenMovie,
                    onClearProgress = viewModel::clearProgress,
                    onManageMetadata = if (canMaintain) ({ metadataOpen = true }) else null,
                    onPlayElsewhere = if (external == null) null else {
                        handoffScope.launch {
                            val active = external ?: return@launch
                            if (!container.mayHandoff(active)) return@launch
                            val url = viewModel.streamUrl(active)
                            if (!container.mayHandoff(active)) return@launch
                            if (url == null || !openInExternalPlayer(context, url, current.value.title)) Toast.makeText(context, dev.ottlib.mobile.R.string.household_no_player, Toast.LENGTH_LONG).show()
                        }
                    },
                    extras = DetailsExtras(logoUrl, ratings, castMembers, collection),
                    onOpenActor = onOpenActor,
                    onOpenCollection = onOpenCollection,
                    findAvailable = findAvailable,
                    onFind = { container.findLauncher.find(current.value.title, current.value.year, current.value.imdbId) },
                    onFindMissing = { part -> container.findLauncher.find(part.title, part.year) },
                )
                val imageUrl = container.api.resolve(current.value.backdropUrl ?: current.value.posterUrl)
                val posterUrl = container.api.resolve(current.value.posterUrl)
                // Two panes once the window is wide enough (unfolded, or phone landscape); one scrolling column otherwise.
                if (windowWidth() == WindowWidth.Compact) CompactDetails(current.value, imageUrl, posterUrl, busy, actions)
                else WideDetails(current.value, imageUrl, posterUrl, busy, actions)
                Box(Modifier.align(Alignment.TopEnd).safeDrawingPadding().padding(8.dp)) {
                    IconButton(onClick = { menuOpen = true }) { Icon(Icons.Filled.MoreVert, contentDescription = "More options") }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        if (canMaintain) DropdownMenuItem(text = { Text("Metadata") }, onClick = { menuOpen = false; metadataOpen = true })
                        val isShow = current.value.showKey != null
                        DropdownMenuItem(
                            text = { Text(if (hidden) (if (isShow) "Unhide show" else "Unhide") else (if (isShow) "Hide show on this device" else "Hide on this device")) },
                            onClick = {
                                menuOpen = false
                                viewModel.toggleHidden()
                                Toast.makeText(context, if (hidden) "Visible again" else "Hidden on this device", Toast.LENGTH_SHORT).show()
                            },
                        )
                    }
                }
                if (metadataOpen && canMaintain) {
                    val editor = viewModel(key = "metadata-$movieId") { MetadataViewModel(container.api, container.metadataRefresh, current.value) }
                    MetadataSheet(current.value, editor, onDismiss = { metadataOpen = false })
                }
            }
        }
        IconButton(
            onClick = onBack,
            modifier = Modifier.align(Alignment.TopStart).safeDrawingPadding().padding(8.dp).background(OttlibColors.Canvas.copy(alpha = 0.6f), CircleShape),
        ) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
        }
    }
}

/** What the details buttons do; the screen wires these to the ViewModel. */
class DetailsActions(
    val onPlay: (fromStart: Boolean) -> Unit,
    val nextMovie: dev.ottlib.core.model.Movie?,
    val onPlayNext: () -> Unit,
    val onToggleWatched: () -> Unit,
    val onClearProgress: () -> Unit,
    val onManageMetadata: (() -> Unit)?,
    val onPlayElsewhere: (() -> Unit)?,
    val recommendations: List<dev.ottlib.core.presentation.details.RecommendedPoster>,
    val onOpenMovie: (Long) -> Unit,
    val extras: DetailsExtras = DetailsExtras(),
    val onOpenActor: (String) -> Unit = {},
    val onOpenCollection: (id: Long, name: String) -> Unit = { _, _ -> },
    /** True when the server hands searches to Hashlark: shows "Find in Hashlark" and the missing-part cards. */
    val findAvailable: Boolean = false,
    val onFind: () -> Unit = {},
    val onFindMissing: (MissingPart) -> Unit = {},
)

/** The richer title data shown when the server has it: logo art, outside ratings, cast photos and the collection. */
data class DetailsExtras(
    val logoUrl: String? = null,
    val ratings: List<OutsideRating> = emptyList(),
    val castMembers: List<CastMember> = emptyList(),
    val collection: CollectionSummary? = null,
)
