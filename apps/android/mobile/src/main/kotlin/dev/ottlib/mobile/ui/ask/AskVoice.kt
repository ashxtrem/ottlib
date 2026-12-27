package dev.ottlib.mobile.ui.ask

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.AskSpeech
import dev.ottlib.core.presentation.ask.AskVoice

/** Keep the result registration mounted while a protected screen is temporarily concealed. */
@Composable
internal fun rememberAskVoice(): AskVoice {
    val context = LocalContext.current
    val prompt = stringResource(S.ask_prompt)
    val intent = remember(prompt) {
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    }
    var available by remember(intent) { mutableStateOf(intent.resolveActivity(context.packageManager) != null) }
    val speech = viewModel { AskSpeech() }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val heard = if (result.resultCode == Activity.RESULT_OK)
            result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() else null
        speech.finish(heard, failed = heard.isNullOrBlank() && result.resultCode != Activity.RESULT_CANCELED)
    }
    if (!available) return AskVoice(speech, null)
    return AskVoice(speech) {
        try {
            launcher.launch(intent)
        } catch (_: RuntimeException) {
            available = false
            speech.finish(null, failed = true)
        }
    }
}
