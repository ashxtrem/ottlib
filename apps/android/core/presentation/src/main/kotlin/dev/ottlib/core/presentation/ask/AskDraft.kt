package dev.ottlib.core.presentation.ask

import dev.ottlib.core.model.ASK_TEXT_LIMIT
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.model.AskReference
import dev.ottlib.core.model.AskStart
import java.util.UUID

data class AskDraft(
    val text: String = "",
    val library: Boolean = true,
    val discover: Boolean = true,
    val unwatched: Boolean = false,
    val privateSearch: Boolean = false,
    val reference: AskPick? = null,
    val speechAttempt: String? = null,
    val transcript: String? = null,
) {
    val inputReady get() = text.isNotBlank() && text.length <= ASK_TEXT_LIMIT && (library || discover) &&
        speechAttempt == null && transcript == null

    fun heard(attempt: String, result: String?): AskDraft {
        if (attempt != speechAttempt) return this
        val heard = result?.trim()?.ifEmpty { null }
        return when {
            heard == null -> copy(speechAttempt = null)
            text.isBlank() -> copy(speechAttempt = null, text = heard)
            else -> copy(speechAttempt = null, transcript = heard)
        }
    }

    fun applyTranscript(append: Boolean): AskDraft {
        val heard = transcript ?: return this
        return copy(text = if (append) text.trimEnd() + " " + heard else heard, transcript = null)
    }

    fun request(conversationId: String?, excluded: List<String>): AskStart {
        require(inputReady)
        return AskStart(
            UUID.randomUUID().toString(), text.trim(), listOfNotNull("library".takeIf { library }, "discover".takeIf { discover }),
            unwatched, privateSearch, conversationId.takeUnless { privateSearch },
            reference?.takeUnless { privateSearch }?.let { AskReference(it.pickId) }, excluded,
        )
    }
}

val AskPick.label: String
    get() = when (this) {
        is AskPick.Library -> item.title
        is AskPick.Discover -> suggestion.title
    }

private val ordinals = listOf("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth")
private val whichOne = Regex("""\b(?:the\s+)?(${ordinals.joinToString("|")}|\d{1,2}(?:st|nd|rd|th))\s+(one|pick|result|movie|film|show|title|option|suggestion|recommendation)\b""",
    RegexOption.IGNORE_CASE)
private val historical = Regex("""\b(yesterday|earlier|last time|previous|what was|which was)\b""", RegexOption.IGNORE_CASE)
private val external = Regex("""\b(outside|discover|discovery|external|not in (?:my |the )?library)\b""", RegexOption.IGNORE_CASE)
private val owned = Regex("""\b(library|owned|watch now)\b""", RegexOption.IGNORE_CASE)

/** Prior-turn references have a stable identity even when one section is still growing. */
internal fun AskDraft.references(answer: AskAnswer): List<AskPick> {
    // A question about a past day belongs to server recall, never today's visible row.
    if (privateSearch || reference != null || answer.picks.isEmpty() || historical.containsMatchIn(text)) return emptyList()
    val word = whichOne.find(text)?.groupValues?.get(1) ?: return emptyList()
    val index = word.takeWhile { it.isDigit() }.toIntOrNull()?.minus(1) ?: ordinals.indexOf(word.lowercase())
    val outside = external.containsMatchIn(text)
    return listOfNotNull(
        answer.library.getOrNull(index)?.takeUnless { outside },
        answer.discover.getOrNull(index)?.takeUnless { !outside && owned.containsMatchIn(text) },
    )
}
