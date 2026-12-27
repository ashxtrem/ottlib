package dev.ottlib.core.presentation.ask

import dev.ottlib.core.model.*
import dev.ottlib.core.network.AskProtocolException
import dev.ottlib.core.network.OttlibJson
import org.junit.Assert.*
import org.junit.Test
import java.io.File

internal fun askFixture(name: String) = File(System.getProperty("contract.fixtures"), "ask-$name.json").readText()
internal inline fun <reified T> askResponse(name: String): T = OttlibJson.decodeFromString(askFixture(name))

class AskStateTest {
    private val events = askResponse<List<AskEvent>>("events")
    private val run = askResponse<AskRun>("run")
    private val first = AskAnswer(runId = run.runId, stage = "preparing")
    private val owned = events.filterIsInstance<AskEvent.Library>().first()
    private val outside = events.filterIsInstance<AskEvent.Discover>().first()

    @Test fun voiceRequiresReviewAndRetainsManualEditsAndOverlongText() {
        val heard = "something lighter ".repeat(12)
        val start = AskDraft(speechAttempt = "one")
        assertFalse(start.inputReady)
        assertEquals(start, start.heard("old", "other profile"))
        val recognized = start.heard("one", heard)
        assertEquals(heard.trim(), recognized.text)
        assertTrue(recognized.inputReady)
        val corrected = recognized.copy(text = recognized.text.replaceFirst("lighter", "funnier"))
        val second = corrected.copy(speechAttempt = "two")
        assertEquals(corrected, second.heard("two", null))
        val preview = second.heard("two", "under 90 minutes")
        assertFalse(preview.inputReady)
        assertEquals(corrected.text, preview.text)
        assertEquals(corrected.text + " under 90 minutes", preview.applyTranscript(true).text)
        assertEquals("under 90 minutes", preview.applyTranscript(false).text)
        val long = start.heard("one", "X".repeat(1001))
        assertEquals(1001, long.text.length)
        assertFalse(long.inputReady)
        assertTrue(long.copy(text = long.text.drop(1)).inputReady)
        assertFalse(corrected.copy(library = false, discover = false).inputReady)
    }

    @Test fun partialResultsDeduplicateAcrossReconnectAndReportVisibleCountOnly() {
        val before = events.take(owned.seq).fold(first, AskAnswer::accept)
        assertEquals(1, before.picks.size)
        assertTrue(before.running)
        assertEquals(before, before.accept(owned))
        val duplicate = owned.copy(seq = owned.seq + 1, pickId = "another-id")
        assertEquals(before.picks, before.accept(duplicate).picks)
        val complete = events.fold(first, AskAnswer::accept)
        assertEquals(AskOutcome.Complete, complete.outcome)
        assertFalse(complete.running)
        assertEquals(2, complete.picks.size)
        assertEquals(complete, complete.accept(events.last()))
        assertTrue(complete.visible(null).picks.isEmpty())
        assertEquals(complete.discover, complete.visible(setOf(owned.item.key)).picks)
        assertEquals(complete.discover, complete.visible(setOf("m:${owned.item.movieId}")).picks)
        assertEquals(complete, complete.visible(emptySet()))
        val series = owned.copy(item = owned.item.copy(showKey = "tv:space"))
        assertTrue(before.copy(picks = emptyList(), sequence = owned.seq - 1).accept(series)
            .visible(setOf("tv:space")).picks.isEmpty())
    }

    @Test fun cursorAndRunMustMatchAndTerminalOutcomesCannotBeReplaced() {
        assertThrows(AskSequenceGap::class.java) { first.accept(outside) }
        assertThrows(AskProtocolException::class.java) { first.accept(owned.copy(runId = "wrong")) }
        assertThrows(AskProtocolException::class.java) { first.accept(owned.copy(v = 2)) }
        val partial = events.dropLast(1).fold(first, AskAnswer::accept)
        val finish = events.last() as AskEvent.Finished
        val cancelled = partial.accept(finish.copy(outcome = AskOutcome.Cancelled))
        assertFalse(cancelled.running)
        assertEquals(AskOutcome.Cancelled, cancelled.accept(finish).outcome)
        assertEquals(2, cancelled.picks.size)
    }

    @Test fun stableReferencesDisambiguateRowsAndNeverCrossIntoPrivateRequests() {
        val answer = events.fold(first, AskAnswer::accept)
        val ask = AskDraft("more like the first one")
        assertEquals(answer.picks, ask.references(answer))
        assertTrue(ask.copy(text = "what was the first movie yesterday").references(answer).isEmpty())
        assertEquals(answer.discover, ask.copy(text = "like the 1st one not in my library").references(answer))
        assertEquals(answer.library, ask.copy(text = "like the first one in my library").references(answer))
        val selected = ask.copy(reference = answer.discover.single())
        val request = selected.request(run.conversationId, listOf("m:99"))
        assertEquals(outside.pickId, request.reference?.pickId)
        assertEquals(run.conversationId, request.conversationId)
        assertTrue(selected.references(answer).isEmpty())
        val private = selected.copy(privateSearch = true).request(run.conversationId, listOf("m:99"))
        assertNull(private.conversationId)
        assertNull(private.reference)
        assertEquals(listOf("m:99"), private.excludedKeys)
        assertNotEquals(private.requestId, request.requestId)
    }

    @Test fun probesPreservePinnedSettingsAndExposeOnlySupportedChoices() {
        val response = askResponse<AskSettingsResponse>("settings")
        val profile = ProfileSummary(2, "Second", "#fff", false, false)
        val original = AskSettingsDraft(response.settings, response.providers, listOf(profile))
        assertEquals(original, original.chooseProvider("antigravity"))
        assertEquals(original, original.chooseModel("unlisted"))
        assertEquals(original, original.chooseEffort("too-high"))
        assertEquals(listOf(1, 2), original.toggleProfile(2).settings.allowedProfileIds)
        assertEquals(original, original.toggleProfile(9))
        val pinned = original.chooseEffort("low")
        val ready = pinned.selected!!
        val unavailable = pinned.checked(ready.copy(state = "needs_login", models = emptyList()), 42)
        assertEquals(pinned.settings, unavailable.settings)
        assertTrue(unavailable.modelUnavailable)
        assertTrue(unavailable.effortUnavailable)
        assertEquals(42L, unavailable.checks["codex"])
        assertTrue(unavailable.modelChoices.isEmpty())
        val fresh = pinned.chooseModel(null)
        assertNull(fresh.settings.model)
        assertNull(fresh.settings.effort)
        assertEquals(listOf("low"), fresh.efforts)
        assertEquals(response.settings.revision, fresh.settings.revision)
        assertEquals(15, AskOption.Library.choices(fresh, "Auto").size)
        assertEquals(10, AskOption.Discover.choices(fresh, "Auto").size)
    }

    @Test fun editsApplyToTheDisplayedRevisionAndAreBounded() {
        val memory = askResponse<AskMemory>("memory").copy(likes = listOf("Old"), avoids = listOf("No gore"))
        val target = AskFactEdit(AskFactGroup.Likes, 0, "  New  ")
        val changed = memory.update(target, false)
        assertEquals(memory.revision, changed.revision)
        assertEquals(listOf("New"), changed.likes)
        assertEquals(memory.avoids, changed.avoids)
        assertTrue(memory.update(target, true).likes.isEmpty())
        assertFalse(target.copy(value = "multi\nline").valid)
        assertFalse(target.copy(value = "a".repeat(161)).valid)
        assertFalse(target.copy(value = " ").valid)
        val full = memory.copy(likes = List(24) { "Item $it" })
        assertThrows(IllegalArgumentException::class.java) { full.update(target.copy(index = null), false) }
    }
}
