package dev.ottlib.core.presentation.player

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import dev.ottlib.core.data.PictureModeStore
import dev.ottlib.core.data.PlaybackPreferences
import dev.ottlib.core.data.TrackChoiceStore
import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PictureArea
import dev.ottlib.core.model.PictureMode
import dev.ottlib.core.model.PlaybackOrder
import dev.ottlib.core.model.PlaybackProgressUpdate
import dev.ottlib.core.model.TrackChoice
import dev.ottlib.core.network.ApiException
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.player.OttlibPlayerFactory
import dev.ottlib.core.player.framePreviewPath
import dev.ottlib.core.player.PlayerSettings
import dev.ottlib.core.player.ProgressReporter
import dev.ottlib.core.player.PlaybackSession
import dev.ottlib.core.player.TrackMemory
import dev.ottlib.core.player.hasOnlyUnsupportedAudio
import dev.ottlib.core.player.hasOnlyUnsupportedVideo
import dev.ottlib.core.player.isPassthroughInitFailure
import dev.ottlib.core.player.toMediaItem
import dev.ottlib.core.player.withSubtitlesFrom
import dev.ottlib.core.presentation.ContinueWatchingPublisher
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

sealed interface PlayerUiState {
    data object Loading : PlayerUiState
    data class Ready(val player: ExoPlayer, val title: String, val controls: PlayerControls) : PlayerUiState
    data class Failed(val message: String) : PlayerUiState
    data object Ended : PlayerUiState
}

/** Remote behaviour for this session, from the viewer's settings. */
data class PlayerControls(val skipBackMs: Long, val skipForwardMs: Long, val showPictureHint: Boolean)

/** Something the viewer must decide about; playback is paused while it is shown. */
sealed interface PlaybackProblem {
    val message: String
    data class UnsupportedAudio(override val message: String) : PlaybackProblem
    data class UnsupportedVideo(override val message: String) : PlaybackProblem
    /** [audioOutput]: the audio output failed, so the video itself decodes here and "Play via server" only swaps the audio. */
    data class Error(override val message: String, val audioOutput: Boolean = false) : PlaybackProblem
    /** "Play via server" was refused ([message] says why); the dialog keeps [original]'s other choices. */
    data class ServerUnavailable(override val message: String, val original: PlaybackProblem) : PlaybackProblem
}

class PlayerViewModel(
    private val api: OttlibApi,
    private val playerFactory: OttlibPlayerFactory,
    private val preferences: PlaybackPreferences,
    private val pictureModes: PictureModeStore,
    private val trackChoices: TrackChoiceStore,
    continueWatching: ContinueWatchingPublisher,
    private val backgroundScope: CoroutineScope,
    private val movieId: Long,
    private val fromStart: Boolean,
    private val sequence: PlaybackSequence,
    private val autoPlayStreak: AutoPlayStreak,
) : ViewModel() {
    private val state = MutableStateFlow<PlayerUiState>(PlayerUiState.Loading)
    val uiState: StateFlow<PlayerUiState> = state.asStateFlow()
    private val currentProblem = MutableStateFlow<PlaybackProblem?>(null)
    val problem: StateFlow<PlaybackProblem?> = currentProblem.asStateFlow()
    private val picture = MutableStateFlow(PictureMode.Fit)
    /** The confirmed picture mode (panel previews are applied to the view without changing this). */
    val pictureMode: StateFlow<PictureMode> = picture.asStateFlow()
    private val area = MutableStateFlow<PictureArea?>(null)
    /** The real picture inside the current source's frame (burned-in bars excluded), or null for the whole frame. */
    val pictureArea: StateFlow<PictureArea?> = area.asStateFlow()
    private val cover = StartCoverTracker()
    /** Shown until [firstFrameShown]: the backdrop once details load, then the resume frame when resuming past 0. */
    val startCover: StateFlow<StartCover?> = cover.startCover
    /** True once the current media item has rendered a frame; false again on a new item (including the server swap). */
    val firstFrameShown: StateFlow<Boolean> = cover.firstFrameShown

    private val next = MutableStateFlow<Movie?>(null)
    val nextMovie = next.asStateFlow()
    private val warning = MutableStateFlow<String?>(null)
    val nextWarning = warning.asStateFlow()
    private val completion = MutableStateFlow<String?>(null)
    val completionError = completion.asStateFlow()
    // A countdown that started at the credits marks the title watched as it fires, and the screen moves on only once that is saved.
    private val countdown = AutoPlayCountdown(viewModelScope, autoPlayStreak) { ended || finishEarly() }
    val autoPlay: StateFlow<AutoPlayState> = countdown.state
    private var autoPlaySeconds = 0
    private val saving = Mutex()
    private val progressPublisher = PlaybackProgressPublisher(api, continueWatching)
    private val collectionId = sequence.collectionFor(movieId)
    private val playbackViewer = api.watchViewer()
    private var progressGeneration: String? = null
    private var progressReporter: ProgressReporter? = null
    private var completionOrder: PlaybackOrder? = null
    @Volatile private var ended = false
    private var completionSaved = false
    private var session: PlaybackSession? = null
    private val player: ExoPlayer? get() = session?.player
    private var startup: Job? = null
    private var fallback: Job? = null
    /** The server's remux/transcode session behind the current HLS source; stopped on release or a new source. */
    private var serverSession: String? = null
    /** The playback source's frame preview template (direct play and server session alike); scrubbing shows its frames instead of seeking. */
    @Volatile private var frameTemplate: String? = null
    private var movie: Movie? = null
    private var warnedAboutTracks = false
    private var retriedAsPcm = false
    val subtitles = SubtitleSearchController(api, movieId, viewModelScope,
        preferredLanguages = { preferences.current().subtitleSearchLanguages },
        saveLanguages = preferences::setSubtitleSearchLanguages,
        applySubtitle = { source ->
            val active = session ?: error("Playback is no longer active")
            rememberTracks(active.useSubtitle(source) { api.resolve(it, playbackViewer) ?: error("No server selected") })
        })

    /** The skip pill, the early up-next countdown and the Credits panel. */
    val credits = CreditsController(viewModelScope, countdown, upcoming = { next.value?.id }, autoPlaySeconds = { autoPlaySeconds },
        saveMark = { api.setCreditsMark(movieId, it) }, saveAutoSkip = { api.setAutoSkip(movieId, it) })

    fun findSubtitles() = subtitles.open(movie)

    val streamUrl: String? get() = api.resolve("/api/stream/$movieId")
    val title: String get() = movie?.title ?: ""

    /** A preview frame near [positionMs] on direct play and via the server alike, else null (the source offers no frames: scrubbing moves the video). */
    fun framePreviewUrl(positionMs: Long): String? = frameTemplate?.let { api.resolve(framePreviewPath(it, positionMs), playbackViewer) }

    private val listener = object : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            // The device claimed it could pass DTS/TrueHD through but couldn't open that output: the sink now refuses
            // passthrough, so preparing again decodes the audio (FFmpeg) and keeps direct play, once per title.
            if (shouldRetryAsPcm(error.isPassthroughInitFailure(), playerFactory.passthrough.broken, retriedAsPcm)) {
                retriedAsPcm = true
                player?.prepare()
                return
            }
            currentProblem.value = PlaybackProblem.Error(playbackErrorMessage(error), audioOutput = isAudioOutputError(error.errorCode))
        }

        override fun onTracksChanged(tracks: Tracks) {
            if (warnedAboutTracks) return
            val problem = when {
                tracks.hasOnlyUnsupportedVideo() -> PlaybackProblem.UnsupportedVideo("This device can't decode the video in this file (${movie?.mediaInfo?.videoCodec ?: "unknown codec"}).")
                tracks.hasOnlyUnsupportedAudio() -> PlaybackProblem.UnsupportedAudio("This device can't play the audio in this file (${audioCodecs()}). Video will play without sound.")
                else -> null
            } ?: return
            warnedAboutTracks = true
            player?.pause()
            currentProblem.value = problem
        }

        override fun onRenderedFirstFrame() = cover.frameRendered()

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED) {
                ended = true
                credits.finish()
                state.value = PlayerUiState.Ended
                saveCompletion()
                startAutoPlay()
            }
        }
    }

    init {
        autoPlayStreak.playerOpened()
        start()
    }

    private fun start() {
        cover.newItem()
        startup = viewModelScope.launch {
            try {
                val viewer = checkNotNull(playbackViewer) { "No Ottlib server selected" }
                val details = async { api.movie(movieId, viewer) }
                val source = api.playbackSource(movieId, viewer = viewer, startProgress = true)
                progressGeneration = source.progressGeneration
                val loaded = details.await().also { movie = it }
                cover.detailsLoaded(loaded.title, api.resolve(loaded.backdropUrl, viewer))
                viewModelScope.launch {
                    next.value = try { sequence.next(loaded) }
                    catch (error: CancellationException) { throw error }
                    catch (_: Exception) { null }
                    warning.value = next.value?.episodeGapAfter(loaded)
                    startAutoPlay()
                }
                val settings = preferences.current()
                autoPlaySeconds = settings.autoPlayNextSeconds
                picture.value = pictureModes.get(movieId) ?: settings.defaultPictureMode
                area.value = source.pictureArea
                frameTemplate = source.framePreviewUrl
                val resumeMs = if (fromStart) 0L else source.resumePositionMs ?: 0L
                cover.resumeAt(resumeMs, ::framePreviewUrl)
                credits.load(source.credits, source.autoSkipCredits)
                val skipBackMs = settings.skipBackSeconds * 1_000L
                val skipForwardMs = settings.skipForwardSeconds * 1_000L
                // Read preferences before creating a decoder: cancellation during a suspended read must not leak a player.
                val savedTracks = trackChoices.get(movieId)
                val exo = playerFactory.create(PlayerSettings(settings.audioLanguage, settings.subtitleLanguage, skipBackMs, skipForwardMs))
                // Before prepare(), so the first track list is seen and the title's remembered tracks are restored.
                val reporter = ProgressReporter(exo, viewModelScope, backgroundScope, source.durationMs ?: loaded.mediaInfo?.durationMs, save = ::save)
                progressReporter = reporter
                session = PlaybackSession(
                    exo, listener,
                    reporter,
                    TrackMemory(exo, savedTracks, ::rememberTracks),
                )
                exo.setMediaItem(source.toMediaItem(movieId, loaded.title) { api.resolve(it, viewer)!! }, resumeMs)
                exo.prepare()
                exo.playWhenReady = true
                credits.follow { player?.let { it.currentPosition to it.isPlaying } }
                state.value = PlayerUiState.Ready(exo, loaded.title, PlayerControls(skipBackMs, skipForwardMs, showPictureHint = !settings.pictureHintShown))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                releasePlayback()
                state.value = PlayerUiState.Failed(error.userMessage())
            }
        }
    }

    /** Keeps [mode] for this session, and for this title on future plays when [rememberForTitle]. */
    fun choosePictureMode(mode: PictureMode, rememberForTitle: Boolean) {
        picture.value = mode
        backgroundScope.launch { pictureModes.set(movieId, if (rememberForTitle) mode else null) }
    }

    /** Changes the picture for this session only, leaving any remembered choice for the title alone (pinch to zoom). */
    fun usePictureModeForSession(mode: PictureMode) {
        picture.value = mode
    }

    /** Remembered for this title; with "follow last choice" on, also becomes the language default for new titles. */
    private fun rememberTracks(choice: TrackChoice) {
        backgroundScope.launch {
            trackChoices.set(movieId, choice)
            val settings = preferences.current()
            if (!settings.languagesFollowLastChoice) return@launch
            choice.audio?.language?.let { preferences.setAudioLanguage(it) }
            val subtitleLanguage = choice.subtitle?.language
            when {
                choice.subtitlesOff -> preferences.setSubtitleLanguage(null)
                subtitleLanguage != null -> preferences.setSubtitleLanguage(subtitleLanguage)
            }
        }
    }

    /** Once the title has ended and the next one is known, whichever comes last. */
    private fun startAutoPlay() {
        val upcoming = next.value ?: return
        if (ended && completion.value == null) countdown.start(upcoming.id, autoPlaySeconds)
    }

    fun cancelAutoPlay() = countdown.cancel()

    /**
     * "Skip credits": marks the title watched, then calls [onDone] with the title to play next (null leaves the player).
     * If the save fails, [onDone] isn't called: the end screen shows the error and its retry instead.
     */
    fun skipCredits(onDone: (Long?) -> Unit) {
        countdown.cancel()
        viewModelScope.launch { if (finishEarly()) onDone(next.value?.id) }
    }

    /**
     * Before the end (skip pressed, or the early countdown fired): progress saves stop so they can't undo the completion.
     * Answers whether /complete was saved; if not, playback pauses and the end screen holds with the error and retry.
     */
    private suspend fun finishEarly(): Boolean {
        ended = true
        credits.finish()
        reserveCompletion()
        if (backgroundScope.async { completeNow() }.await()) return true
        player?.pause()
        state.value = PlayerUiState.Ended
        return false
    }

    /**
     * The app left the foreground (Home, input switch): pause so nothing plays to an empty room. The progress reporter
     * saves the position on the pause; the player stays paused, so the controls are still up on return.
     */
    fun pauseForBackground() {
        player?.pause()
    }

    fun pictureHintSeen() {
        backgroundScope.launch { preferences.markPictureHintShown() }
    }

    fun dismissProblem(resume: Boolean) {
        currentProblem.value = null
        player?.let { if (resume) it.play() }
    }

    fun retry() {
        currentProblem.value = null
        player?.run { prepare(); play() }
    }

    /**
     * Swaps to the server's remux/transcode of this title from the current position, on the same player, so progress
     * reporting, remembered tracks and side-loaded subtitles carry on. The HLS timeline is the whole film, so positions
     * stay film positions. A refusal (busy, no ffmpeg) is shown in the problem dialog instead.
     */
    fun playViaServer() {
        val shown = currentProblem.value ?: return
        val exo = player ?: return
        val request = serverFallbackRequest(shown, exo.currentPosition.coerceAtLeast(0)) ?: return
        currentProblem.value = null
        exo.pause()
        fallback?.cancel()
        fallback = viewModelScope.launch {
            val source = try { api.playbackSource(movieId, request, viewer = playbackViewer) }
            catch (error: CancellationException) { throw error }
            catch (error: Exception) { currentProblem.value = PlaybackProblem.ServerUnavailable(error.userMessage(), shown); return@launch }
            val refusal = serverFallbackRefusal(source)
            val active = player
            if (refusal != null || active == null) {
                source.sessionUrl?.let(::stopServerSession)
                if (refusal != null) currentProblem.value = PlaybackProblem.ServerUnavailable(refusal, shown)
                return@launch
            }
            val item = runCatching { source.toMediaItem(movieId, title) { api.resolve(it, playbackViewer)!! }.withSubtitlesFrom(active.currentMediaItem) }
                .getOrElse { error ->
                    source.sessionUrl?.let(::stopServerSession)
                    currentProblem.value = PlaybackProblem.ServerUnavailable(error.userMessage(), shown)
                    return@launch
                }
            serverSession?.let(::stopServerSession)
            serverSession = source.sessionUrl
            frameTemplate = source.framePreviewUrl
            area.value = source.pictureArea
            cover.newItem()
            active.setMediaItem(item, request.startMs ?: 0)
            active.prepare()
            active.playWhenReady = true
        }
    }

    private fun stopServerSession(sessionUrl: String) {
        backgroundScope.launch { runCatching { api.stopSession(sessionUrl, playbackViewer) } }
    }

    /** Saves on [backgroundScope] so leaving can't cut it short. A failure stops the end-screen countdown: leaving the title unwatched would be worse than waiting for the viewer. */
    private fun reserveCompletion() {
        if (completionOrder != null) return
        val generation = progressGeneration ?: return
        val sequence = progressReporter?.reserveSequence() ?: return
        completionOrder = PlaybackOrder(generation, sequence)
    }

    fun saveCompletion() {
        reserveCompletion()
        viewModelScope.launch { if (!backgroundScope.async { completeNow() }.await()) countdown.cancel() }
    }

    /** Marks the title watched (once); answers false, with [completionError] set, when the server couldn't be reached. */
    private suspend fun completeNow(): Boolean = saving.withLock {
        if (completionSaved) return@withLock true
        val viewer = playbackViewer ?: return@withLock false
        try {
            api.complete(movieId, collectionId, viewer, completionOrder)
            completionSaved = true
            completion.value = null
            runCatching { progressPublisher.completion(viewer, movieId, next.value?.id) }
            true
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            if (error is ApiException && error.errorCode == "PLAYBACK_SUPERSEDED") {
                completionSaved = true
                completion.value = null
                return@withLock true
            }
            completion.value = "Couldn't save watched status. Check your connection and retry."
            false
        }
    }

    private suspend fun save(positionMs: Long, durationMs: Long, sequence: Long) = saving.withLock {
        if (ended) return@withLock
        val viewer = playbackViewer ?: return@withLock
        val order = progressGeneration?.let { PlaybackOrder(it, sequence) }
        val result = api.saveProgress(movieId, PlaybackProgressUpdate(positionMs, durationMs, collectionId, order), viewer)
        val current = movie ?: return@withLock
        progressPublisher.progress(viewer, current, durationMs, result)
    }

    private fun audioCodecs(): String = movie?.mediaInfo?.tracks?.filter { it.isAudio }?.mapNotNull { it.codec }?.distinct()?.joinToString(", ")?.ifEmpty { null } ?: "unknown codec"

    /** Call before navigating away; Navigation may retain the old ViewModel through its exit animation. */
    fun releasePlayback() {
        countdown.cancel()
        credits.stop()
        subtitles.cancel()
        startup?.cancel()
        fallback?.cancel()
        session?.release()
        session = null
        serverSession?.let(::stopServerSession)
        serverSession = null
        frameTemplate = null
    }

    override fun onCleared() = releasePlayback()
}

/** A failed audio output, after the sink has given up on passthrough, gets one silent re-prepare before the viewer sees an error. */
internal fun shouldRetryAsPcm(passthroughFailed: Boolean, passthroughBroken: Boolean, alreadyRetried: Boolean): Boolean =
    passthroughFailed && passthroughBroken && !alreadyRetried

/** The audio output (not a decoder or the network) failed. */
internal fun isAudioOutputError(errorCode: Int): Boolean =
    errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED || errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED

private fun playbackErrorMessage(error: PlaybackException): String = when (error.errorCode) {
    PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED, PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED ->
        "This device couldn't play the audio in this file."
    PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ->
        "Lost connection to the Ottlib server."
    PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND ->
        "The server couldn't provide this file. It may have been moved or its drive disconnected."
    PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED, PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED ->
        "This file's format isn't supported by the built-in player."
    PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED, PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES ->
        "This device can't decode this file."
    else -> "Playback failed (${error.errorCodeName})."
}
