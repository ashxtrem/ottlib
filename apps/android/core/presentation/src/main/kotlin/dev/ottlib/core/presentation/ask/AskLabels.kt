package dev.ottlib.core.presentation.ask

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import dev.ottlib.core.model.AskEvent
import dev.ottlib.core.model.AskOutcome
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.presentation.Choice
import dev.ottlib.core.presentation.R.string as S
import java.text.DateFormat
import java.util.Date

fun askDate(timestamp: Long): String = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(timestamp))

fun providerName(id: String) = when (id) {
    "codex" -> "Codex"
    "claude" -> "Claude Code"
    "antigravity" -> "Antigravity"
    else -> id
}

fun askProviderState(state: String): Int = when (state) {
    "ready" -> S.ask_ready
    "not_installed" -> S.ask_missing
    "needs_login" -> S.ask_login
    "unsupported_version" -> S.ask_old_version
    "usage_unverified" -> S.ask_unverified
    "limited" -> S.ask_limited
    else -> S.ask_offline
}

fun askMessage(code: String?): Int = when (code) {
    "MODEL_FALLBACK" -> S.ask_fallback
    "EFFORT_FALLBACK" -> S.ask_effort_fallback
    "REFERENCE_REQUIRED" -> S.ask_reference_required
    "REFERENCE_UNAVAILABLE" -> S.ask_reference_missing
    "NO_MATCHES" -> S.ask_empty
    "TIMEOUT" -> S.ask_timeout
    "LOCAL_ONLY" -> S.ask_local
    "DISCOVERY_UNAVAILABLE" -> S.ask_discover_failed
    "LOCAL_FORMAT_REQUIRED" -> S.ask_local_format
    "MEMORY_SAVE_FAILED" -> S.ask_memory_failed
    "VOICE_UNAVAILABLE" -> S.ask_no_voice
    "BUSY" -> S.ask_busy
    "ACCESS_DENIED" -> S.ask_denied
    "EXPIRED" -> S.ask_expired
    "CONFLICT" -> S.ask_conflict
    "INVALID_INPUT" -> S.ask_bad_input
    "INVALID_PROFILES" -> S.ask_invalid_profiles
    "INVALID_MODEL" -> S.ask_invalid_model
    "TOO_MANY_HIDDEN" -> S.ask_too_many_hidden
    "NOT_INSTALLED" -> S.ask_missing
    "UNSUPPORTED_VERSION" -> S.ask_old_version
    "DISCONNECTED" -> S.ask_disconnected
    "BAD_STREAM", "PROTOCOL_ERROR" -> S.ask_bad_stream
    "NEEDS_LOGIN" -> S.ask_login
    "LIMITED" -> S.ask_limited
    "USAGE_UNVERIFIED" -> S.ask_unverified
    "PROVIDER_FAILED" -> S.ask_failed
    else -> S.ask_unavailable
}

@Composable
fun AskEvent.Notice.message(): String = if (requestedModel != null && effectiveModel != null)
    stringResource(S.ask_model_change, requestedModel!!, effectiveModel!!) else stringResource(askMessage(code))

@Composable
fun AskAnswer.summary(): String = when (outcome) {
    AskOutcome.Complete -> if (picks.isEmpty()) stringResource(S.ask_empty)
        else stringResource(S.ask_complete, library.size, discover.size)
    AskOutcome.Cancelled -> stringResource(S.ask_cancelled)
    AskOutcome.Partial -> stringResource(S.ask_partial)
    AskOutcome.Failed -> stringResource(S.ask_failed)
    null -> if (picks.isNotEmpty() && stage != "reconnecting") stringResource(S.ask_busy_count, picks.size)
        else stringResource(when (stage) {
            "reconnecting" -> S.ask_reconnecting
            "library" -> S.ask_searching
            "ranking" -> S.ask_ranking
            "discovery" -> S.ask_discovery
            "finishing" -> S.ask_finishing
            else -> S.ask_preparing
        })
}

val AskPick.section: Int get() = if (this is AskPick.Library) S.ask_library else S.ask_discover

val AskFactGroup.label: Int get() = when (this) {
    AskFactGroup.Likes -> S.ask_likes
    AskFactGroup.Avoids -> S.ask_avoids
    AskFactGroup.Preferences -> S.ask_preferences
}

val AskErase.label: Int get() = when (this) {
    AskErase.Fact -> S.ask_forget
    AskErase.Memory -> S.ask_clear_memory
    AskErase.History -> S.ask_clear_history
    AskErase.Everything -> S.ask_reset
    AskErase.Exchange -> S.ask_remove
}

val AskErase.confirmation: Int get() = when (this) {
    AskErase.Fact -> S.ask_confirm_fact
    AskErase.Memory -> S.ask_confirm_memory
    AskErase.History -> S.ask_confirm_history
    AskErase.Everything -> S.ask_confirm_reset
    AskErase.Exchange -> S.ask_confirm_exchange
}

enum class AskOption(val label: Int) {
    Model(S.ask_model), Effort(S.ask_effort), Library(S.ask_library_limit), Discover(S.ask_discover_limit);

    fun current(draft: AskSettingsDraft) = with(draft.settings) {
        when (this@AskOption) {
            Model -> model.orEmpty()
            Effort -> effort.orEmpty()
            Library -> libraryLimit.toString()
            Discover -> discoverLimit.toString()
        }
    }

    fun choices(draft: AskSettingsDraft, auto: String): List<Choice<String>> = when (this) {
        Model -> listOf(Choice(auto, "")) + draft.modelChoices
        Effort -> listOf(Choice(auto, "")) + draft.efforts.map { Choice(it, it) }
        Library, Discover -> (1..if (this == Library) 15 else 10).map { Choice(it.toString(), it.toString()) }
    }

    fun select(draft: AskSettingsDraft, value: String): AskSettingsDraft = when (this) {
        Model -> draft.chooseModel(value.ifEmpty { null })
        Effort -> draft.chooseEffort(value.ifEmpty { null })
        Library -> draft.copy(settings = draft.settings.copy(libraryLimit = value.toInt()))
        Discover -> draft.copy(settings = draft.settings.copy(discoverLimit = value.toInt()))
    }
}
