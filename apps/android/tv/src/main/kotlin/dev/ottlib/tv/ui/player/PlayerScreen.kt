package dev.ottlib.tv.ui.player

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
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.openInExternalPlayer
import dev.ottlib.core.presentation.player.AutoPlayState
import dev.ottlib.core.presentation.player.PlayerUiState
import dev.ottlib.core.presentation.player.PlayerViewModel
import dev.ottlib.core.presentation.player.message
import dev.ottlib.tv.ui.components.ErrorMessage
import dev.ottlib.tv.ui.components.LoadingMessage

@Composable
internal fun PlayerScreen(remote: dev.ottlib.tv.navigation.RemoteReceiver, movieId: Long, fromStart: Boolean, onExit: () -> Unit, onNext: (Long) -> Unit, onDetails: (Long) -> Unit) {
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
                dev.ottlib.tv.ui.catalog.EpisodePicker(series, movieId, { id ->
                    viewModel.releasePlayback()
                    onNext(id)
                }, close)
            }
            picker
        }
    }
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    androidx.lifecycle.compose.LifecycleResumeEffect(remote, state) {
        val ready = state as? PlayerUiState.Ready
        remote.release = viewModel::releasePlayback
        remote.transport = { command ->
            when (command.action) {
                "play" -> ready?.player?.play()
                "pause" -> ready?.player?.pause()
                "stop" -> { viewModel.releasePlayback(); onExit() }
                "seek" -> ready?.player?.let { player ->
                    command.positionMs?.takeIf { it in 0L..player.duration }?.let { player.seekTo(it) }
                }
                else -> Unit
            }
        }
        onPauseOrDispose { remote.transport = null; remote.release = null }
    }
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val nextMovie by viewModel.nextMovie.collectAsStateWithLifecycle()
    val completionError by viewModel.completionError.collectAsStateWithLifecycle()
    val nextWarning by viewModel.nextWarning.collectAsStateWithLifecycle()
    val pictureMode by viewModel.pictureMode.collectAsStateWithLifecycle()
    val pictureArea by viewModel.pictureArea.collectAsStateWithLifecycle()
    val autoPlay by viewModel.autoPlay.collectAsStateWithLifecycle()
    val startCover by viewModel.startCover.collectAsStateWithLifecycle()
    val firstFrameShown by viewModel.firstFrameShown.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val notice by viewModel.notice.collectAsStateWithLifecycle()
    LaunchedEffect(notice) { notice?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() } }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (state is PlayerUiState.Ready) container.recovery.retry(manual = false) }
    val openExternally = {
        val url = viewModel.streamUrl.takeIf { container.api.watchViewer()?.let(container::mayHandoff) == true }
        if (url != null && openInExternalPlayer(context, url, viewModel.title)) onExit()
        else Toast.makeText(context, if (session?.protectedMedia == true) dev.ottlib.tv.R.string.household_protected else dev.ottlib.tv.R.string.household_no_player, Toast.LENGTH_LONG).show()
    }

    // Outside the Ended branch so it fires during playback; the player stays paused with its controls up on return.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.pauseForBackground() }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        when (val current = state) {
            is PlayerUiState.Pending -> {
                val focus = androidx.compose.runtime.remember { androidx.compose.ui.focus.FocusRequester() }
                androidx.compose.foundation.layout.Column(Modifier.align(androidx.compose.ui.Alignment.Center)) {
                    androidx.tv.material3.Text(current.message, color = Color.White)
                    androidx.tv.material3.Button(onClick = { viewModel.recover(false) }, modifier = Modifier.focusRequester(focus)) { androidx.tv.material3.Text("Retry") }
                    if (current.canDiscard) androidx.tv.material3.Button(onClick = { viewModel.recover(true) }) { androidx.tv.material3.Text("Discard pending save") }
                    androidx.tv.material3.Button(onClick = onExit) { androidx.tv.material3.Text("Back") }
                }
                LaunchedEffect(Unit) { focus.requestFocus() }
            }
            PlayerUiState.Loading -> {
                StartCoverImage(startCover)
                LoadingMessage("Starting playback…")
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
            is PlayerUiState.Ready -> ReadyPlayer(
                // Ready comes before the first frame: the cover stays over the surface until a frame is drawn.
                cover = startCover.takeUnless { firstFrameShown },
            ) { PlayerSurface(
                player = current.player,
                title = current.title,
                controls = current.controls,
                controller = current.controller,
                onExternal = openExternally,
                captions = viewModel.captions.collectAsStateWithLifecycle().value,
                burnedIn = viewModel.burnedIn.collectAsStateWithLifecycle().value,
                onStyle = viewModel::changeCaptions,
                pictureMode = pictureMode,
                pictureArea = pictureArea,
                keysEnabled = problem == null,
                onPictureModeChosen = viewModel::choosePictureMode,
                onPictureHintSeen = viewModel::pictureHintSeen,
                subtitles = viewModel.subtitles,
                onFindSubtitles = viewModel::findSubtitles,
                credits = viewModel.credits,
                markers = viewModel.markers.collectAsStateWithLifecycle().value,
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
            ) }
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
