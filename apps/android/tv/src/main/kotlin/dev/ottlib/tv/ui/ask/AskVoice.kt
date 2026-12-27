package dev.ottlib.tv.ui.ask

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.R.string as S
import dev.ottlib.core.presentation.ask.AskSpeech
import dev.ottlib.core.presentation.ask.AskVoice
import dev.ottlib.tv.ui.voice.rememberTvVoice

/** Keep the result registration mounted while a protected screen is temporarily concealed. */
@Composable
internal fun rememberAskVoice(): AskVoice {
    val speech = viewModel { AskSpeech() }
    return AskVoice(speech, rememberTvVoice(stringResource(S.ask_prompt), speech::finish))
}
