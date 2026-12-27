package dev.ottlib.tv.ui.voice

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

internal enum class VoicePhase { Idle, Permission, Starting, Listening, Finishing, Failed, External }
internal enum class VoiceIssue { Permission, Silence, Network, Service }

/** One user gesture owns one result. Retired listeners must never fill a later search. */
internal class VoiceSession(private val complete: (String?, Boolean) -> Unit) {
    var phase by mutableStateOf(VoicePhase.Idle)
        private set
    var issue by mutableStateOf<VoiceIssue?>(null)
        private set
    var generation by mutableStateOf(0)
        private set

    val recording get() = phase == VoicePhase.Starting || phase == VoicePhase.Listening || phase == VoicePhase.Finishing

    fun start(direct: Boolean, granted: Boolean) {
        if (phase != VoicePhase.Idle && phase != VoicePhase.Failed) return
        generation++
        issue = null
        phase = when {
            !direct -> VoicePhase.External
            !granted -> VoicePhase.Permission
            else -> VoicePhase.Starting
        }
    }

    fun permission(granted: Boolean) {
        if (phase != VoicePhase.Permission) return
        if (granted) phase = VoicePhase.Starting else failed(VoiceIssue.Permission)
    }

    fun ready(id: Int) {
        if (id == generation && phase == VoicePhase.Starting) phase = VoicePhase.Listening
    }

    fun finishing(id: Int) {
        if (id == generation && recording) phase = VoicePhase.Finishing
    }

    fun result(id: Int, words: String?) {
        if (id != generation || !recording) return
        if (words.isNullOrBlank()) failed(VoiceIssue.Silence) else finish(words.trim(), false)
    }

    fun error(id: Int, problem: VoiceIssue) {
        if (id == generation && recording) failed(problem)
    }

    private fun failed(problem: VoiceIssue) {
        issue = problem
        phase = VoicePhase.Failed
    }

    fun externalResult(words: String?, cancelled: Boolean) {
        if (phase != VoicePhase.External) return
        val text = words?.trim()?.takeIf { it.isNotEmpty() && !cancelled }
        finish(text, text == null && !cancelled)
    }

    fun cancel() {
        if (phase != VoicePhase.Idle) finish(null, false)
    }

    private fun finish(text: String?, failed: Boolean) {
        phase = VoicePhase.Idle
        issue = null
        complete(text, failed)
    }
}
