package dev.ottlib.core.presentation.ask

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel

/** The route keeps only one launch in flight. No speech data goes into saved state. */
class AskSpeech : ViewModel() {
    private class Result(val attempt: String, val text: String?, val failed: Boolean)
    private var pending: String? = null
    private var result by mutableStateOf<Result?>(null)

    internal fun begin(vm: AskViewModel): Boolean {
        if (pending != null || result != null) return false
        pending = vm.beginSpeech() ?: return false
        return true
    }

    fun finish(text: String?, failed: Boolean) {
        val attempt = pending ?: return
        pending = null
        result = Result(attempt, text, failed)
    }

    internal fun deliver(vm: AskViewModel): Boolean {
        val response = result ?: return false
        result = null
        return vm.heard(response.attempt, response.text, response.failed) &&
            (response.failed || !response.text.isNullOrBlank())
    }

    /** Called only inside the permitted screen, after both policy and viewer have been checked. */
    @Composable
    internal fun bind(vm: AskViewModel, review: () -> Unit, launch: (() -> Unit)?): (() -> Unit)? {
        LaunchedEffect(vm, result) {
            if (deliver(vm)) review()
        }
        if (launch == null) return null
        return { if (begin(vm)) launch() }
    }
}

class AskVoice(private val speech: AskSpeech, private val launch: (() -> Unit)?) {
    @Composable
    fun bind(vm: AskViewModel, review: () -> Unit) = speech.bind(vm, review, launch)
}
