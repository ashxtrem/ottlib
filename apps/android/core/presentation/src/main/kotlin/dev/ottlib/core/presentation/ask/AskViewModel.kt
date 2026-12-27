package dev.ottlib.core.presentation.ask

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.*
import dev.ottlib.core.network.ApiException
import dev.ottlib.core.network.AskProtocolException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.util.UUID

/** Scoped to the Ask destination, including the time spent visiting details or the player. */
class AskViewModel(private val access: AskAccess) : ViewModel() {
    val name = access.name
    val session = access.session
    var draft by mutableStateOf(AskDraft())
        private set
    var status by mutableStateOf<AskStatus?>(null)
        private set
    var question by mutableStateOf("")
        private set
    private var answer by mutableStateOf(AskAnswer())
    private var exclusions by mutableStateOf<List<String>?>(null)
    private var hidden by mutableStateOf<Set<String>?>(null)
    val visible get() = answer.visible(hidden)
    val canSend get() = !answer.running && !historyBusy && draft.inputReady && exclusions != null && !invalid &&
        status?.enabled == true && draft.requestedScopesAvailable()
    var invalid by mutableStateOf(false)
        private set
    var issue by mutableStateOf<String?>(null)
        private set
    var completion by mutableStateOf(false)
        private set
    var fallback by mutableStateOf<AskEvent.Notice?>(null)
        private set
    var ambiguous by mutableStateOf<List<AskPick>>(emptyList())
        private set
    var votes by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var history by mutableStateOf<List<AskHistoryEntry>?>(null)
        private set
    var historyBusy by mutableStateOf(false)
        private set
    var pendingVote by mutableStateOf<String?>(null)
        private set
    var lastFocusedId: String? = null
        private set
    private var lastFocusedIndex = 0
    private var focusedLibrary = true
    private var conversation: String? = null
    private var submitted: AskStart? = null
    private var reader: AskRunReader? = null
    private var reading: Job? = null
    private var statusJob: Job? = null
    private var historyJob: Job? = null
    private var voteJob: Job? = null
    private var exchange: String? = null

    init {
        viewModelScope.launch {
            access.resets.collect { scope ->
                if (scope == session.scope && live()) {
                    closeHistory()
                    newConversation()
                }
            }
        }
        viewModelScope.launch {
            access.valid.first { !it }
            revoke()
        }
        viewModelScope.launch {
            access.hidden.collect { titles ->
                if (invalid) return@collect
                hidden = titles.flatMap { listOf(it.key, "m:${it.id}") }.toSet()
                exclusions = titles.map { it.key }.distinct()
                if (draft.reference?.pickId != null && visible.picks.none { it.pickId == draft.reference?.pickId }) {
                    draft = draft.copy(reference = null)
                }
            }
        }
        refresh()
    }

    fun refresh() {
        if (!live() || statusJob?.isActive == true) return
        statusJob = viewModelScope.launch {
            try {
                val value = access.api.status(access.viewer)
                if (!live()) return@launch
                if (!value.enabled) { revoke(); return@launch }
                val initial = status == null
                status = value
                val library = "library" in value.scopes
                val discover = "discover" in value.scopes
                val reset = initial || !(draft.library && library || draft.discover && discover)
                draft = draft.copy(library = library && (draft.library || reset), discover = discover && (draft.discover || reset))
                if (initial) issue = null
            } catch (e: Exception) { problem(e) }
        }
    }

    private fun AskDraft.requestedScopesAvailable() =
        (!library || "library" in status?.scopes.orEmpty()) && (!discover || "discover" in status?.scopes.orEmpty())

    fun change(value: AskDraft) {
        if (invalid) return
        if (draft.privateSearch != value.privateSearch) {
            if (answer.running) return
            resetConversation()
            draft = if (value.privateSearch) value.copy(reference = null)
            else value.copy(text = "", reference = null, transcript = null, speechAttempt = null)
        } else draft = value
        ambiguous = emptyList()
    }

    fun beginSpeech(): String? {
        if (!live() || draft.speechAttempt != null || draft.transcript != null) return null
        val id = UUID.randomUUID().toString()
        change(draft.copy(speechAttempt = id))
        return id
    }

    fun heard(attempt: String, text: String?, failed: Boolean = false): Boolean {
        if (!live() || draft.speechAttempt != attempt) return false
        change(draft.heard(attempt, text))
        if (failed) issue = "VOICE_UNAVAILABLE"
        return true
    }

    fun selectReference(pick: AskPick?) {
        if (draft.privateSearch || (pick != null && pick !in visible.picks)) return
        change(draft.copy(reference = pick))
    }

    fun focus(pick: AskPick) {
        val list = if (pick is AskPick.Library) visible.library else visible.discover
        val index = list.indexOfFirst { it.pickId == pick.pickId }
        if (index < 0) return
        lastFocusedId = pick.pickId
        lastFocusedIndex = index
        focusedLibrary = pick is AskPick.Library
    }

    fun restoreFocus(): AskPick? {
        val id = lastFocusedId ?: return null
        val list = if (focusedLibrary) visible.library else visible.discover
        return list.firstOrNull { it.pickId == id } ?: list.getOrNull(lastFocusedIndex.coerceAtMost(list.lastIndex))
    }

    fun moreLike(pick: AskPick, suggestion: String) {
        if (draft.privateSearch || pick !in visible.picks) return
        change(draft.copy(reference = pick, text = draft.text.ifBlank { suggestion }))
    }

    fun send() {
        if (!canSend || !live()) return
        val excluded = checkedExclusions() ?: return
        val options = draft.references(visible)
        if (options.size > 1) { ambiguous = options; return }
        if (options.size == 1) selectReference(options.first())
        val request = draft.request(conversation, excluded)
        draft = draft.copy(text = "", reference = null)
        submit(request)
    }

    private fun checkedExclusions(): List<String>? {
        val excluded = exclusions ?: return null
        if (excluded.size > 2_000) { issue = "TOO_MANY_HIDDEN"; return null }
        if (excluded.any { it.isEmpty() || it.length > 200 }) { issue = "INVALID_INPUT"; return null }
        return excluded
    }

    private fun submit(request: AskStart) {
        releasePrivateRun()
        submitted = request
        ambiguous = emptyList()
        question = request.text
        exchange = null
        issue = null
        clearVotes()
        completion = false
        fallback = null
        answer = AskAnswer(stage = "preparing")
        lastFocusedId = null
        lastFocusedIndex = 0
        val run = AskRunReader(access)
        reader = run
        reading = viewModelScope.launch {
            try {
                run.read(request, onStart = {
                    answer = answer.copy(runId = it.runId)
                    if (!request.privateSearch) conversation = it.conversationId
                }, onEvent = {
                    answer = answer.accept(it)
                    if (it is AskEvent.Notice && it.code == "MODEL_FALLBACK" && it in answer.notices) fallback = it
                    if (it is AskEvent.Finished) completion = it.outcome == AskOutcome.Complete
                }, reconnecting = { answer = answer.copy(stage = "reconnecting") })
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!live()) return@launch
                if (e.askError() == "ACCESS_DENIED") { revoke(); return@launch }
                run.stop()
                answer = answer.copy(stage = null, code = e.askError(),
                    outcome = if (answer.picks.isEmpty()) AskOutcome.Failed else AskOutcome.Partial,
                    retryable = e !is AskProtocolException && (e !is ApiException || e.statusCode != 400))
            }
        }
    }

    // A keyboard callback can arrive between receiving speech and rendering the next frame.
    // Apply it to the latest draft so it cannot reinstate the pending speech token.
    fun editText(text: String) = change(draft.copy(text = text))

    fun editQuestion() = editText(question)

    fun retry() {
        val previous = submitted ?: return
        val current = status ?: return
        if (!live() || answer.running || !answer.retryable || historyBusy || draft.speechAttempt != null ||
            draft.transcript != null || previous.privateSearch != draft.privateSearch || !current.enabled) return
        if (!current.scopes.containsAll(previous.scopes)) { issue = "UNAVAILABLE"; return }
        val excluded = checkedExclusions() ?: return
        submit(previous.copy(requestId = UUID.randomUUID().toString(), excludedKeys = excluded))
    }

    fun stop() {
        if (!answer.running) return
        reader?.stop()
        reading?.cancel()
        completion = false
        answer = answer.copy(stage = null, outcome = AskOutcome.Cancelled)
    }

    fun acknowledge() { completion = false }
    fun acknowledgeFallback() { fallback = null }
    fun dismissIssue() { issue = null }

    fun newConversation() {
        resetConversation()
        draft = draft.copy(text = "", reference = null, transcript = null, speechAttempt = null)
    }

    private fun resetConversation() {
        stop()
        releasePrivateRun()
        conversation = null
        submitted = null
        exchange = null
        answer = AskAnswer()
        question = ""
        issue = null
        clearVotes()
        ambiguous = emptyList()
        lastFocusedId = null
        lastFocusedIndex = 0
        completion = false
        fallback = null
    }

    private fun releasePrivateRun() {
        if (draft.privateSearch) reader?.stop()
        reader = null
    }

    fun vote(pick: AskPick, vote: String) {
        if (!live() || draft.privateSearch || pick !in visible.picks || pendingVote != null) return
        pendingVote = pick.pickId
        val next = if (votes[pick.pickId] == vote) "clear" else vote
        voteJob = viewModelScope.launch {
            try {
                access.api.feedback(access.viewer, AskFeedback(pick.pickId, next))
                if (live()) votes = if (next == "clear") votes - pick.pickId else votes + (pick.pickId to next)
            } catch (e: Exception) { problem(e) }
            finally { if (pendingVote == pick.pickId) pendingVote = null }
        }
    }

    private fun clearVotes() {
        voteJob?.cancel()
        pendingVote = null
        votes = emptyMap()
    }

    fun showHistory() {
        if (draft.privateSearch || answer.running) return
        history = emptyList()
        historyAction { history = access.api.history(access.viewer).entries }
    }

    fun closeHistory() {
        historyJob?.cancel()
        historyBusy = false
        history = null
    }

    fun restore(id: String) = historyAction {
        val detail = access.api.exchange(access.viewer, id)
        if (!live()) return@historyAction
        newConversation()
        exchange = detail.entry.id
        conversation = detail.entry.conversationId
        question = detail.entry.text
        answer = AskAnswer(picks = detail.picks, outcome = AskOutcome.Complete)
        history = null
    }

    fun forget(id: String?) = historyAction {
        access.api.forget(access.viewer, id)
        if (!live()) return@historyAction
        if (id == null || id == exchange || history?.any { it.id == id && it.conversationId == conversation } == true) {
            newConversation()
        }
        history = history.orEmpty().filter { id != null && it.id != id }
    }

    private fun historyAction(action: suspend () -> Unit) {
        if (history == null || historyBusy || !live()) return
        issue = null
        historyBusy = true
        historyJob = viewModelScope.launch {
            try { action() } catch (e: Exception) { problem(e) }
            finally { historyBusy = false }
        }
    }

    private fun live() = !invalid && access.current()

    private fun problem(e: Exception) {
        if (e is CancellationException) throw e
        if (!live() || e.askError() == "ACCESS_DENIED") revoke()
        else issue = e.askError()
    }

    private fun revoke() {
        invalid = true
        closeHistory()
        newConversation()
        status = null
        access.refresh()
    }

    override fun onCleared() {
        if (answer.running || draft.privateSearch) reader?.stop()
    }
}
