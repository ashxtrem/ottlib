package dev.ottlib.core.presentation.ask

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.*
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.OttlibJson
import dev.ottlib.core.presentation.catalog.CatalogSession
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.jsonArray
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Drive the shared TV/phone ViewModel through real HTTP, keeping all UI updates on a single test thread. */
@OptIn(ExperimentalCoroutinesApi::class)
class AskViewModelTest {
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val cleanup = CoroutineScope(SupervisorJob() + main)
    private val server = MockWebServer()
    private val api = OttlibApi(OkHttpClient()) { server.url("/") }
    private val valid = MutableStateFlow(true)
    private val runs = AskRuns()
    private val hidden = MutableSharedFlow<List<HiddenTitle>>(replay = 1)
    private val events = OttlibJson.parseToJsonElement(askFixture("events")).jsonArray
    private val run = askResponse<AskRun>("run")
    private val models = mutableListOf<ViewModel>()
    private var refreshes = 0

    @Before fun start() {
        server.start()
        Dispatchers.setMain(main)
    }

    @After fun close() {
        runBlocking(main) {
            models.forEach { it.viewModelScope.cancel() }
            cleanup.cancel()
        }
        Dispatchers.resetMain()
        main.close()
        server.shutdown()
    }

    private fun access(features: Map<String, Int> = mapOf("ask" to 1)): AskAccess {
        val session = CatalogSession(api.watchViewer()!!, Capabilities(
            "test", "epoch", 1, "revision", "catalog", CatalogPermissions(false, true), features,
        ), cacheAllowed = false, groupedBrowse = false)
        return AskAccess(session, "Viewer", api.ask, hidden, valid, { valid.value }, cleanup, { refreshes++ }, runs = runs)
    }

    private suspend fun until(test: () -> Boolean) {
        withTimeout(6_000) { while (!test()) delay(10) }
    }

    private fun json(name: String) = MockResponse().setBody(askFixture(name))

    private fun stream(lines: List<Any>) = MockResponse().setHeader("Content-Type", "application/x-ndjson")
        .setChunkedBody(lines.joinToString("\n", postfix = "\n"), 7)

    private suspend fun viewer(ready: Boolean = true, exclusions: Boolean = true): AskViewModel {
        val status = askFixture("status").replace("\"ready\"", if (ready) "\"ready\"" else "\"usage_unverified\"")
        server.enqueue(MockResponse().setBody(status))
        if (exclusions) hidden.emit(emptyList())
        val vm = AskViewModel(access()).also { models += it }
        until { vm.status != null }
        assertEquals("/api/ask/status", server.takeRequest().path)
        return vm
    }

    @Test fun speechSendReconnectAndReturnUseOneRunAndOneCompletion() = runBlocking(main) {
        val vm = viewer(exclusions = false)
        val attempt = vm.beginSpeech()!!
        val text = "A mystery without gore. ".repeat(9)
        vm.heard(attempt, text)
        val second = vm.beginSpeech()!!
        vm.heard(attempt, "stale")
        vm.heard(second, null)
        assertEquals(text.trim(), vm.draft.text)
        vm.change(vm.draft.copy(text = vm.draft.text.replaceFirst("mystery", "comedy")))
        vm.send()
        assertFalse(vm.canSend)
        assertEquals(1, server.requestCount)
        val hiddenTitle = HiddenTitle("m:99", 99, "Excluded", null, null, false)
        hidden.emit(listOf(hiddenTitle))
        until { vm.canSend }
        server.enqueue(json("run").setResponseCode(202))
        // End a connection after one pick and replay the cursor when the stream resumes.
        server.enqueue(stream(events.take(5)))
        server.enqueue(stream(events.drop(4)))
        vm.send()
        vm.send()
        assertTrue(vm.visible.running)
        until { vm.visible.stage == "reconnecting" }
        assertEquals(1, vm.visible.library.size)
        val focused = vm.visible.library.single()
        vm.focus(focused)
        assertFalse(vm.completion)
        until { !vm.visible.running }
        assertEquals(2, vm.visible.picks.size)
        assertEquals(focused, vm.restoreFocus())
        assertEquals("MODEL_FALLBACK", vm.fallback?.code)
        vm.acknowledgeFallback()
        assertNull(vm.fallback)
        assertTrue(vm.completion)
        vm.acknowledge()
        assertFalse(vm.completion)
        val start = server.takeRequest()
        assertEquals("POST", start.method)
        val sent = OttlibJson.decodeFromString<AskStart>(start.body.readUtf8())
        assertTrue(sent.text.contains("comedy"))
        assertEquals(listOf("m:99"), sent.excludedKeys)
        assertEquals("/api/ask/runs/${run.runId}/events?after=0", server.takeRequest().path)
        assertEquals("/api/ask/runs/${run.runId}/events?after=5", server.takeRequest().path)
        assertEquals(4, server.requestCount)
        hidden.emit(listOf(hiddenTitle.copy(key = focused.item.key)))
        until { vm.visible.library.isEmpty() }
        assertNull(vm.restoreFocus())
        assertEquals(1, vm.visible.discover.size)
    }

    @Test fun anEditFromBeforeSpeechCompletedCannotReopenTheSpeechAttempt() = runBlocking(main) {
        val vm = viewer()
        val token = vm.beginSpeech()!!
        val edit = vm::editText
        assertTrue(vm.heard(token, "a light drama"))
        edit("a light mystery")
        assertFalse(vm.heard(token, "stale response"))
        assertNull(vm.draft.speechAttempt)
        assertEquals("a light mystery", vm.draft.text)
        assertTrue(vm.canSend)
    }

    @Test fun speechWaitsForPolicyAndOnlyTheOriginalViewerCanReceiveItOnce() = runBlocking(main) {
        val vm = viewer()
        val speech = AskSpeech()
        assertTrue(speech.begin(vm))
        speech.finish("A short mystery", false)
        assertEquals("", vm.draft.text)
        assertNotNull(vm.draft.speechAttempt)
        assertTrue(speech.deliver(vm))
        assertFalse(speech.deliver(vm))
        assertNull(vm.draft.speechAttempt)
        assertEquals("A short mystery", vm.draft.text)
        assertTrue(speech.begin(vm))
        speech.finish("Private words", false)
        valid.value = false
        assertFalse(speech.deliver(vm))
        assertNull(vm.draft.transcript)
        until { vm.invalid }
        assertEquals("", vm.draft.text)
        assertEquals(1, server.requestCount)
    }

    @Test fun leavingPrivateDiscardsDraftTranscriptAndLateRecognition() = runBlocking(main) {
        val vm = viewer()
        vm.change(vm.draft.copy(privateSearch = true, text = "Private draft", discover = false))
        vm.heard(vm.beginSpeech()!!, "Private transcript")
        assertNotNull(vm.draft.transcript)
        vm.change(vm.draft.copy(privateSearch = false))
        assertEquals(AskDraft(discover = false), vm.draft)
        vm.change(vm.draft.copy(privateSearch = true, text = "Another private draft"))
        val speech = AskSpeech()
        assertTrue(speech.begin(vm))
        vm.change(vm.draft.copy(privateSearch = false))
        speech.finish("Private speech", false)
        assertFalse(speech.deliver(vm))
        assertEquals(AskDraft(discover = false), vm.draft)
        vm.send()
        assertEquals(1, server.requestCount)
    }

    @Test fun retryKeepsTheSubmittedReferenceConversationAndScopesWithFreshExclusions() = runBlocking(main) {
        val vm = viewer()
        server.enqueue(json("run"))
        server.enqueue(stream(events))
        vm.change(vm.draft.copy(text = "A mystery"))
        vm.send()
        until { vm.completion }
        repeat(2) { server.takeRequest() }

        val pick = vm.visible.discover.single()
        vm.moreLike(pick, "Another one like that")
        vm.change(vm.draft.copy(discover = false, unwatched = true))
        server.enqueue(json("run"))
        server.enqueue(stream(events.dropLast(1) + events.last().toString()
            .replace("complete", "partial").replace("false", "true")))
        vm.send()
        until { vm.visible.retryable }
        val original = OttlibJson.decodeFromString<AskStart>(server.takeRequest().body.readUtf8())
        server.takeRequest()
        assertEquals(pick.pickId, original.reference?.pickId)
        assertEquals(run.conversationId, original.conversationId)
        vm.change(vm.draft.copy(text = "Next draft", library = false, discover = true, unwatched = false))
        hidden.emit(listOf(HiddenTitle("m:1", 1, "Hidden", null, null, false)))
        until { vm.visible.library.isEmpty() }
        server.enqueue(json("run"))
        server.enqueue(stream(events))
        vm.retry()
        until { vm.completion }
        val retried = OttlibJson.decodeFromString<AskStart>(server.takeRequest().body.readUtf8())
        assertNotEquals(original.requestId, retried.requestId)
        assertEquals(original.copy(requestId = retried.requestId, excludedKeys = listOf("m:1")), retried)
        assertEquals("Next draft", vm.draft.text)
        assertTrue(vm.visible.library.isEmpty())
    }

    @Test fun unavailableProviderStillAllowsLocalPicksAndStopPreservesThem() = runBlocking(main) {
        val vm = viewer(ready = false)
        vm.change(vm.draft.copy(text = "Just the library", discover = false))
        assertTrue(vm.canSend)
        server.enqueue(json("run"))
        server.enqueue(stream(events.take(5)))
        server.enqueue(MockResponse().setResponseCode(204))
        vm.send()
        until { vm.visible.stage == "reconnecting" }
        vm.stop()
        vm.stop()
        until { server.requestCount == 4 }
        server.takeRequest()
        server.takeRequest()
        assertEquals("DELETE", server.takeRequest().method)
        assertEquals(AskOutcome.Cancelled, vm.visible.outcome)
        assertEquals(1, vm.visible.picks.size)
        assertFalse(vm.completion)
    }

    @Test fun stopDuringCreationCancelsAcceptedIdWithoutOpeningStream() = runBlocking(main) {
        val vm = viewer()
        server.enqueue(json("run").setBodyDelay(300, TimeUnit.MILLISECONDS))
        server.enqueue(MockResponse().setResponseCode(204))
        vm.change(vm.draft.copy(text = "A short film"))
        vm.send()
        until { server.requestCount == 2 }
        vm.stop()
        until { server.requestCount == 3 }
        assertEquals("POST", server.takeRequest().method)
        assertEquals("DELETE", server.takeRequest().method)
        assertEquals(AskOutcome.Cancelled, vm.visible.outcome)
    }

    @Test fun losingAccessDeletesTheCapturedRunEvenAfterItIsNoLongerCurrent() = runBlocking(main) {
        val vm = viewer()
        server.enqueue(json("run"))
        server.enqueue(stream(events.take(5)))
        server.enqueue(MockResponse().setResponseCode(204))
        vm.change(vm.draft.copy(text = "A short film"))
        vm.send()
        until { vm.visible.stage == "reconnecting" }
        valid.value = false
        until { vm.invalid && server.requestCount == 4 }
        repeat(2) { server.takeRequest() }
        val release = server.takeRequest()
        assertEquals("DELETE", release.method)
        assertEquals("/api/ask/runs/${run.runId}", release.path)
        assertTrue(vm.visible.picks.isEmpty())
    }

    @Test fun profileDeselectWaitsForTheLateRunIdAndItsDeletion() = runBlocking(main) {
        val vm = viewer()
        server.enqueue(json("run").setBodyDelay(300, TimeUnit.MILLISECONDS))
        server.enqueue(MockResponse().setResponseCode(204))
        vm.change(vm.draft.copy(text = "A short film"))
        vm.send()
        until { server.requestCount == 2 }
        runs.beforeDeselect(vm.session.viewer)
        assertEquals(3, server.requestCount)
        assertEquals("POST", server.takeRequest().method)
        assertEquals("DELETE", server.takeRequest().method)
        valid.value = false
        until { vm.invalid }
        assertEquals(3, server.requestCount)
    }

    @Test fun restoreFeedbackPrivateAndViewerSwitchNeverReusePrivateContext() = runBlocking(main) {
        val vm = viewer()
        server.enqueue(json("history"))
        server.enqueue(json("detail"))
        vm.showHistory()
        until { !vm.historyBusy }
        val entry = vm.history!!.single()
        vm.restore(entry.id)
        until { !vm.historyBusy }
        assertNull(vm.history)
        assertEquals(entry.text, vm.question)
        val pick = vm.visible.library.first()
        repeat(2) { server.enqueue(MockResponse().setResponseCode(204)) }
        vm.vote(pick, "like")
        until { vm.pendingVote == null }
        assertEquals("like", vm.votes[pick.pickId])
        vm.vote(pick, "like")
        until { vm.pendingVote == null }
        assertTrue(vm.votes.isEmpty())
        vm.moreLike(pick, "More like this one")
        assertNotNull(vm.draft.reference)
        vm.change(vm.draft.copy(privateSearch = true))
        assertTrue(vm.visible.picks.isEmpty())
        assertNull(vm.draft.reference)
        vm.vote(pick, "like")
        vm.showHistory()
        assertNull(vm.history)
        assertEquals(5, server.requestCount)
        val attempt = vm.beginSpeech()!!
        valid.value = false
        until { vm.invalid }
        vm.heard(attempt, "Other viewer")
        assertEquals("", vm.draft.text)
        assertTrue(vm.visible.picks.isEmpty())
        assertFalse(vm.canSend)
        assertEquals(5, server.requestCount)
    }

    @Test fun personalSettingsAreSeparateAndAStaleRevisionIsNeverRetried() = runBlocking(main) {
        server.enqueue(json("preferences"))
        server.enqueue(json("memory"))
        val access = access(mapOf("ask" to 1, "askAdmin" to 1))
        val vm = AskSettingsViewModel(access, maintenance = false).also { models += it }
        until { !vm.busy }
        assertTrue(vm.personal)
        assertFalse(vm.owner)
        assertNull(vm.admin)
        assertEquals(2, server.requestCount)
        assertFalse(access.session.enabled)
        assertTrue(access.session.canAsk)
        assertFalse(access.session.copy(capabilities = access.session.capabilities.copy(features = mapOf(
            "restricted" to 1, "ask" to 1, "askAdmin" to 1,
        ))).canAsk)
        server.enqueue(MockResponse().setResponseCode(409).setBody("""{"error":"REVISION_CONFLICT"}"""))
        vm.editFact(AskFactEdit(AskFactGroup.Likes, null, "Quiet dramas"))
        vm.saveFact()
        until { !vm.busy }
        assertEquals("CONFLICT", vm.issue)
        assertEquals("Quiet dramas", vm.edit?.value)
        assertEquals(3, server.requestCount)
        server.takeRequest()
        server.takeRequest()
        val edit = server.takeRequest()
        assertEquals("PUT", edit.method)
        assertEquals("/api/ask/memory", edit.path)
        assertEquals(vm.memory?.revision, OttlibJson.decodeFromString<AskMemoryUpdate>(edit.body.readUtf8()).revision)
    }

    @Test fun clearingProfileDataInvalidatesThePreviousScreen() = runBlocking(main) {
        val access = access()
        hidden.emit(emptyList())
        server.enqueue(json("status"))
        val vm = AskViewModel(access).also { models += it }
        until { vm.status != null }
        vm.change(vm.draft.copy(text = "A pending search"))
        server.enqueue(json("preferences"))
        server.enqueue(json("memory"))
        val settings = AskSettingsViewModel(access, false).also { models += it }
        until { !settings.busy }
        server.enqueue(MockResponse().setResponseCode(204))
        server.enqueue(json("preferences"))
        server.enqueue(json("memory"))
        settings.erase(AskErase.Everything)
        until { !settings.busy && vm.draft.text.isEmpty() }
        assertTrue(settings.saved)
        repeat(3) { server.takeRequest() }
        val reset = server.takeRequest()
        assertEquals("/api/ask/reset", reset.path)
        assertEquals("""{"confirm":true}""", reset.body.readUtf8())
    }

    @Test fun tooManyDeviceExclusionsNeverStartAnIncompleteSearch() = runBlocking(main) {
        val vm = viewer(exclusions = false)
        hidden.emit(List(2_001) { HiddenTitle("m:$it", it.toLong(), "Title", null, null, false) })
        vm.change(vm.draft.copy(text = "An old classic"))
        until { vm.canSend }
        vm.send()
        assertEquals("TOO_MANY_HIDDEN", vm.issue)
        assertFalse(vm.visible.running)
        assertEquals(1, server.requestCount)
    }

    @Test fun onlyExplicitOwnerActionProbesAndSaveRefreshesPermissions() = runBlocking(main) {
        server.enqueue(json("settings"))
        server.enqueue(MockResponse().setBody("""[{"id":1,"name":"Viewer","color":"#fff","isOwner":true,"hasPin":true}]"""))
        val vm = AskSettingsViewModel(access(mapOf("askAdmin" to 1)), maintenance = true).also { models += it }
        until { !vm.busy }
        assertEquals("/api/ask/settings", server.takeRequest().path)
        assertEquals("/api/profiles", server.takeRequest().path)
        assertTrue(vm.owner)
        assertFalse(vm.personal)
        assertNull(vm.memory)
        assertTrue(vm.admin!!.checks.isEmpty())
        server.enqueue(json("provider"))
        vm.probe("codex")
        until { !vm.busy }
        assertEquals("/api/ask/providers/codex/probe", server.takeRequest().path)
        assertTrue(vm.admin!!.checks.isNotEmpty())
        val draft = vm.admin!!.chooseModel(null)
        vm.change(draft)
        server.enqueue(json("settings"))
        vm.save()
        until { !vm.busy }
        val saving = server.takeRequest()
        assertEquals("PUT", saving.method)
        assertEquals(draft.settings, OttlibJson.decodeFromString<AskSettings>(saving.body.readUtf8()))
        assertTrue(vm.saved)
        assertEquals(1, refreshes)
    }
}
