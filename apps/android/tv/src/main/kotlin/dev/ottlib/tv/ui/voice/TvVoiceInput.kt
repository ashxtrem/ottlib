package dev.ottlib.tv.ui.voice

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.delay

/** Keep the system activity as an explicit alternative on remotes with vendor-only audio routing. */
@Composable
internal fun rememberTvVoice(prompt: String, complete: (String?, Boolean) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    val latest by rememberUpdatedState(complete)
    val session = remember { VoiceSession { text, failed -> latest(text, failed) } }
    val intent = remember(prompt) {
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    }
    val direct = remember(context) { SpeechRecognizer.isRecognitionAvailable(context) }
    val fallback = remember(context, intent) { intent.resolveActivity(context.packageManager) != null }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission(), session::permission)
    val external = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val words = if (result.resultCode == Activity.RESULT_OK)
            result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() else null
        session.externalResult(words, result.resultCode == Activity.RESULT_CANCELED)
    }
    DisposableEffect(session) {
        onDispose { session.cancel() }
    }
    if (!direct && !fallback) return null

    fun launch(useService: Boolean) {
        if (session.phase != VoicePhase.Idle && session.phase != VoicePhase.Failed) return
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        session.start(useService, granted)
        when (session.phase) {
            VoicePhase.Permission -> try {
                permission.launch(Manifest.permission.RECORD_AUDIO)
            } catch (_: RuntimeException) {
                session.permission(false)
            }
            VoicePhase.External -> try {
                external.launch(intent)
            } catch (_: RuntimeException) {
                session.externalResult(null, cancelled = false)
            }
            else -> Unit
        }
    }

    if (session.recording) DirectRecognition(session, intent)
    if (session.recording || session.phase == VoicePhase.Failed) {
        VoiceDialog(session, retry = { launch(true) }, system = if (fallback) ({ launch(false) }) else null)
    }
    return { launch(direct) }
}

@Composable
private fun DirectRecognition(session: VoiceSession, intent: Intent) {
    val context = LocalContext.current
    val id = session.generation
    // Permission dialogs pause the activity. Bind only after the viewer returns.
    LifecycleResumeEffect(session, id) {
        var recognizer: SpeechRecognizer? = null
        try {
            recognizer = SpeechRecognizer.createSpeechRecognizer(context)
            recognizer.setRecognitionListener(TvRecognitionListener(session, id))
            recognizer.startListening(intent)
        } catch (_: SecurityException) {
            session.error(id, VoiceIssue.Permission)
        } catch (_: RuntimeException) {
            session.error(id, VoiceIssue.Service)
        }
        onPauseOrDispose {
            if (session.recording && session.generation == id) session.cancel()
            runCatching { recognizer?.cancel() }
            runCatching { recognizer?.destroy() }
        }
    }
    val phase = session.phase
    LaunchedEffect(id, phase) {
        // Some remote services never signal readiness or return a terminal callback.
        delay(if (phase == VoicePhase.Listening) 45_000L else 10_000L)
        if (session.phase == phase) session.error(id, VoiceIssue.Service)
    }
}

private class TvRecognitionListener(
    private val session: VoiceSession,
    private val id: Int,
) : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) = session.ready(id)
    override fun onBeginningOfSpeech() = session.ready(id)
    override fun onEndOfSpeech() = session.finishing(id)
    override fun onResults(results: Bundle?) =
        session.result(id, results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull())
    override fun onError(error: Int) = session.error(id, when (error) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> VoiceIssue.Permission
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> VoiceIssue.Silence
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> VoiceIssue.Network
        else -> VoiceIssue.Service
    })
    override fun onRmsChanged(rmsdB: Float) = Unit
    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onPartialResults(partialResults: Bundle?) = Unit
    override fun onEvent(eventType: Int, params: Bundle?) = Unit
}
