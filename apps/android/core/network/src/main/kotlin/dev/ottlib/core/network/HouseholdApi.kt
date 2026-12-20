package dev.ottlib.core.network

import dev.ottlib.core.model.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.util.UUID

class HouseholdApi internal constructor(private val catalog: CatalogApi) {
    private val history = "profiles/current/history"
    private val sessions = "remote-sessions"

    suspend fun history(v: WatchViewer, offset: Int, from: Long?, to: Long?): History =
        OttlibJson.decodeFromString(catalog.call(v, history, mapOf(
            "offset" to offset.toString(), "fromMs" to from?.toString(), "toMs" to to?.toString(),
        )))

    suspend fun clear(v: WatchViewer) {
        catalog.call(v, history, mapOf("confirm" to "true"), "DELETE")
    }

    suspend fun activity(v: WatchViewer, id: Long, report: ActivityReport) {
        catalog.call(v, "movies/$id/activity", method = "PUT", body = OttlibJson.encodeToString(report))
    }

    suspend fun markers(v: WatchViewer, id: Long): Markers =
        OttlibJson.decodeFromString(catalog.call(v, "movies/$id/markers"))

    suspend fun grant(v: WatchViewer, id: Long): MediaGrant =
        OttlibJson.decodeFromString(catalog.call(v, "movies/$id/media-grant", method = "POST"))

    suspend fun invite(v: WatchViewer, name: String): Invitation =
        OttlibJson.decodeFromString(catalog.call(v, "pairings", method = "POST",
            body = OttlibJson.encodeToString(mapOf("tvName" to name))))

    suspend fun confirm(v: WatchViewer, name: String, code: String, device: String): RemoteDevice =
        OttlibJson.decodeFromString(catalog.call(v, "pairings/confirm", method = "POST",
            body = OttlibJson.encodeToString(mapOf("tvName" to name, "code" to code, "deviceName" to device))))

    suspend fun devices(v: WatchViewer): RemoteDevices = OttlibJson.decodeFromString(catalog.call(v, sessions))
    suspend fun revoke(v: WatchViewer, id: String) { catalog.call(v, "$sessions/$id", method = "DELETE") }
    suspend fun receive(v: WatchViewer): RemoteCommands = OttlibJson.decodeFromString(catalog.call(v, "$sessions/commands"))

    suspend fun send(v: WatchViewer, id: String, command: RemoteCommand) {
        val body = buildJsonObject {
            put("action", command.action)
            put("commandId", UUID.randomUUID().toString())
            command.positionMs?.let { put("positionMs", it) }
            command.text?.let { put("text", it) }
            command.movieId?.let { put("movieId", it) }
        }
        catalog.call(v, "$sessions/$id/commands", method = "POST", body = body.toString())
    }
}
