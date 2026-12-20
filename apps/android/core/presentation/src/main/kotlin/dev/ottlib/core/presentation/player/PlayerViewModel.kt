package dev.ottlib.core.presentation.player

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.ExoPlayer
import dev.ottlib.core.data.CaptionStyle
import dev.ottlib.core.data.PictureModeStore
import dev.ottlib.core.data.PlaybackPreferences
import dev.ottlib.core.data.TrackChoiceStore
import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.PictureArea
import dev.ottlib.core.model.PictureMode
import dev.ottlib.core.model.PlaybackOrder
import dev.ottlib.core.model.PlaybackProgressUpdate
import dev.ottlib.core.model.TrackChoice
import dev.ottlib.core.data.PendingPlayback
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
import dev.ottlib.core.player.withExtractedText
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import dev.ottlib.core.model.hideKey
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

sealed interface PlayerUiState {
    data class Pending(val message: String, val canDiscard: Boolean = true) : PlayerUiState
    data object Loading : PlayerUiState
    data class Ready(val player: ExoPlayer, val title: String, val controls: PlayerControls, val controller: dev.ottlib.core.player.PlaybackController) : PlayerUiState
    data class Failed(val message: String) : PlayerUiState
    data object Ended : PlayerUiState
}

/** Remote behaviour for this session, from the viewer's settings. */
data class PlayerControls(val skipBackMs: Long, val skipForwardMs: Long, val showPictureHint: Boolean,
    val unified: Boolean = false, val matchRate: Boolean = false, val episode: String? = null,
)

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
    private val progressPublisher: PlaybackProgressPublisher,
    private val backgroundScope: CoroutineScope,
    private val movieId: Long,
    private val fromStart: Boolean,
    private val sequence: PlaybackSequence,
    private val autoPlayStreak: AutoPlayStreak,
    private val recovery: PlaybackRecovery,
    private val catalog: dev.ottlib.core.presentation.catalog.CatalogSession?,
    private val hidden: dev.ottlib.core.data.HiddenTitleStore,
    access: kotlinx.coroutines.flow.Flow<Pair<dev.ottlib.core.network.WatchViewer, String?>?>,
) : ViewModel() {
    val invalidated = MutableStateFlow(false)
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
    private val countdown = AutoPlayCountdown(viewModelScope, autoPlayStreak) { confirmCountdown() }
    val autoPlay: StateFlow<AutoPlayState> = countdown.state
    private var autoPlaySeconds = 0
    private val saving = Mutex()
    private val entry = sequence.take(movieId)
    var seriesKey = entry?.seriesKey
        private set
    var seasonId: String? = null
        private set
    val playingEpisode get() = movie?.episode
    private val time = PlayingTime()
    val markers = MutableStateFlow<List<dev.ottlib.core.model.Marker>>(emptyList())

    private suspend fun activity() {
        val generation = progressGeneration ?: return
        val bound = catalog?.takeIf { it.capabilities.supports("history") } ?: return
        try {
            kotlinx.coroutines.withTimeoutOrNull(2000L) {
                api.catalog.household.activity(bound.viewer, movieId, dev.ottlib.core.model.ActivityReport(generation, time.elapsed()))
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* Statistics never invalidate a progress write. */ }
    }
    val playingSeason get() = movie?.season
    private val collectionId get() = queue.shelfId
    @Volatile private lateinit var queue: dev.ottlib.core.model.QueueContext
    private var automatic = false
    private val refreshing = kotlinx.coroutines.sync.Mutex()

    fun advance(id: Long): Boolean {
        val target = next.value ?: return false
        if (id != target.id || superseded || !completionSaved || owner != recovery.owner()) return false
        sequence.choose(target.id, queue, seriesKey.takeIf { target.mediaType == "tv" && queue.shelfId == null })
        return true
    }

    private suspend fun refreshNext() = refreshing.withLock {
        val viewer = playbackViewer ?: return@withLock
        val current = movie ?: return@withLock
        val result = try { sequence.decision(current, viewer, queue, progressGeneration) }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            if (error is dev.ottlib.core.network.ApiException && error.errorCode == "PLAYBACK_SUPERSEDED") {
                accepted(SaveStatus.Superseded)
            }
            null
        }
        if (superseded || owner != recovery.owner()) return@withLock
        result?.let { decision -> decision.intent?.let { queue = dev.ottlib.core.model.QueueContext(it, decision.shelfId) } }
        val target = result?.target
        if (target != null && target.hideKey() in hidden.keys.first()) {
            automatic = false
            next.value = null
            warning.value = null
            return@withLock
        }
        automatic = result?.mayAdvance() == true
        next.value = result?.target
        warning.value = result?.explanation()
    }

    private suspend fun confirmCountdown(): Boolean {
        val id = next.value?.id ?: return false
        if (!(if (ended) completionSaved else finishEarly())) return false
        refreshNext()
        val valid = !superseded && automatic && id == next.value?.id && owner == recovery.owner()
        if (!valid) { player?.pause(); state.value = PlayerUiState.Ended }
        return valid
    }
    private var owner = recovery.owner()
    private val playbackViewer = owner?.viewer ?: api.watchViewer()
    val notice = MutableStateFlow<String?>(null)
    @Volatile private var superseded = false
    private var lastSequence = 0L
    private val sequenceLock = Any()
    private var publication: PlaybackProgressPublisher.Session? = null
    private var progressGeneration: String? = null
    private var progressReporter: ProgressReporter? = null
    private var completionOrder: PlaybackOrder? = null
    @Volatile private var ended = false
    @Volatile private var completionSaved = false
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
    private val decoderRecovery = DecoderRecovery()
    private val timing = dev.ottlib.core.player.CaptionTiming()
    val captions = MutableStateFlow(CaptionStyle())
    val burnedIn = MutableStateFlow(false)

    fun changeCaptions(style: CaptionStyle) {
        if (burnedIn.value) return
        captions.value = style
        timing.delayMs = style.delayMs
        backgroundScope.launch { if (owner == recovery.owner()) preferences.captions(style) }
    }

    private fun reportProblem(problem: PlaybackProblem, code: Int? = null) {
        if (fallback?.isActive == true) return
        currentProblem.value = problem
        if (serverSession == null && decoderRecovery.claim(problem, code)) playViaServer()
    }
    val subtitles = SubtitleSearchController(api, movieId, viewModelScope,
        preferredLanguages = { preferences.current().subtitleSearchLanguages },
        saveLanguages = preferences::setSubtitleSearchLanguages,
        applySubtitle = { source ->
            val active = session ?: error("Playback is no longer active")
            rememberTracks(active.useSubtitle(source) { api.resolve(it, playbackViewer) ?: error("No server selected") })
        })

    /** The skip pill, the early up-next countdown and the Credits panel. */
    val credits = CreditsController(viewModelScope, countdown, upcoming = { next.value?.id?.takeIf { automatic } }, autoPlaySeconds = { autoPlaySeconds },
        saveMark = { api.setCreditsMark(movieId, it) }, saveAutoSkip = { api.setAutoSkip(movieId, it) })

    fun findSubtitles() = subtitles.open(movie)

    var streamUrl: String? = null
        private set
    val title: String get() = movie?.title ?: ""

    /** A preview frame near [positionMs] on direct play and via the server alike, else null (the source offers no frames: scrubbing moves the video). */
    fun framePreviewUrl(positionMs: Long): String? = frameTemplate?.let { api.resolve(framePreviewPath(it, positionMs), playbackViewer) }

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) = time.playing(isPlaying)
        override fun onPlayerError(error: PlaybackException) {
            // The device claimed it could pass DTS/TrueHD through but couldn't open that output: the sink now refuses
            // passthrough, so preparing again decodes the audio (FFmpeg) and keeps direct play, once per title.
            if (shouldRetryAsPcm(error.isPassthroughInitFailure(), playerFactory.passthrough.broken, retriedAsPcm)) {
                retriedAsPcm = true
                player?.prepare()
                return
            }
            reportProblem(PlaybackProblem.Error(playbackErrorMessage(error), audioOutput = isAudioOutputError(error.errorCode) ||
                (error as? androidx.media3.exoplayer.ExoPlaybackException)?.rendererFormat?.sampleMimeType?.startsWith("audio/") == true &&
                    error.errorCode in 4001..4005), error.errorCode)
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
            reportProblem(problem)
        }

        override fun onRenderedFirstFrame() = cover.frameRendered()

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED) {
                ended = true
                credits.finish()
                state.value = PlayerUiState.Ended
                saveCompletion()
            }
        }
    }

    init {
        viewModelScope.launch {
            recovery.conflicts.collect { event ->
                if (event.scope == owner?.scope && event.movieId == movieId && event.order.generation == progressGeneration) {
                    accepted(SaveStatus.Superseded)
                }
            }
        }
        viewModelScope.launch {
            access.first { it == null || it.first != playbackViewer || it.second != catalog?.scope }
            superseded = true
            releasePlayback()
            invalidated.value = true
        }
        autoPlayStreak.playerOpened()
        if (!invalidated.value) start()
    }

    fun recover(discard: Boolean) {
        if (state.value !is PlayerUiState.Pending) return
        state.value = PlayerUiState.Loading
        start(discard, manual = true)
    }

    private fun start(discard: Boolean = false, manual: Boolean = false) {
        cover.newItem()
        startup = viewModelScope.launch {
            try {
                val viewer = checkNotNull(playbackViewer) { "No Ottlib server selected" }
                val user = owner ?: recovery.resolveOwner(viewer)
                if (user == null) {
                    state.value = PlayerUiState.Pending("Could not verify this profile with the server. Retry to reconnect.", canDiscard = false)
                    return@launch
                }
                check(user == recovery.owner()) { "Viewer changed" }
                owner = user
                val file = if (catalog?.capabilities?.supports("fileLookup") == true) api.catalog.file(viewer, movieId) else null
                seasonId = file?.seasonId
                if (file != null) seriesKey = file.titleId.takeIf { seasonId != null }
                // Only server-authorized verified equivalents share progress. Distinct cuts are independent.
                for (peer in (file?.peerMovieIds.orEmpty() + movieId).distinct()) when (recovery.flush(user, peer, discard, manual)) {
                    SaveStatus.StorageError -> {
                        state.value = PlayerUiState.Pending("Cannot read saved progress. Check device storage and retry.")
                        return@launch
                    }
                    SaveStatus.Blocked, SaveStatus.Pending -> {
                        state.value = PlayerUiState.Pending("Progress for this title is waiting to sync. Retry or discard it before starting again.")
                        return@launch
                    }
                    else -> Unit
                }
                check(user == recovery.owner()) { "Viewer changed" }
                publication = progressPublisher.start(viewer, movieId)
                val loaded = api.movie(movieId, viewer).also { movie = it }
                check(user == recovery.owner())
                queue = sequence.context(loaded, entry, fromStart)
                val source = api.playbackSource(movieId, viewer = viewer, startProgress = true, queue = queue.takeIf { sequence.supported(viewer) })
                serverSession = source.sessionUrl
                streamUrl = api.resolve(source.streamUrl, viewer)
                progressGeneration = source.progressGeneration
                cover.detailsLoaded(loaded.title, api.resolve(loaded.backdropUrl, viewer))
                viewModelScope.launch { refreshNext(); startAutoPlay() }
                val settings = preferences.current()
                autoPlaySeconds = settings.autoPlayNextSeconds
                picture.value = pictureModes.get(movieId) ?: settings.defaultPictureMode
                area.value = source.pictureArea
                frameTemplate = source.framePreviewUrl
                val resumeMs = if (fromStart) 0L else source.resumePositionMs ?: 0L
                cover.resumeAt(resumeMs, ::framePreviewUrl)
                if (catalog?.capabilities?.supports("markers") == true) {
                    val ranges = try { kotlinx.coroutines.withTimeoutOrNull(2500L) { api.catalog.household.markers(viewer, movieId).markers } }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { null }
                    markers.value = ranges.orEmpty()
                    if (ranges != null && ranges.none { it.kind == "credits" }) credits.load(source.credits, source.autoSkipCredits)
                    else credits.watchCredits()
                } else credits.load(source.credits, source.autoSkipCredits)
                val skipBackMs = settings.skipBackSeconds * 1_000L
                val skipForwardMs = settings.skipForwardSeconds * 1_000L
                // Read preferences before creating a decoder: cancellation during a suspended read must not leak a player.
                decoderRecovery.enabled = settings.autoRecover
                timing.delayMs = settings.captions.delayMs
                captions.value = settings.captions
                burnedIn.value = source.burnSubtitleOrder != null
                val savedTracks = trackChoices.get(movieId, user.scope, loaded.showKey)
                val exo = playerFactory.create(PlayerSettings(settings.audioLanguage, settings.subtitleLanguage, skipBackMs, skipForwardMs, timing))
                // Before prepare(), so the first track list is seen and the title's remembered tracks are restored.
                val reporter = ProgressReporter(exo, viewModelScope, backgroundScope, source.durationMs ?: loaded.mediaInfo?.durationMs, save = ::save)
                progressReporter = reporter
                session = PlaybackSession(
                    exo, listener,
                    reporter,
                    TrackMemory(exo, savedTracks, ::rememberTracks),
                )
                val controller = dev.ottlib.core.player.PlaybackController(exo).also { it.start() }
                exo.setMediaItem(source.toMediaItem(movieId, loaded.title) { api.resolve(it, viewer)!! }, resumeMs)
                exo.prepare()
                exo.playWhenReady = true
                credits.follow { player?.let { it.currentPosition to it.isPlaying } }
                state.value = PlayerUiState.Ready(exo, loaded.title, PlayerControls(skipBackMs, skipForwardMs, showPictureHint = !settings.pictureHintShown,
                    unified = settings.unifiedControls, matchRate = settings.matchFrameRate,
                    episode = loaded.episode?.takeUnless { "S${loaded.season}E$it" in loaded.title }?.let { "S${loaded.season ?: "?"} E$it" }), controller)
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
            val user = owner ?: return@launch
            trackChoices.set(movieId, choice, user.scope, movie?.showKey)
            if (user != recovery.owner()) return@launch
            val settings = preferences.current()
            if (!settings.languagesFollowLastChoice) return@launch
            choice.audio?.language?.let { preferences.setAudioLanguage(it, user.scope) }
            val subtitleLanguage = choice.subtitle?.language
            when {
                choice.subtitlesOff -> preferences.setSubtitleLanguage(null, user.scope)
                subtitleLanguage != null -> preferences.setSubtitleLanguage(subtitleLanguage, user.scope)
            }
        }
    }

    /** Once the title has ended and the next one is known, whichever comes last. */
    private fun startAutoPlay() {
        val upcoming = next.value ?: return
        if (automatic && ended && completionSaved && !superseded && completion.value == null) countdown.start(upcoming.id, autoPlaySeconds)
    }

    suspend fun related(hidden: Set<String>): List<dev.ottlib.core.model.Recommendation> {
        val viewer = playbackViewer ?: return emptyList()
        if (catalog?.restricted == true || movie?.mediaType == "tv" || owner != recovery.owner() || superseded) return emptyList()
        return api.relatedTitles(viewer, movieId, hidden)
    }

    fun cancelAutoPlay() = countdown.cancel()

    /**
     * "Skip credits": marks the title watched, then calls [onDone] with the title to play next (null leaves the player).
     * If the save fails, [onDone] isn't called: the end screen shows the error and its retry instead.
     */
    fun skipCredits(onDone: (Long?) -> Unit) {
        countdown.cancel()
        viewModelScope.launch { if (finishEarly()) { refreshNext(); if (automatic || next.value == null) onDone(next.value?.id) else { player?.pause(); state.value = PlayerUiState.Ended } } }
    }

    /**
     * Before the end (skip pressed, or the early countdown fired): progress saves stop so they can't undo the completion.
     * Answers whether /complete was saved; if not, playback pauses and the end screen holds with the error and retry.
     */
    private suspend fun finishEarly(): Boolean {
        ended = true
        credits.finish()
        reserveCompletion()
        if (backgroundScope.async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { completeNow() }.await()) return true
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
        val base = serverFallbackRequest(shown, exo.currentPosition.coerceAtLeast(0)) ?: return
        val choice = session?.sourceChanged()
        val tracks = movie?.mediaInfo?.tracks.orEmpty()
        val captions = recoveryCaptions(choice, tracks)
        if (captions == null) {
            currentProblem.value = PlaybackProblem.ServerUnavailable("Cannot identify the selected embedded captions. Try another player.", shown)
            return
        }
        val request = base.copy(audioOrder = selectedOrder(choice?.audio, tracks), burnSubtitleOrder = captions.burnOrder)
        notice.value = if (base.forceVideoTranscode == true || captions.burnOrder != null) "Converting video on the server…" else "Requesting compatible audio with video copy…"
        currentProblem.value = null
        exo.pause()
        fallback?.cancel()
        fallback = viewModelScope.launch {
            val source = try { api.playbackSource(movieId, request, viewer = playbackViewer) }
            catch (error: CancellationException) { throw error }
            catch (error: Exception) {
                val message = conversionFailure(error)
                currentProblem.value = PlaybackProblem.ServerUnavailable(message, shown)
                return@launch
            }
            val refusal = serverFallbackRefusal(source)
            val active = player
            if (refusal != null || active == null) {
                source.sessionUrl?.let(::stopServerSession)
                if (refusal != null) currentProblem.value = PlaybackProblem.ServerUnavailable(refusal, shown)
                return@launch
            }
            val item = try {
                val viewer = checkNotNull(playbackViewer)
                val text = captions.extraction(source)
                if (text != null) {
                    notice.value = "Preparing the selected embedded captions…"
                    api.awaitEmbeddedSubtitle(text.url, viewer)
                }
                check(active === player && owner == recovery.owner()) { "Viewer changed" }
                val resolve = { path: String -> checkNotNull(api.resolve(path, viewer)) }
                val converted = source.toMediaItem(movieId, title, resolve).withSubtitlesFrom(active.currentMediaItem)
                session?.recoveredCaption(text?.url?.substringBefore('?'), source.burnSubtitleOrder != null)
                if (text == null) converted else converted.withExtractedText(text, resolve)
            } catch (error: Exception) {
                source.sessionUrl?.let(::stopServerSession)
                if (error is CancellationException) throw error
                val reason = if (error is IllegalStateException || error is dev.ottlib.core.network.ApiException) error.message else null
                currentProblem.value = PlaybackProblem.ServerUnavailable(reason ?: "The selected captions could not be preserved.", shown)
                return@launch
            }
            serverSession?.let(::stopServerSession)
            serverSession = source.sessionUrl
            burnedIn.value = source.burnSubtitleOrder != null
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
        val result = backgroundScope.async(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { completeNow() }
        viewModelScope.launch { if (result.await()) startAutoPlay() else countdown.cancel() }
    }

    /** Marks the title watched (once); answers false, with [completionError] set, when the server couldn't be reached. */
    private suspend fun completeNow(): Boolean = saving.withLock {
        if (completionSaved) return@withLock true
        val viewer = playbackViewer ?: return@withLock false
        try {
            if (superseded) {
                completion.value = notice.value
                return@withLock false
            }
            val order = completionOrder
            if (order == null) api.complete(movieId, collectionId, viewer)
            else {
                val update = PlaybackProgressUpdate(0, 0, collectionId, order)
                val user = checkNotNull(owner)
                val status = recovery.save(user, PendingPlayback(user.scope, movieId, update, true), ::activity).status
                if (!accepted(status)) {
                    completion.value = notice.value ?: "Waiting to save watched status."
                    return@withLock false
                }
            }
            if (superseded || owner != recovery.owner()) return@withLock false
            refreshNext()
            if (superseded || owner != recovery.owner()) return@withLock false
            completionSaved = true
            completion.value = null
            runCatching { publication?.let { progressPublisher.completion(it, next.value?.id) } }
            true
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            completion.value = "Couldn't save watched status. Check your connection and retry."
            false
        }
    }

    private suspend fun save(positionMs: Long, durationMs: Long, sequence: Long) {
        synchronized(sequenceLock) {
            if (ended || superseded || sequence <= lastSequence) return
            lastSequence = sequence
        }
        val viewer = playbackViewer ?: return
        val order = progressGeneration?.let { PlaybackOrder(it, sequence) }
        val update = PlaybackProgressUpdate(positionMs, durationMs, collectionId, order)
        val result = if (order == null) {
            try { saving.withLock {
                if (ended) return
                api.saveProgress(movieId, update, viewer)
            } }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) {
                notice.value = "Progress could not be saved. This server cannot replay offline saves."
                return
            }
        } else {
            val user = checkNotNull(owner)
            val saved = recovery.save(user, PendingPlayback(user.scope, movieId, update, false))
            if (ended || superseded || !accepted(saved.status)) return
            saved.progress ?: return
        }
        activity()
        val current = movie ?: return
        publication?.let { progressPublisher.progress(it, current, durationMs, result) }
    }

    private fun accepted(status: SaveStatus): Boolean {
        notice.value = when (status) {
            SaveStatus.StorageError -> "Device storage failed. Progress is only in memory. Retry in Settings."
            SaveStatus.Blocked -> "This profile cannot save this title. Retry in Settings after access is restored."
            SaveStatus.Pending -> "Progress waiting to sync. Retry or discard in Settings."
            SaveStatus.Missing, SaveStatus.Superseded -> {
                superseded = true
                viewModelScope.launch {
                    countdown.cancel()
                    next.value = null
                    warning.value = null
                }
                if (status == SaveStatus.Missing) "This title is no longer available." else "A newer playback has replaced this session."
            }
            SaveStatus.Replaced -> return false
            SaveStatus.Applied -> null
        }
        return status == SaveStatus.Applied
    }

    private fun audioCodecs(): String = movie?.mediaInfo?.tracks?.filter { it.isAudio }?.mapNotNull { it.codec }?.distinct()?.joinToString(", ")?.ifEmpty { null } ?: "unknown codec"

    /** Call before navigating away; Navigation may retain the old ViewModel through its exit animation. */
    fun releasePlayback() {
        countdown.cancel()
        credits.stop()
        subtitles.cancel()
        startup?.cancel()
        fallback?.cancel()
        (state.value as? PlayerUiState.Ready)?.controller?.stop()
        time.playing(false)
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
