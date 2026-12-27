package dev.ottlib.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Mirrors packages/shared/src/ask.ts. Only the server knows which CLI login is active. */
const val ASK_TEXT_LIMIT = 1000

@Serializable
data class AskModel(
    val id: String, val name: String, val isDefault: Boolean,
    val efforts: List<String>, val defaultEffort: String?,
)

@Serializable
data class AskProviderInfo(
    val id: String, val state: String, val version: String?, val models: List<AskModel>,
)

@Serializable
data class AskSettings(
    val revision: Long,
    val enabled: Boolean,
    val provider: String,
    val model: String?,
    val effort: String?,
    val fallback: Boolean,
    val libraryLimit: Int,
    val discoverLimit: Int,
    val allowedProfileIds: List<Int>,
)

@Serializable
data class AskSettingsResponse(val settings: AskSettings, val providers: List<AskProviderInfo>)

@Serializable
data class AskStatus(
    val enabled: Boolean, val provider: String, val model: String?, val state: String, val scopes: List<String>,
)

@Serializable
data class AskReference(val pickId: String)

@Serializable
data class AskStart(
    val requestId: String,
    val text: String,
    val scopes: List<String>,
    val unwatched: Boolean,
    @SerialName("private") val privateSearch: Boolean,
    val conversationId: String? = null,
    val reference: AskReference? = null,
    val excludedKeys: List<String>? = null,
)

@Serializable
data class AskRun(val runId: String, val conversationId: String, val expiresAtMs: Long)

@Serializable
data class AskPreferences(val memory: Boolean, val history: Boolean, val personalization: Boolean)

@Serializable
data class AskMemoryUpdate(
    val revision: Long, val likes: List<String>, val avoids: List<String>, val preferences: List<String>,
)

@Serializable
data class AskMemory(
    val revision: Long, val likes: List<String>, val avoids: List<String>, val preferences: List<String>,
    val markdown: String, val hints: List<String>,
)

@Serializable
data class AskFeedback(val pickId: String, val vote: String)

@Serializable
data class AskHistoryEntry(
    val id: String, val conversationId: String, val createdAtMs: Long, val text: String,
    val libraryCount: Int, val discoverCount: Int,
)

@Serializable
data class AskHistory(val entries: List<AskHistoryEntry>)

@Serializable
data class AskHistoryDetail(val entry: AskHistoryEntry, val picks: List<AskPick>)

@Serializable
data class AskReset(val confirm: Boolean)
