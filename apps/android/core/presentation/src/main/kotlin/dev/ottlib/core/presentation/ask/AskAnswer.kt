package dev.ottlib.core.presentation.ask

import dev.ottlib.core.model.AskEvent
import dev.ottlib.core.model.AskOutcome
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.network.AskProtocolException
import java.io.IOException

internal class AskSequenceGap : IOException()

data class AskAnswer(
    val runId: String? = null,
    val sequence: Int = 0,
    val stage: String? = null,
    val picks: List<AskPick> = emptyList(),
    val notices: List<AskEvent.Notice> = emptyList(),
    val outcome: AskOutcome? = null,
    val code: String? = null,
    val retryable: Boolean = false,
) {
    val running get() = stage != null
    val library get() = picks.filterIsInstance<AskPick.Library>()
    val discover get() = picks.filterIsInstance<AskPick.Discover>()

    fun visible(excluded: Set<String>?): AskAnswer {
        if (excluded == null) return copy(picks = emptyList())
        if (excluded.isEmpty()) return this
        return copy(picks = picks.filterNot { pick ->
            pick is AskPick.Library && with(pick.item) {
                key in excluded || "m:$movieId" in excluded || showKey in excluded || seriesId in excluded
            }
        })
    }

    private fun append(pick: AskPick): AskAnswer {
        val duplicate = picks.any { previous ->
            previous.pickId == pick.pickId || when {
                previous is AskPick.Library && pick is AskPick.Library -> previous.item.key == pick.item.key
                previous is AskPick.Discover && pick is AskPick.Discover ->
                    previous.suggestion.mediaType == pick.suggestion.mediaType && previous.suggestion.tmdbId == pick.suggestion.tmdbId
                else -> false
            }
        }
        return if (duplicate) this else copy(picks = picks + pick)
    }

    /** Applying a cursor twice is harmless. Never jump over a missing record. */
    internal fun accept(event: AskEvent): AskAnswer {
        if (event.runId != runId || event.v != 1 || event.seq < 1) throw AskProtocolException()
        if (outcome != null || event.seq <= sequence) return this
        if (event.seq != sequence + 1) throw AskSequenceGap()
        val next = copy(sequence = event.seq)
        return when (event) {
            is AskEvent.Progress -> next.copy(stage = event.stage)
            is AskEvent.Library -> next.append(AskPick.Library(event.pickId, event.reason, event.item))
            is AskEvent.Discover -> next.append(AskPick.Discover(event.pickId, event.reason, event.suggestion))
            is AskEvent.Notice -> if (event.code == "OPTIONAL_EXTENSION" || notices.any { it.code == event.code }) next
                else next.copy(notices = notices + event)
            is AskEvent.Finished -> next.copy(stage = null, outcome = event.outcome, code = event.code, retryable = event.retryable)
        }
    }
}
