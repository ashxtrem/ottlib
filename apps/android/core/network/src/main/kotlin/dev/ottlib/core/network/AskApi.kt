package dev.ottlib.core.network

import dev.ottlib.core.model.*
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.encodeToString
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** Uses the existing device, bearer and profile interceptors. A POST must never follow a redirect or silently retry. */
class AskApi internal constructor(client: OkHttpClient, private val current: () -> WatchViewer?) {
    private val http = client.newBuilder().cache(null).retryOnConnectionFailure(false)
        .followRedirects(false).followSslRedirects(false).build()
    private val api = CatalogApi(http, current) { }

    private suspend inline fun <reified T> read(
        viewer: WatchViewer, route: String, method: String = "GET", payload: String? = null,
    ): T = OttlibJson.decodeFromString(api.call(viewer, "ask/$route", method = method, body = payload))

    suspend fun status(viewer: WatchViewer): AskStatus = read(viewer, "status")
    suspend fun settings(viewer: WatchViewer): AskSettingsResponse = read(viewer, "settings")
    suspend fun saveSettings(viewer: WatchViewer, settings: AskSettings): AskSettingsResponse =
        read(viewer, "settings", "PUT", OttlibJson.encodeToString(settings))

    suspend fun profiles(viewer: WatchViewer): List<ProfileSummary> = OttlibJson.decodeFromString(api.call(viewer, "profiles"))

    suspend fun probe(viewer: WatchViewer, provider: String): AskProviderInfo {
        require(provider in setOf("codex", "claude", "antigravity"))
        return read(viewer, "providers/$provider/probe", "POST")
    }

    suspend fun start(viewer: WatchViewer, start: AskStart): AskRun {
        if (viewer != current()) throw AskViewerChanged()
        val body = OttlibJson.encodeToString(start).toRequestBody("application/json".toMediaType())
        val request = runRequest(viewer).post(body).build()
        // The usual catalogue post-response guard would discard a late 202 before we could release its ID.
        val accepted = OttlibJson.decodeFromString<AskRun>(http.newCall(request).awaitBody())
        if (viewer != current()) {
            stop(viewer, accepted.runId)
            throw AskViewerChanged()
        }
        return accepted
    }

    fun events(viewer: WatchViewer, id: String, after: Int): Flow<AskEvent> {
        require(after >= 0)
        val url = viewer.origin.newBuilder().addPathSegments("api/ask/runs").addPathSegment(checkedId(id))
            .addPathSegment("events").addQueryParameter("after", after.toString()).build()
        val request = Request.Builder().url(url).tag(WatchViewer::class.java, viewer)
            .header("Accept", "application/x-ndjson").header("Cache-Control", "no-store").build()
        return askEvents(http, request, id) { current() == viewer }
    }

    suspend fun stop(viewer: WatchViewer, id: String) {
        http.newCall(runRequest(viewer, id).delete().build()).awaitBody()
    }

    /** A late DELETE keeps the original origin and session, including a captured absence of a token. */
    private fun runRequest(viewer: WatchViewer, id: String? = null): Request.Builder {
        val url = viewer.origin.newBuilder().addPathSegments("api/ask/runs")
        if (id != null) url.addPathSegment(checkedId(id))
        return Request.Builder().url(url.build()).tag(WatchViewer::class.java, viewer.copy(sessionCaptured = true))
    }

    suspend fun history(viewer: WatchViewer): AskHistory = read(viewer, "history")
    suspend fun exchange(viewer: WatchViewer, id: String): AskHistoryDetail = read(viewer, "history/${checkedId(id)}")
    suspend fun forget(viewer: WatchViewer, id: String? = null) {
        val path = if (id == null) "ask/history" else "ask/history/${checkedId(id)}"
        api.call(viewer, path, method = "DELETE")
    }

    suspend fun feedback(viewer: WatchViewer, feedback: AskFeedback) {
        api.call(viewer, "ask/feedback", method = "PUT", body = OttlibJson.encodeToString(feedback))
    }

    suspend fun memory(viewer: WatchViewer): AskMemory = read(viewer, "memory")
    suspend fun saveMemory(viewer: WatchViewer, changes: AskMemoryUpdate): AskMemory =
        read(viewer, "memory", "PUT", OttlibJson.encodeToString(changes))

    suspend fun clearMemory(viewer: WatchViewer) {
        api.call(viewer, "ask/memory", method = "DELETE")
    }

    suspend fun preferences(viewer: WatchViewer): AskPreferences = read(viewer, "preferences")
    suspend fun savePreferences(viewer: WatchViewer, prefs: AskPreferences): AskPreferences =
        read(viewer, "preferences", "PATCH", OttlibJson.encodeToString(prefs))

    suspend fun reset(viewer: WatchViewer) {
        api.call(viewer, "ask/reset", method = "POST", body = OttlibJson.encodeToString(AskReset(true)))
    }

    private fun checkedId(id: String) = id.also { require(uuid.matches(it)) }
    private val uuid = Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")
}
