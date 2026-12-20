package dev.ottlib.core.model

import kotlinx.serialization.Serializable

@Serializable data class CatalogFile(val titleId: String, val seasonId: String?, val peerMovieIds: List<Long>)
@Serializable data class Policy(val ceiling: Int, val allowUnrated: Boolean, val allow: List<Long>, val deny: List<Long>)
@Serializable data class Classification(val age: Int?)
@Serializable data class MediaGrant(val grant: String, val expiresAtMs: Long)
@Serializable data class ActivityReport(val generation: String, val playedMs: Long)
@Serializable data class HistoryItem(
    val movieId: Long, val title: String, val startedAt: String, val completed: Boolean, val viewedMs: Long, val method: String,
)
@Serializable data class History(
    val items: List<HistoryItem>, val total: Long, val viewedMs: Long, val completed: Long, val handoffs: Long,
)
@Serializable data class Marker(
    val kind: String, val startMs: Long, val endMs: Long, val source: String, val confidence: Double,
)
@Serializable data class Markers(val markers: List<Marker>)
@Serializable data class MarkerAnalysis(val candidate: Marker?)
@Serializable data class Invitation(val tvName: String, val code: String, val expiresAtMs: Long)
@Serializable data class RemoteDevice(val tvName: String, val id: String, val deviceName: String, val expiresAtMs: Long)
@Serializable data class RemoteDevices(val devices: List<RemoteDevice>)
@Serializable data class RemoteCommand(
    val action: String, val positionMs: Long? = null, val text: String? = null, val movieId: Long? = null,
)
@Serializable data class RemoteCommands(val commands: List<RemoteCommand>)
