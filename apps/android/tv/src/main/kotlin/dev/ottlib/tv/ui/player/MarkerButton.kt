package dev.ottlib.tv.ui.player

import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import dev.ottlib.tv.R
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.tv.material3.Button
import androidx.tv.material3.Text
import androidx.media3.common.Player
import dev.ottlib.core.model.Marker
import dev.ottlib.core.presentation.player.skipAt
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

@Composable
internal fun MarkerButton(player: Player, ranges: List<Marker>, modifier: Modifier, restore: () -> Unit) {
    if (ranges.isEmpty()) return
    val marker by produceState<Marker?>(null, player, ranges) {
        while (isActive) {
            value = ranges.skipAt(player.currentPosition, player.duration)
            delay(250)
        }
    }
    var dismissed by remember { mutableStateOf<Marker?>(null) }
    marker?.takeUnless { it == dismissed }?.let { range ->
        androidx.activity.compose.BackHandler { dismissed = range }
        val release by rememberUpdatedState(restore)
        DisposableEffect(range) { onDispose { release() } }
        val focus = remember { FocusRequester() }
        Button(onClick = {
            if (range == ranges.skipAt(player.currentPosition, player.duration)) player.seekTo(range.endMs)
        }, modifier = modifier.padding(36.dp).focusRequester(focus)) {
            Text(stringResource(when (range.kind) {
                "intro" -> R.string.household_skip_intro
                "recap" -> R.string.household_skip_recap
                else -> R.string.household_skip_credits
            }))
        }
        LaunchedEffect(range) { focus.requestFocus() }
    }
}
