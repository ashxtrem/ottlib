package dev.ottlib.core.network

import dev.ottlib.core.model.MaintenanceStatus
import dev.ottlib.core.model.DuplicateComparison
import dev.ottlib.core.model.DeleteCopyResponse
import kotlinx.coroutines.CancellationException

import dev.ottlib.core.model.AuthStatus
import dev.ottlib.core.model.AcceptMetadataRequest
import dev.ottlib.core.model.AutoSkipDefaults
import dev.ottlib.core.model.AutoSkipOverrideRequest
import dev.ottlib.core.model.AutoSkipOverrideResult
import dev.ottlib.core.model.Credits
import dev.ottlib.core.model.CreditsMarkRequest
import dev.ottlib.core.model.CreditsMarkResult
import dev.ottlib.core.model.EpisodeSelection
import dev.ottlib.core.model.FindHandoffRequest
import dev.ottlib.core.model.FindHandoffResult
import dev.ottlib.core.model.ImdbLookupRequest
import dev.ottlib.core.model.MetadataCandidate
import dev.ottlib.core.model.MetadataRefreshRequest
import dev.ottlib.core.model.MetadataSearchRequest
import dev.ottlib.core.model.MetadataSelection
import dev.ottlib.core.model.Movie
import dev.ottlib.core.model.MovieFilterOptions
import dev.ottlib.core.model.MovieCollection
import dev.ottlib.core.model.MovieListItem
import dev.ottlib.core.model.MovieListPage
import dev.ottlib.core.model.PinLoginRequest
import dev.ottlib.core.model.PinLoginResult
import dev.ottlib.core.model.PlaybackCompletion
import dev.ottlib.core.model.PlaybackOrder
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.model.PlaybackProgressUpdate
import dev.ottlib.core.model.PlaybackRequest
import dev.ottlib.core.model.PlaybackSource
import dev.ottlib.core.model.ProfileCreateRequest
import dev.ottlib.core.model.ProfileMe
import dev.ottlib.core.model.ProfilePatch
import dev.ottlib.core.model.ProfilePinUpdate
import dev.ottlib.core.model.ProfileSelectRequest
import dev.ottlib.core.model.ProfileSelectResult
import dev.ottlib.core.model.ProfileSummary
import dev.ottlib.core.model.Recommendation
import dev.ottlib.core.model.ScanStatus
import dev.ottlib.core.model.ServerInfo
import dev.ottlib.core.model.ShelfDetail
import dev.ottlib.core.model.ShelfSummary
import dev.ottlib.core.model.WatchStateUpdate
import dev.ottlib.core.model.TitleSuggestion
import dev.ottlib.core.model.UnownedTitle
import dev.ottlib.core.model.SubtitleOptions
import dev.ottlib.core.model.SubtitleSearch
import dev.ottlib.core.model.SubtitleSearchResponse
import dev.ottlib.core.model.SubtitleDownloadRequest
import dev.ottlib.core.model.SubtitleDownloadResponse
import okhttp3.HttpUrl
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import kotlinx.serialization.json.Json

private val subtitleRequestJson = Json(OttlibJson) { encodeDefaults = true }

/**
 * Typed client for the Ottlib server endpoints the TV app uses. [baseUrl] is read per call so the
 * active server can change (Settings → Change server) without rebuilding the client.
 */
class OttlibApi(
    private val client: OkHttpClient,
    private val profileToken: ((HttpUrl) -> String?)? = null,
    private val baseUrl: () -> HttpUrl?,
) {
    val catalog = CatalogApi(client, ::watchViewer, ::changed)
    val ask = AskApi(client, ::watchViewer)
    private val progressChanges = MutableSharedFlow<WatchViewer>(extraBufferCapacity = 8)
    val progressAccepted = progressChanges.asSharedFlow()
    private val removals = MutableSharedFlow<Pair<WatchViewer, Long>>(extraBufferCapacity = 16)
    val removedFiles = removals.asSharedFlow()
    private val clears = MutableSharedFlow<Pair<WatchViewer, Long>>(extraBufferCapacity = 16)
    val clearedProgress = clears.asSharedFlow()
    private val changes = MutableStateFlow(0L)
    val libraryRevision = changes.asStateFlow()
    private val metadataChanges = MutableStateFlow(0L)
    val metadataRevision = metadataChanges.asStateFlow()
    fun metadataUpdated() { metadataChanges.update { it + 1 }; changed() }
    private val watchChanges = MutableStateFlow(WatchChanges())
    val watchedEdits = watchChanges.asStateFlow()

    fun watchViewer(): WatchViewer? = baseUrl()?.let { base ->
        val origin = HttpUrl.Builder().scheme(base.scheme).host(base.host).port(base.port).build()
        WatchViewer(origin, profileToken?.invoke(origin), sessionCaptured = profileToken != null)
    }

    private fun requireWatchViewer(): WatchViewer = checkNotNull(watchViewer()) { "No Ottlib server selected" }

    private fun watched(viewer: WatchViewer, id: Long, watched: Boolean, resumePositionMs: Long?) {
        watchChanges.update { if (viewer == watchViewer()) it.record(viewer, id, watched, resumePositionMs) else it }
        if (viewer == watchViewer()) changed()
    }
    private fun changed() { changes.update { it + 1 } }
    private val jsonType = "application/json".toMediaType()

    /** Probes an arbitrary server (used before a server is saved as active). */
    suspend fun serverInfo(server: HttpUrl): ServerInfo = get(server.resolve("/api/server-info")!!)

    /** Whether this device's saved session (if any) is still accepted by [server]. */
    suspend fun authStatus(server: HttpUrl): AuthStatus = get(server.resolve("/api/auth/status")!!)

    /** Signs in to [server] with its access PIN and returns the session token. Wrong PINs throw [ApiException] (401, or 429 when locked out). */
    suspend fun login(server: HttpUrl, pin: String): String =
        send<PinLoginResult>("POST", server.resolve("/api/auth/login")!!, OttlibJson.encodeToString(PinLoginRequest.serializer(), PinLoginRequest(pin))).token

    /** Hands a Find search to the Hashlark app on the server PC; a missing link throws [ApiException] 409 with errorCode `HASHLARK_NOT_FOUND`. */
    suspend fun findHandoff(request: FindHandoffRequest): FindHandoffResult =
        send("POST", url("/api/find/handoff"), OttlibJson.encodeToString(FindHandoffRequest.serializer(), request))

    suspend fun profiles(): List<ProfileSummary> = get(url("/api/profiles"))
    /** Starts a profile session; a wrong PIN throws [ApiException] 403 with errorCode `PROFILE_PIN_INVALID`. */
    suspend fun selectProfile(id: Int, pin: String? = null): ProfileSelectResult =
        send("POST", url("/api/profiles/$id/select"), OttlibJson.encodeToString(ProfileSelectRequest.serializer(), ProfileSelectRequest(pin)))
    suspend fun deselectProfile() {
        client.newCall(Request.Builder().url(url("/api/profiles/deselect")).post(ByteArray(0).toRequestBody()).build()).awaitBody()
    }
    suspend fun profileMe(): ProfileMe = get(url("/api/profiles/me"))
    suspend fun createProfile(request: ProfileCreateRequest): ProfileSummary =
        send("POST", url("/api/profiles"), OttlibJson.encodeToString(ProfileCreateRequest.serializer(), request))
    suspend fun updateProfile(id: Int, patch: ProfilePatch): ProfileSummary =
        send("PATCH", url("/api/profiles/$id"), OttlibJson.encodeToString(ProfilePatch.serializer(), patch))
    suspend fun setProfilePin(id: Int, update: ProfilePinUpdate): ProfileSummary =
        send("PUT", url("/api/profiles/$id/pin"), OttlibJson.encodeToString(ProfilePinUpdate.serializer(), update))
    suspend fun deleteProfile(id: Int) {
        client.newCall(Request.Builder().url(url("/api/profiles/$id")).delete().build()).awaitBody()
    }

    suspend fun movies(query: MovieQuery, viewer: WatchViewer? = null): MovieListPage {
        val endpoint = url("/api/movies", viewer)
        return get(query.applyTo(endpoint.newBuilder()).build(), viewer)
    }
    suspend fun continueWatching(limit: Int = 20, viewer: WatchViewer? = null): List<MovieListItem> =
        get(url("/api/movies/continue-watching", viewer).newBuilder().addQueryParameter("limit", limit.toString()).build(), viewer)
    suspend fun movie(id: Long, viewer: WatchViewer? = null): Movie = get(url("/api/movies/$id", viewer), viewer)
    /** The saga the title with this movie id belongs to: the titles the library owns and the parts it lacks, or null when it has none (404). */
    suspend fun collection(id: Long): MovieCollection? = try {
        get<MovieCollection>(url("/api/movies/$id/collection"))
    } catch (error: ApiException) {
        if (error.statusCode == 404) null else throw error
    }
    /** Other available copies of the same title (same IMDb id, or same title and year when unmatched). */
    suspend fun duplicates(id: Long): List<Movie> = get(url("/api/movies/$id/duplicates"))
    suspend fun maintenanceStatus(viewer: WatchViewer): MaintenanceStatus =
        get(url("/api/maintenance/status", viewer), viewer)

    suspend fun comparison(id: Long, viewer: WatchViewer = requireWatchViewer()): DuplicateComparison {
        val path = "/api/movies/$id/duplicates"
        return try {
            get<DuplicateComparison>(url("$path?comparison=details", viewer), viewer)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if (error !is kotlinx.serialization.SerializationException &&
                !(error is ApiException && error.statusCode in listOf(400, 404))) throw error
            DuplicateComparison(get(url(path, viewer), viewer), emptyList())
        }
    }

    suspend fun deleteConfirmedCopy(id: Long, viewer: WatchViewer): DeleteCopyResponse {
        check(viewer == watchViewer())
        val request = Request.Builder().url(url("/api/movies/$id/file?comparison=details", viewer))
            .tag(WatchViewer::class.java, viewer)
            .delete("""{"confirmed":true}""".toRequestBody(jsonType)).build()
        val strict = client.newBuilder().retryOnConnectionFailure(false).followRedirects(false).build()
        val body = strict.newCall(request).awaitBody()
        if (viewer == watchViewer()) {
            removals.emit(viewer to id)
            changed()
        }
        return OttlibJson.decodeFromString(body)
    }

    suspend fun recommendations(id: Long, limit: Int = 24, viewer: WatchViewer? = null): List<Recommendation> =
        get(url("/api/movies/$id/recommendations", viewer).newBuilder().addQueryParameter("limit", limit.toString()).build(), viewer)
    /** Titles like this one that the library does not have. */
    suspend fun titleSuggestions(id: Long): List<TitleSuggestion> = get(url("/api/movies/$id/suggestions"))
    /** What else a person credited in the library acts in that it does not have. */
    suspend fun personSuggestions(name: String): List<TitleSuggestion> =
        get(url("/api/people/suggestions").newBuilder().addQueryParameter("name", name).build())
    /** What there is to read about a title the library does not have; [mediaType] is "movie" or "tv". */
    suspend fun unownedTitle(mediaType: String, tmdbId: String): UnownedTitle = get(url("/api/suggestions/$mediaType/$tmdbId"))
    suspend fun filterOptions(viewer: WatchViewer? = null): MovieFilterOptions = get(url("/api/movies/filter-options", viewer), viewer)
    suspend fun shelves(viewer: WatchViewer? = null): List<ShelfSummary> = get(url("/api/shelves", viewer), viewer)
    suspend fun shelf(id: Long, viewer: WatchViewer? = null): ShelfDetail = get(url("/api/shelves/$id", viewer), viewer)
    /** The plain direct source, or with [request] the server's direct/remux/transcode answer for those capabilities (503 when every transcode slot is busy). */
    suspend fun playbackSource(
        id: Long,
        request: PlaybackRequest? = null,
        viewer: WatchViewer? = null,
        startProgress: Boolean = false,
        queue: dev.ottlib.core.model.QueueContext? = null,
    ): PlaybackSource {
        val builder = url("/api/movies/$id/playback", viewer).newBuilder()
        request?.applyTo(builder)
        queue?.let {
            builder.addQueryParameter("intent", it.intent)
            it.shelfId?.let { shelf -> builder.addQueryParameter("shelfId", shelf.toString()) }
        }
        if (startProgress) builder.addQueryParameter("startProgress", "1")
        return get(builder.build(), viewer)
    }
    /** Stops a remux/transcode session; [sessionUrl] is the server-relative `sessionUrl` of an `hls` source. */
    suspend fun stopSession(sessionUrl: String, viewer: WatchViewer? = null) {
        val target = (if (viewer == null) resolve(sessionUrl) else resolve(sessionUrl, viewer))?.toHttpUrlOrNull() ?: return
        client.newCall(Request.Builder().url(target).tag(WatchViewer::class.java, viewer).delete().build()).awaitBody()
    }
    /** A 202 response is extraction status, not a playable text track. */
    suspend fun awaitEmbeddedSubtitle(path: String, viewer: WatchViewer) {
        val target = url(path, viewer)
        require(target.scheme == viewer.origin.scheme && target.host == viewer.origin.host && target.port == viewer.origin.port)
        val request = Request.Builder().url(target).tag(WatchViewer::class.java, viewer).head().build()
        repeat(12) {
            check(viewer == watchViewer()) { "Viewer changed" }
            val wait = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                client.newCall(request).execute().use { response ->
                    when (response.code) {
                        200 -> null
                        202 -> (response.header("Retry-After")?.toLongOrNull() ?: 1L).coerceIn(1, 5)
                        else -> throw ApiException(response.code, "Embedded captions could not be extracted.")
                    }
                }
            } ?: return
            kotlinx.coroutines.delay(wait * 1000)
        }
        throw ApiException(202, "Captions are still extracting. Try again shortly.")
    }

    suspend fun subtitleOptions(): SubtitleOptions = get(url("/api/subtitles/options"))
    suspend fun searchSubtitles(id: Long, search: SubtitleSearch): SubtitleSearchResponse =
        send("POST", url("/api/movies/$id/subtitles/search"), subtitleRequestJson.encodeToString(SubtitleSearch.serializer(), search))
    suspend fun downloadSubtitle(id: Long, resultId: String): SubtitleDownloadResponse =
        send("POST", url("/api/movies/$id/subtitles/download"), OttlibJson.encodeToString(SubtitleDownloadRequest.serializer(), SubtitleDownloadRequest(resultId)))
    suspend fun nextMovie(id: Long, shelfId: Long? = null, viewer: WatchViewer? = null): Movie? = get(sequenceUrl(url("/api/movies/$id/next", viewer), shelfId), viewer)
    suspend fun complete(id: Long, shelfId: Long? = null, viewer: WatchViewer = requireWatchViewer(), order: PlaybackOrder? = null): Movie {
        val endpoint = sequenceUrl(url("/api/movies/$id/complete", viewer), shelfId)
        val result = if (order == null) post<Movie>(endpoint, viewer) else {
            val payload = OttlibJson.encodeToString(PlaybackCompletion.serializer(), PlaybackCompletion(order))
            send<Movie>("POST", endpoint, payload, viewer)
        }
        watched(viewer, id, result.watched, result.resumePositionMs)
        return result
    }
    private fun sequenceUrl(endpoint: HttpUrl, shelfId: Long?): HttpUrl =
        endpoint.newBuilder().apply { shelfId?.let { addQueryParameter("shelfId", it.toString()) } }.build()

    /** Sets the shared "credits start here" mark at [startMs], or clears it with null; answers the credits the title now resolves to. */
    suspend fun setCreditsMark(id: Long, startMs: Long?): Credits? =
        send<CreditsMarkResult>("PUT", url("/api/movies/$id/credits"), OttlibJson.encodeToString(CreditsMarkRequest.serializer(), CreditsMarkRequest(startMs))).credits
    /** This profile's auto-skip override for the title (an episode: its series), or null for the default; answers the effective value. */
    suspend fun setAutoSkip(id: Long, enabled: Boolean?): Boolean =
        send<AutoSkipOverrideResult>("PUT", url("/api/movies/$id/auto-skip"), OttlibJson.encodeToString(AutoSkipOverrideRequest.serializer(), AutoSkipOverrideRequest(enabled))).autoSkipCredits
    suspend fun autoSkipDefaults(): AutoSkipDefaults = get(url("/api/profiles/current/auto-skip"))
    suspend fun setAutoSkipDefaults(defaults: AutoSkipDefaults): AutoSkipDefaults =
        send("PUT", url("/api/profiles/current/auto-skip"), OttlibJson.encodeToString(AutoSkipDefaults.serializer(), defaults))

    suspend fun setWatched(id: Long, watched: Boolean, viewer: WatchViewer = requireWatchViewer()): Movie {
        check(viewer == watchViewer())
        val payload = OttlibJson.encodeToString(WatchStateUpdate.serializer(), WatchStateUpdate(watched))
        return send<Movie>("PUT", viewer.origin.resolve("/api/movies/$id/watch-state")!!, payload, viewer)
            .also { watched(viewer, id, it.watched, it.resumePositionMs) }
    }
    suspend fun saveProgress(id: Long, update: PlaybackProgressUpdate, viewer: WatchViewer = requireWatchViewer()): PlaybackProgressResult {
        val payload = OttlibJson.encodeToString(PlaybackProgressUpdate.serializer(), update)
        return send<PlaybackProgressResult>("PUT", viewer.origin.resolve("/api/movies/$id/progress")!!, payload, viewer)
            .also {
                if (it.applied && it.watched) watched(viewer, id, true, it.resumePositionMs)
                else if (it.applied && viewer == watchViewer()) progressChanges.tryEmit(viewer)
            }
    }
    suspend fun refreshWatchState(id: Long, viewer: WatchViewer) {
        val current = movie(id, viewer)
        watched(viewer, id, current.watched, current.resumePositionMs)
    }

    suspend fun clearProgress(id: Long, viewer: WatchViewer = requireWatchViewer()) {
        check(viewer == watchViewer())
        val request = Request.Builder().url(url("/api/movies/$id/progress", viewer))
            .tag(WatchViewer::class.java, viewer).delete().build()
        client.newCall(request).awaitBody()
        if (viewer == watchViewer()) {
            clears.emit(viewer to id)
            changed()
        }
    }

    /**
     * Starts a library scan on the server — finds new files and notices removed ones, the same as the web app's Scan
     * button — or returns the scan already running. Refreshing metadata for existing titles is a separate server action
     * and is not started here.
     */
    suspend fun startScan(): ScanStatus = post(url("/api/scan"))
    suspend fun scanStatus(): ScanStatus = get(url("/api/scan/status"))

    /** Always sends exactly one title ID; this client exposes no bulk metadata operation. */
    suspend fun refreshMetadata(id: Long): ScanStatus =
        send("POST", url("/api/movies/metadata-refresh"), OttlibJson.encodeToString(MetadataRefreshRequest.serializer(), MetadataRefreshRequest(listOf(id))))
    suspend fun metadataRefreshStatus(): ScanStatus = get(url("/api/movies/metadata-refresh/status"))
    suspend fun metadataCandidates(id: Long): List<MetadataCandidate> = get(url("/api/movies/$id/candidates"))
    suspend fun searchMetadata(id: Long, title: String): List<MetadataCandidate> =
        send("POST", url("/api/movies/$id/rematch"), OttlibJson.encodeToString(MetadataSearchRequest.serializer(), MetadataSearchRequest(title.trim())))
    suspend fun lookupMetadataImdb(id: Long, imdbId: String): Movie =
        send<Movie>("POST", url("/api/movies/$id/candidates/from-imdb"), OttlibJson.encodeToString(ImdbLookupRequest.serializer(), ImdbLookupRequest(imdbId.trim()))).also { metadataUpdated() }

    suspend fun acceptMetadata(id: Long, candidate: MetadataCandidate, season: Int? = null, episode: Int? = null): Movie {
        val selection = if (candidate.mediaType == "tv") EpisodeSelection(season, episode) else EpisodeSelection()
        return if (candidate.id != null) {
            send<Movie>("POST", url("/api/movies/$id/candidates/${candidate.id}/accept"), OttlibJson.encodeToString(EpisodeSelection.serializer(), selection))
        } else {
            val identity = MetadataSelection(candidate.provider, candidate.providerId, candidate.mediaType, candidate.season, candidate.episode)
            send<Movie>("POST", url("/api/movies/$id/manual-candidates/accept"), OttlibJson.encodeToString(AcceptMetadataRequest.serializer(), AcceptMetadataRequest(identity, selection.season, selection.episode)))
        }.also { metadataUpdated() }
    }
    suspend fun rejectMetadata(id: Long): Movie =
        post<Movie>(url("/api/movies/$id/candidates/reject")).also { metadataUpdated() }

    /** Turns a server-relative path (`/media/posters/x.jpg`, `/api/stream/1`) into an absolute URL on the active server. */
    fun resolve(path: String?): String? = path?.let { baseUrl()?.resolve(it)?.toString() }

    fun resolve(path: String?, viewer: WatchViewer?): String? =
        path?.let { viewer?.origin?.resolve(it)?.toString() }

    private fun url(path: String, viewer: WatchViewer? = null): HttpUrl =
        (viewer?.origin ?: baseUrl() ?: throw IllegalStateException("No Ottlib server selected")).resolve(path)!!

    private suspend inline fun <reified T> get(url: HttpUrl, viewer: WatchViewer? = null): T =
        OttlibJson.decodeFromString(client.newCall(Request.Builder().url(url).tag(WatchViewer::class.java, viewer).get().build()).awaitBody())

    /** A POST with no body and no content type, exactly as the web client sends it (Fastify rejects an empty JSON body). */
    private suspend inline fun <reified T> post(url: HttpUrl, viewer: WatchViewer? = null): T =
        OttlibJson.decodeFromString(client.newCall(Request.Builder().url(url).tag(WatchViewer::class.java, viewer).post(ByteArray(0).toRequestBody()).build()).awaitBody())

    private suspend inline fun <reified T> send(method: String, url: HttpUrl, json: String, viewer: WatchViewer? = null): T =
        OttlibJson.decodeFromString(client.newCall(Request.Builder().url(url).tag(WatchViewer::class.java, viewer).method(method, json.toRequestBody(jsonType)).build()).awaitBody())

    companion object {
        const val DEFAULT_PORT = 8081
        private val explicitPort = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://[^/]+:\\d+")

        /** Accepts `192.168.1.10`, `192.168.1.10:8081`, or a full URL; defaults to http and the server's default port. */
        fun parseServerAddress(input: String): HttpUrl? {
            val trimmed = input.trim().trimEnd('/')
            if (trimmed.isEmpty()) return null
            val withScheme = if ("://" in trimmed) trimmed else "http://$trimmed"
            val parsed = withScheme.toHttpUrlOrNull() ?: return null
            val port = if (explicitPort.containsMatchIn(withScheme)) parsed.port else DEFAULT_PORT
            return parsed.newBuilder().port(port).encodedPath("/").query(null).fragment(null).build()
        }
    }
}
