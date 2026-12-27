package dev.ottlib.mobile.ui.ask

import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import dev.ottlib.core.presentation.R.string as S

@Composable
internal fun AskShortcut(onAsk: (() -> Unit)?, modifier: Modifier = Modifier) {
    if (onAsk != null) FilledTonalButton(onClick = onAsk, modifier = modifier) {
        Text(stringResource(S.ask_title))
    }
}
