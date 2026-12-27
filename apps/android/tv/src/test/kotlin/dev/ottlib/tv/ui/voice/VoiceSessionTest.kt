package dev.ottlib.tv.ui.voice

import org.junit.Assert.*
import org.junit.Test

class VoiceSessionTest {
    private val deliveries = mutableListOf<Pair<String?, Boolean>>()
    private val session = VoiceSession { text, failed -> deliveries.add(text to failed) }

    @Test fun waitForConsentThenDeliverFinalTextOnce() {
        session.start(direct = true, granted = false)
        assertEquals(VoicePhase.Permission, session.phase)
        assertFalse(session.recording)
        session.permission(true)
        val id = session.generation
        assertEquals(VoicePhase.Starting, session.phase)
        session.ready(id)
        assertEquals(VoicePhase.Listening, session.phase)
        session.finishing(id)
        session.ready(id)
        assertEquals(VoicePhase.Finishing, session.phase)
        assertTrue(deliveries.isEmpty())
        session.result(id, "  a short comedy  ")
        session.result(id, "duplicate")
        session.error(id, VoiceIssue.Service)
        assertEquals(listOf("a short comedy" to false), deliveries)
        assertEquals(VoicePhase.Idle, session.phase)
    }

    @Test fun denialDoesNotStartListeningOrSendWordsToTheSystem() {
        session.start(true, false)
        session.permission(false)
        assertEquals(VoicePhase.Failed, session.phase)
        assertEquals(VoiceIssue.Permission, session.issue)
        assertFalse(session.recording)
        assertTrue(deliveries.isEmpty())
        session.cancel()
        session.permission(true)
        assertEquals(VoicePhase.Idle, session.phase)
        assertEquals(null to false, deliveries.single())
    }

    @Test fun retryIgnoresPreviousResultsAndDuplicateButtonPresses() {
        session.start(true, true)
        val old = session.generation
        session.start(true, true)
        assertEquals(old, session.generation)
        session.error(old, VoiceIssue.Network)
        assertFalse(session.recording)
        session.start(true, true)
        session.ready(old)
        session.result(old, "stale")
        session.error(old, VoiceIssue.Service)
        assertEquals(VoicePhase.Starting, session.phase)
        session.result(session.generation, "new")
        assertEquals("new" to false, deliveries.single())
    }

    @Test fun blankTranscriptOffersSystemVoiceWithoutReplacingTheDraft() {
        session.start(true, true)
        session.result(session.generation, " ")
        assertEquals(VoiceIssue.Silence, session.issue)
        assertTrue(deliveries.isEmpty())
        session.start(false, true)
        assertEquals(VoicePhase.External, session.phase)
        session.externalResult("system result", cancelled = false)
        assertEquals("system result" to false, deliveries.single())
    }

    @Test fun leavingScreenDropsLateSpeechAndReleasesNextAttempt() {
        session.start(true, true)
        val old = session.generation
        session.ready(old)
        session.cancel()
        session.cancel()
        session.start(true, true)
        session.result(old, "discard this")
        session.result(session.generation, "next")
        assertEquals(listOf(null to false, "next" to false), deliveries)
    }

    @Test fun systemOnlyDeviceDoesNotAskForMicrophonePermission() {
        session.start(false, false)
        assertEquals(VoicePhase.External, session.phase)
        session.externalResult("ignored", cancelled = true)
        session.start(false, false)
        session.externalResult(null, cancelled = false)
        assertEquals(listOf(null to false, null to true), deliveries)
    }
}
