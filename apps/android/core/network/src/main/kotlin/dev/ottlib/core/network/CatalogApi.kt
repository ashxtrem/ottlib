package dev.ottlib.core.network

import dev.ottlib.core.model.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/** All catalogue requests pin the same profile token and origin as watched edits. */
class CatalogApi internal constructor(
    private val client: OkHttpClient,
    private val current: () -> WatchViewer?,
    private val changed: () -> Unit,
) {
    private val profile = "profiles/current"
    internal suspend fun call(
        viewer: WatchViewer, path: String, query: Map<String, String?> = emptyMap(),
        method: String = "GET", body: String? = null,
    ): String {
        check(viewer == current())
        val url = viewer.origin.newBuilder().addPathSegment("api").apply {
            path.split('/').forEach { addPathSegment(it) }
            query.forEach { (name, value) -> if (value != null) addQueryParameter(name, value) }
        }.build()
        val payload = body?.toRequestBody("application/json".toMediaType())
            ?: if (method == "PUT" || method == "POST") ByteArray(0).toRequestBody() else null
        val request = Request.Builder().url(url).tag(WatchViewer::class.java, viewer).method(method, payload).build()
        val text = client.newCall(request).awaitBody()
        check(viewer == current())
        if (method != "GET" && (path.startsWith("$profile/") || path.startsWith("seasons/"))) changed()
        return text
    }

    val household = HouseholdApi(this)
    suspend fun file(viewer: WatchViewer, id: Long): CatalogFile =
        OttlibJson.decodeFromString(call(viewer, "catalog/file/$id"))

    suspend fun capabilities(viewer: WatchViewer): Capabilities = OttlibJson.decodeFromString(call(viewer, "capabilities"))
    suspend fun home(viewer: WatchViewer): HomeFeed = OttlibJson.decodeFromString(call(viewer, "home"))
    suspend fun page(viewer: WatchViewer, path: String, query: Map<String, String?>): BrowsePage =
        OttlibJson.decodeFromString(call(viewer, path, query))
    suspend fun title(viewer: WatchViewer, key: String, series: Boolean): TitleDetail =
        OttlibJson.decodeFromString(call(viewer, if (series) "series/$key" else "titles/$key"))

    suspend fun mark(viewer: WatchViewer, id: String, change: SeasonChange): SeasonResult =
        OttlibJson.decodeFromString(call(viewer, "seasons/$id/watch-state", method = "PUT", body = OttlibJson.encodeToString(change)))

    suspend fun membership(viewer: WatchViewer, key: String, add: Boolean): Membership =
        OttlibJson.decodeFromString(call(viewer, "$profile/list/$key", method = if (add) "PUT" else "DELETE"))

    suspend fun preferences(viewer: WatchViewer, values: CatalogPreferences? = null): CatalogPreferences =
        OttlibJson.decodeFromString(call(viewer, "$profile/preferences", method = if (values == null) "GET" else "PATCH",
            body = values?.let { OttlibJson.encodeToString(it) }))

    suspend fun filters(viewer: WatchViewer): List<SavedFilter> = OttlibJson.decodeFromString(call(viewer, "$profile/filters"))
    suspend fun save(viewer: WatchViewer, filter: FilterInput, id: String?): SavedFilter =
        OttlibJson.decodeFromString(call(viewer, if (id == null) "$profile/filters" else "$profile/filters/$id",
            method = if (id == null) "POST" else "PATCH", body = OttlibJson.encodeToString(filter)))

    suspend fun remove(viewer: WatchViewer, id: String) {
        call(viewer, "$profile/filters/$id", method = "DELETE")
    }

    suspend fun next(viewer: WatchViewer, id: Long, context: QueueContext, generation: String?): NextDecision =
        OttlibJson.decodeFromString(call(viewer, "movies/$id/next", mapOf(
            "decision" to "details", "generation" to generation,
            "intent" to context.intent.takeIf { generation == null },
            "shelfId" to context.shelfId?.toString()?.takeIf { generation == null },
        )))
}

fun FilterRules.parameters() = OttlibJson.encodeToJsonElement(FilterRules.serializer(), this)
    .jsonObject.mapValues { it.value.jsonPrimitive.content }
