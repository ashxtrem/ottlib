package dev.ottlib.mobile.ui.player

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.openInExternalPlayer
import dev.ottlib.core.presentation.player.AutoPlayState
import dev.ottlib.core.presentation.player.PlayerUiState
import dev.ottlib.core.presentation.player.PlayerViewModel
import dev.ottlib.core.presentation.player.message
import dev.ottlib.mobile.ui.components.ErrorMessage
import dev.ottlib.mobile.ui.components.LoadingMessage

@Composable
fun PlayerScreen(movieId: Long, fromStart: Boolean, onExit: () -> Unit, onNext: (Long) -> Unit, onDetails: (Long) -> Unit) {
    val container = appContainer()
    val viewModel = viewModel(key = "player-$movieId-$fromStart") {
        PlayerViewModel(container.api, container.playerFactory(container.api.watchViewer()), container.playbackPreferences, container.pictureModes, container.trackChoices, container.progressPublisher, container.appScope, movieId, fromStart, container.playbackSequence, container.autoPlayStreak, container.recovery, container.catalogSession.value, container.hiddenTitles, container.playbackAccess)
    }
    val invalidated by viewModel.invalidated.collectAsStateWithLifecycle()
    if (invalidated) {
        LaunchedEffect(viewModel) { onExit() }
        return
    }
    val session by container.catalogSession.collectAsStateWithLifecycle()
    val checking by container.checkingPolicy.collectAsStateWithLifecycle()
    if (checking && session?.protectedMedia == true) {
        LaunchedEffect(viewModel) { viewModel.pauseForBackground() }
        return
    }
    val episodes: (@Composable (() -> Unit) -> Unit)? = viewModel.seriesKey?.let { key ->
        session?.takeIf { it.enabled }?.let { bound ->
            val picker: @Composable (() -> Unit) -> Unit = { close ->
                val series = androidx.lifecycle.viewmodel.compose.viewModel(key = "episodes-$key-${bound.scope}") {
                    dev.ottlib.core.presentation.catalog.CatalogViewModel(container, bound, "show", key, viewModel.playingSeason, viewModel.seasonId, viewModel.playingEpisode)
                }
                LaunchedEffect(Unit) { viewModel.pauseForBackground() }
                dev.ottlib.mobile.ui.catalog.EpisodePicker(series, movieId, { id ->
                    viewModel.releasePlayback()
                    onNext(id)
                }, close)
            }
            picker
        }
    }
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val nextMovie by viewModel.nextMovie.collectAsStateWithLifecycle()
    val completionError by viewModel.completionError.collectAsStateWithLifecycle()
    val nextWarning by viewModel.nextWarning.collectAsStateWithLifecycle()
    val pictureMode by viewModel.pictureMode.collectAsStateWithLifecycle()
    val pictureArea by viewModel.pictureArea.collectAsStateWithLifecycle()
    val autoPlay by viewModel.autoPlay.collectAsStateWithLifecycle()
    val startCover by viewModel.startCover.collectAsStateWithLifecycle()
    val firstFrameShown by viewModel.firstFrameShown.collectAsStateWithLifecycle()
    // State turns Ready before the first frame, so the cover outlives Loading and goes once a frame is up.
    val cover = startCover.takeUnless { firstFrameShown }
    val context = LocalContext.current
    val inPictureInPicture = rememberInPictureInPicture()
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(inPictureInPicture, session?.scope, lifecycleOwner) {
        if (!inPictureInPicture || session?.protectedMedia != true) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (isActive) {
                // A failed check or a policy change invalidates the existing player through playbackAccess.
                container.refreshMaintenance()
                delay(30_000L)
            }
        }
    }
    val notice by viewModel.notice.collectAsStateWithLifecycle()
    LaunchedEffect(notice) { notice?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() } }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (state is PlayerUiState.Ready) container.recovery.retry(manual = false) }
    val openExternally = {
        val url = viewModel.streamUrl.takeIf { container.api.watchViewer()?.let(container::mayHandoff) == true }
        if (url != null && openInExternalPlayer(context, url, viewModel.title)) onExit()
        else Toast.makeText(context, if (session?.protectedMedia == true) dev.ottlib.mobile.R.string.household_protected else dev.ottlib.mobile.R.string.household_no_player, Toast.LENGTH_LONG).show()
    }

    FullscreenEffect(inPictureInPicture)

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        when (val current = state) {
            is PlayerUiState.Pending -> {
                val focus = androidx.compose.runtime.remember { androidx.compose.ui.focus.FocusRequester() }
                androidx.compose.foundation.layout.Column(Modifier.align(androidx.compose.ui.Alignment.Center)) {
                    androidx.compose.material3.Text(current.message, color = Color.White)
                    androidx.compose.material3.Button(onClick = { viewModel.recover(false) }, modifier = Modifier.focusRequester(focus)) { androidx.compose.material3.Text("Retry") }
                    if (current.canDiscard) androidx.compose.material3.Button(onClick = { viewModel.recover(true) }) { androidx.compose.material3.Text("Discard pending save") }
                    androidx.compose.material3.Button(onClick = onExit) { androidx.compose.material3.Text("Back") }
                }
                LaunchedEffect(Unit) { focus.requestFocus() }
            }
            PlayerUiState.Loading -> {
                StartCoverImage(cover)
                if (cover?.imageUrl != null) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)))
                LoadingMessage(text = cover?.title?.let { "$it\nStarting playback…" } ?: "Starting playback…")
            }
            is PlayerUiState.Failed -> ErrorMessage(current.message, actionLabel = "Back", onAction = onExit)
            PlayerUiState.Ended -> {
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.cancelAutoPlay() }
                val hidden by container.hiddenTitles.keys.collectAsStateWithLifecycle(initialValue = null)
                val related by androidx.compose.runtime.produceState(
                    emptyList<dev.ottlib.core.model.Recommendation>(), nextMovie, hidden,
                ) {
                    val excluded = hidden
                    value = if (nextMovie == null && excluded != null) viewModel.related(excluded) else emptyList()
                }
                PlaybackEnded(
                    related = related,
                    next = nextMovie,
                    posterUrl = container.api.resolve(nextMovie?.posterUrl),
                    warning = nextWarning,
                    error = completionError,
                    autoPlay = autoPlay,
                    onRetry = viewModel::saveCompletion,
                    onCancelAutoPlay = viewModel::cancelAutoPlay,
                    onPlay = { id -> if (viewModel.advance(id)) { viewModel.releasePlayback(); onNext(id) } },
                    onDetails = { id -> viewModel.releasePlayback(); onDetails(id) },
                    onClose = { viewModel.releasePlayback(); onExit() },
                )
            }
            is PlayerUiState.Ready -> {
                MediaSessionEffect(current.player)
                // Stopped means no longer visible at all (screen off, app switched without picture-in-picture, or the
                // picture-in-picture window closed): pause rather than play to an empty room.
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) { current.player.pause() }
                PlayerSurface(
                    player = current.player,
                    title = current.title,
                    controls = current.controls,
                    pictureMode = pictureMode,
                    pictureArea = pictureArea,
                    inPictureInPicture = inPictureInPicture,
                    onExit = onExit,
                    onPictureModeChosen = viewModel::choosePictureMode,
                    onSessionPictureMode = viewModel::usePictureModeForSession,
                    onPictureHintSeen = viewModel::pictureHintSeen,
                    onPlayElsewhere = openExternally,
                    subtitles = viewModel.subtitles,
                    onFindSubtitles = viewModel::findSubtitles,
                    credits = viewModel.credits,
                    upNext = nextMovie?.let { autoPlay.message(it) },
                    onSkipCredits = {
                        // Marks the title watched, then plays the next title or leaves the player (a failed save stays here).
                        viewModel.skipCredits { nextId ->
                            viewModel.releasePlayback()
                            if (nextId != null) { if (viewModel.advance(nextId)) onNext(nextId) } else onExit()
                        }
                    },
                    episodes = episodes,
                framePreview = viewModel::framePreviewUrl,
                    startCover = cover,
                )
            }
        }
        val ready = state as? PlayerUiState.Ready
        if (ready != null && problem == null && !inPictureInPicture) {
            MarkerButton(ready.player, viewModel.markers.collectAsStateWithLifecycle().value,
                Modifier.align(androidx.compose.ui.Alignment.BottomEnd))
        }
    }

    // Collected only while the screen is started, so the next title never begins behind another app.
    LaunchedEffect(autoPlay) {
        (autoPlay as? AutoPlayState.Due)?.let { if (viewModel.advance(it.movieId)) { viewModel.releasePlayback(); onNext(it.movieId) } }
    }

    problem?.let { shown ->
        ProblemDialog(
            problem = shown,
            onContinue = { viewModel.dismissProblem(resume = true) },
            onRetry = viewModel::retry,
            onPlayViaServer = viewModel::playViaServer,
            onExternal = openExternally,
            onExit = onExit,
        )
    }
}
