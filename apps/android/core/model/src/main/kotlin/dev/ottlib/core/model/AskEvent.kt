@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)

package dev.ottlib.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator

/** Historical picks have no stream envelope. The server revalidates each title when reading history. */
@Serializable
@JsonClassDiscriminator("kind")
sealed interface AskPick {
    val pickId: String
    val reason: String

    @Serializable @SerialName("library")
    data class Library(override val pickId: String, override val reason: String, val item: BrowseItem) : AskPick

    @Serializable @SerialName("discover")
    data class Discover(override val pickId: String, override val reason: String, val suggestion: TitleSuggestion) : AskPick
}

@Serializable
enum class AskOutcome {
    @SerialName("complete") Complete,
    @SerialName("partial") Partial,
    @SerialName("cancelled") Cancelled,
    @SerialName("failed") Failed,
}

/** The discriminator applies to the envelope only. BrowseItem.kind describes the title, not the event. */
@Serializable
@JsonClassDiscriminator("kind")
sealed interface AskEvent {
    val v: Int
    val runId: String
    val seq: Int

    @Serializable @SerialName("progress")
    data class Progress(
        override val v: Int, override val runId: String, override val seq: Int, val stage: String,
    ) : AskEvent

    @Serializable @SerialName("library")
    data class Library(
        override val v: Int, override val runId: String, override val seq: Int,
        val pickId: String, val item: BrowseItem, val reason: String,
    ) : AskEvent

    @Serializable @SerialName("discover")
    data class Discover(
        override val v: Int, override val runId: String, override val seq: Int,
        val pickId: String, val suggestion: TitleSuggestion, val reason: String,
    ) : AskEvent

    @Serializable @SerialName("notice")
    data class Notice(
        override val v: Int, override val runId: String, override val seq: Int, val code: String,
        val requestedModel: String? = null, val effectiveModel: String? = null,
    ) : AskEvent

    @Serializable @SerialName("finished")
    data class Finished(
        override val v: Int, override val runId: String, override val seq: Int,
        val outcome: AskOutcome, val libraryCount: Int, val discoverCount: Int,
        val code: String? = null, val retryable: Boolean,
    ) : AskEvent
}
