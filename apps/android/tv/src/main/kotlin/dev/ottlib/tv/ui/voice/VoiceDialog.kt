package dev.ottlib.tv.ui.voice

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.OutlinedButton
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.R
import dev.ottlib.tv.ui.components.tryRequestFocus

@Composable
internal fun VoiceDialog(session: VoiceSession, retry: () -> Unit, system: (() -> Unit)?) {
    val issue = session.issue
    val label = when (issue) {
        VoiceIssue.Permission -> R.string.tv_voice_permission
        VoiceIssue.Silence -> R.string.tv_voice_silence
        VoiceIssue.Network -> R.string.tv_voice_network
        VoiceIssue.Service -> R.string.tv_voice_service
        null -> when (session.phase) {
            VoicePhase.Listening -> R.string.tv_voice_listening
            VoicePhase.Finishing -> R.string.tv_voice_processing
            else -> R.string.tv_voice_starting
        }
    }
    Dialog(onDismissRequest = session::cancel) {
        val focus = remember { FocusRequester() }
        Column(Modifier.widthIn(max = 440.dp).background(OttlibColors.Surface, RoundedCornerShape(18.dp))
            .padding(24.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            Text(stringResource(label), color = OttlibColors.Foreground, style = MaterialTheme.typography.titleMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (issue != null) {
                    OutlinedButton(onClick = retry, modifier = Modifier.focusRequester(focus)) {
                        Text(stringResource(R.string.tv_voice_retry))
                    }
                    if (system != null) OutlinedButton(onClick = system) {
                        Text(stringResource(R.string.tv_voice_system))
                    }
                }
                OutlinedButton(onClick = session::cancel,
                    modifier = if (issue == null) Modifier.focusRequester(focus) else Modifier) {
                    Text(stringResource(android.R.string.cancel))
                }
            }
        }
        LaunchedEffect(issue) { focus.tryRequestFocus() }
    }
}
