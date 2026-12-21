package dev.ottlib.tv.ui.player

import android.view.View
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import androidx.tv.material3.Button
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ottlib.core.presentation.player.CreditsController
import dev.ottlib.core.presentation.player.SubtitleSearchController
import dev.ottlib.tv.ui.components.tryRequestFocus
import dev.ottlib.core.model.PictureArea
import dev.ottlib.core.model.PictureMode
import dev.ottlib.core.player.PictureModeController
import dev.ottlib.core.player.ExoScrubTarget
import dev.ottlib.core.player.ScrubController
import dev.ottlib.core.player.SeekAccumulator
import dev.ottlib.core.presentation.player.PlayerControls
import dev.ottlib.tv.InterceptKeys
import kotlinx.coroutines.delay

/** The video, Media3's controls, remote shortcuts, and the overlays drawn on top (seek hints, credits, panels). */
@OptIn(UnstableApi::class)
@Composable
fun PlayerSurface(
    player: ExoPlayer,
    title: String,
    controls: PlayerControls,
    controller: dev.ottlib.core.player.PlaybackController,
    onExternal: () -> Unit,
    captions: dev.ottlib.core.data.CaptionStyle,
    burnedIn: Boolean,
    onStyle: (dev.ottlib.core.data.CaptionStyle) -> Unit,
    episodes: (@Composable (() -> Unit) -> Unit)? = null,
    pictureMode: PictureMode,
    pictureArea: PictureArea?,
    keysEnabled: Boolean,
    onPictureModeChosen: (PictureMode, Boolean) -> Unit,
    onPictureHintSeen: () -> Unit,
    subtitles: SubtitleSearchController,
    onFindSubtitles: () -> Unit,
    credits: CreditsController,
    markers: List<dev.ottlib.core.model.Marker>,
    /** The up-next countdown's message while it runs during playback (it started at the credits). */
    upNext: String?,
    onSkipCredits: () -> Unit,
    /** A preview frame URL near a position (direct play and "Play via server"); null only from an older server without frames. */
    framePreview: (Long) -> String?,
) {
    var playerView by remember { mutableStateOf<PlayerView?>(null) }
    var picture by remember { mutableStateOf<PictureModeController?>(null) }
    MatchDisplay(player, controls.matchRate && keysEnabled)
    if (dev.ottlib.tv.ProjectorPlayback.isGp520) ProjectorMenu()
    val unified = controls.unified
    val focus = remember { ControlFocus() }
    var menu by remember { mutableStateOf<Menu?>(null) }
    var controlsVisible by remember { mutableStateOf(false) }
    var panelOpen by remember { mutableStateOf(false) }
    var subtitlesOpen by remember { mutableStateOf(false) }
    var creditsOpen by remember { mutableStateOf(false) }
    val subtitleFocus = remember { FocusRequester() }
    val creditsFocus = remember { FocusRequester() }
    val creditsState by credits.state.collectAsStateWithLifecycle()
    var markerFocused by remember { mutableStateOf(false) }
    var pillFocused by remember { mutableStateOf(false) }
    val childOpen = panelOpen || subtitlesOpen || creditsOpen
    val anyPanelOpen = childOpen || menu != null
    var scrubState by remember { mutableStateOf<ScrubState?>(null) }
    val pillVisible = (creditsState.showSkip || (creditsState.counting && upNext != null)) && !anyPanelOpen && scrubState == null
    val subtitleState by subtitles.uiState.collectAsStateWithLifecycle()
    var hint by remember { mutableStateOf<SeekHint?>(null) }
    var showPictureHint by remember { mutableStateOf(controls.showPictureHint) }

    var frame by remember { mutableStateOf<String?>(null) }
    val frameUrl by rememberUpdatedState(framePreview)

    val seeker = remember(player, controls) {
        val scrub = ScrubController(ExoScrubTarget(player), frameUrl = { frameUrl(it) }, onFrame = { frame = it })
        RemoteSeeker(
            player, SeekAccumulator(controls.skipBackMs, controls.skipForwardMs), scrub,
            hasFrames = { frameUrl(0) != null },
            onHint = { hint = it },
            onScrubState = { scrubState = it },
            onScrubbing = { active ->
                credits.scrubbing(active)
                // Pausing would bring the controls up over the scrub bar.
                if (!unified) playerView?.controllerAutoShow = !active
                if (active) {
                    hint = null
                    if (unified) controlsVisible = false else playerView?.hideController()
                }
            },
            onClosed = { fromTimeline ->
                frame = null
                // Opened from the timeline: the controls come back with focus where it was.
                if (fromTimeline && unified) controlsVisible = true
                else if (fromTimeline) playerView?.run {
                    showController()
                    post { findViewById<View>(androidx.media3.ui.R.id.exo_progress)?.requestFocus() }
                }
            },
        )
    }
    val remoteKeys = remember(player, seeker) {
        RemoteKeys(player, seeker) {
            playerView?.run {
                if (!unified) hideController()
                clearFocus() // release focus held by the video view or a control button, so the panel can take it
            }
            panelOpen = true
        }
    }
    DisposableEffect(seeker) { onDispose { seeker.release() } }
    // The app leaving the foreground mid-scrub cancels it: the target was never confirmed.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { seeker.stop() }

    InterceptKeys { event ->
        val view = playerView ?: return@InterceptKeys false
        // An open scrub takes every key (OK must not press a focused credits pill, Back must not leave the player).
        if (seeker.scrubOpen) return@InterceptKeys remoteKeys.handle(event, view, enabled = keysEnabled && !anyPanelOpen)
        if ((pillFocused || markerFocused) && !controlsVisible && keysEnabled && !anyPanelOpen) {
            // OK presses the pill; D-pad directions fall through to the player (seek, or show the controls with focus on them).
            if (event.keyCode !in PILL_PASS_THROUGH_KEYS) return@InterceptKeys false
            view.requestFocus()
        }
        if (unified) {
            if (controlsVisible && event.action == android.view.KeyEvent.ACTION_DOWN) focus.interaction++
            remoteKeys.handle(event, view, keysEnabled && !anyPanelOpen, controlsVisible, focus.timeline,
                show = { focus.current = Control.Play; controlsVisible = true },
                hide = { controlsVisible = false })
        } else remoteKeys.handle(event, view, enabled = keysEnabled && !anyPanelOpen)
    }
    BackHandler(enabled = controlsVisible && !anyPanelOpen) { if (unified) controlsVisible = false else playerView?.hideController() }
    // Back dismisses the pill once for this title (on the countdown it means "Watch credits").
    BackHandler(enabled = pillVisible && !controlsVisible) { if (creditsState.counting) credits.watchCredits() else credits.dismiss() }
    // When the pill goes (skipped, dismissed, credits over), focus returns to the player surface.
    var pillWasVisible by remember { mutableStateOf(false) }
    LaunchedEffect(pillVisible) {
        if (!pillVisible) pillFocused = false
        if (pillWasVisible && !pillVisible && !controlsVisible && !anyPanelOpen) playerView?.requestFocus()
        pillWasVisible = pillVisible
    }
    // The pill is hidden under a panel, so its countdown must not run (and navigate away) unseen.
    // So is it under the scrub bar.
    val holdCredits = anyPanelOpen || scrubState != null
    LaunchedEffect(holdCredits) { credits.hold(holdCredits) }
    LaunchedEffect(picture, pictureMode, pictureArea) {
        picture?.setPictureArea(pictureArea)
        picture?.apply(pictureMode)
    }

    Box(Modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                PlayerView(context).apply {
                    useController = !unified
                    this.player = player
                    controllerShowTimeoutMs = 4_000
                    setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
                    setShowSubtitleButton(true)
                    setShowNextButton(false)
                    setShowPreviousButton(false)
                    keepScreenOn = true
                    isFocusable = !unified
                    if (!unified) setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { visibility -> controlsVisible = visibility == View.VISIBLE })
                    playerView = this
                    picture = PictureModeController(this, player)
                    if (!unified) post { requestFocus() }
                }
            },
            onRelease = { view ->
                picture?.release()
                picture = null
                view.player = null
                playerView = null
            },
        )
        if (unified) {
            LaunchedEffect(playerView, captions, burnedIn) {
                if (!burnedIn) playerView?.subtitleView?.apply {
                    setApplyEmbeddedStyles(false)
                    setFractionalTextSize(.0533f * captions.size / 100f)
                    setBottomPaddingFraction(captions.lift / 100f)
                    setStyle(androidx.media3.ui.CaptionStyleCompat(
                        android.graphics.Color.WHITE,
                        if (captions.background) android.graphics.Color.BLACK else android.graphics.Color.TRANSPARENT,
                        android.graphics.Color.TRANSPARENT, androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                        android.graphics.Color.BLACK, null,
                    ))
                }
            }
            if (controlsVisible && !childOpen && scrubState == null && keysEnabled) {
                UnifiedControls(listOfNotNull(title, controls.episode).joinToString("  ·  "), controller, focus, menu,
                    onMenu = { menu = it },
                    onPicture = { panelOpen = true },
                    onDownload = { onFindSubtitles(); subtitlesOpen = true },
                    onCredits = { creditsOpen = true },
                    onExternal = onExternal,
                    onHide = { controlsVisible = false },
                    captions = captions, burnedIn = burnedIn, onStyle = onStyle, episodes = episodes)
            }
        }
        AnimatedVisibility(visible = !unified && controlsVisible, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.align(Alignment.TopStart)) {
            Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, color = Color.White, modifier = Modifier.padding(40.dp))
        }
        if (!unified && controlsVisible && !anyPanelOpen) {
            val holdControls = Modifier.onFocusChanged { playerView?.controllerShowTimeoutMs = if (it.isFocused) 0 else 4_000 }
            Row(Modifier.align(Alignment.TopEnd).padding(40.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(onClick = { playerView?.clearFocus(); creditsOpen = true }, modifier = Modifier.focusRequester(creditsFocus).then(holdControls)) { Text("Credits") }
                Button(onClick = { playerView?.clearFocus(); onFindSubtitles(); subtitlesOpen = true },
                    modifier = Modifier.focusRequester(subtitleFocus).then(holdControls)) { Text("Find subtitles") }
            }
        }
        if (!controlsVisible && !anyPanelOpen && scrubState == null && keysEnabled && !pillVisible) {
            MarkerButton(player, markers, Modifier.align(Alignment.BottomEnd).onFocusChanged { markerFocused = it.isFocused }) {
                markerFocused = false
                if (!controlsVisible && !anyPanelOpen) playerView?.requestFocus()
            }
        }
        if (pillVisible) {
            CreditsPill(
                upNext = upNext.takeIf { creditsState.counting },
                controlsVisible = controlsVisible,
                onFocused = { pillFocused = it },
                onSkip = onSkipCredits,
                onWatchCredits = credits::watchCredits,
                modifier = Modifier.align(Alignment.BottomEnd).padding(start = 40.dp, end = 40.dp, bottom = if (controlsVisible) 140.dp else 40.dp),
            )
        }
        if (creditsOpen) {
            CreditsPanel(
                state = creditsState,
                position = { player.currentPosition },
                onMark = { credits.mark(player.currentPosition) },
                onClearMark = credits::clearMark,
                onAutoSkip = credits::chooseAutoSkip,
                onDismiss = {
                    creditsOpen = false
                    if (!unified) {
                        playerView?.showController()
                        playerView?.post { creditsFocus.tryRequestFocus() }
                    }
                },
                modifier = Modifier.align(Alignment.CenterEnd),
            )
        }
        if (subtitlesOpen) {
            SubtitlePanel(subtitleState, subtitles, onRetry = onFindSubtitles, onDismiss = {
                subtitlesOpen = false
                if (!unified) {
                    playerView?.showController()
                    playerView?.post { subtitleFocus.tryRequestFocus() }
                }
            }, modifier = Modifier.align(Alignment.CenterEnd))
        }
        // Not focusable, like the seek hint: the PlayerView keeps focus and RemoteKeys drives the scrub.
        scrubState?.takeIf { !anyPanelOpen }?.let { ScrubBar(it, frame, Modifier.align(Alignment.BottomCenter)) }
        hint?.let { current ->
            OverlayText(current.text, Modifier.align(Alignment.Center))
            LaunchedEffect(current.id) {
                delay(HINT_VISIBLE_MS)
                hint = null
            }
        }
        if (showPictureHint && !anyPanelOpen && (!unified || !controlsVisible)) {
            OverlayText("Hold OK for picture options", Modifier.align(Alignment.BottomStart).padding(40.dp), small = true)
            LaunchedEffect(Unit) {
                delay(PICTURE_HINT_VISIBLE_MS)
                showPictureHint = false
                onPictureHintSeen()
            }
        }
        if (panelOpen) {
            val close = {
                panelOpen = false
                playerView?.requestFocus()
            }
            PicturePanel(
                current = pictureMode,
                onPreview = { picture?.apply(it) },
                onConfirm = { mode, rememberForTitle ->
                    onPictureModeChosen(mode, rememberForTitle)
                    close()
                },
                onCancel = {
                    picture?.apply(pictureMode)
                    close()
                },
                modifier = Modifier.align(Alignment.CenterEnd),
            )
        }
        if (!burnedIn) playerView?.let {
            ProjectorCaptions(it, player, controlsVisible || scrubState != null || pillVisible, captions, pictureArea)
        }
    }
}

@Composable
private fun OverlayText(text: String, modifier: Modifier, small: Boolean = false) {
    Text(
        text,
        style = if (small) MaterialTheme.typography.titleMedium else MaterialTheme.typography.headlineMedium,
        fontWeight = FontWeight.Bold,
        color = Color.White,
        modifier = modifier.background(Color.Black.copy(alpha = 0.6f), RoundedCornerShape(12.dp)).padding(horizontal = 24.dp, vertical = 12.dp),
    )
}

private const val HINT_VISIBLE_MS = 1_000L
private const val PICTURE_HINT_VISIBLE_MS = 5_000L
