package dev.ottlib.tv.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.focus.FocusRequester

/** Only a return flag survives navigation. Ask never puts a prompt in saved state. */
class AskShortcut(val focus: FocusRequester, val returning: Boolean, val open: () -> Unit)

@Composable
fun rememberAskShortcut(open: (() -> Unit)?): AskShortcut? {
    if (open == null) return null
    var requested by rememberSaveable { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val returning = remember { requested }
    LaunchedEffect(returning) {
        if (returning) {
            requested = false
            withFrameNanos { }
            focus.tryRequestFocus()
        }
    }
    return AskShortcut(focus, returning) {
        requested = true
        open()
    }
}
