package dev.ottlib.tv.ui.player

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Button
import androidx.tv.material3.DenseListItem
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import dev.ottlib.core.data.CaptionStyle
import dev.ottlib.core.player.ControlState
import dev.ottlib.core.player.PlaybackController
import dev.ottlib.core.presentation.formatPosition
import dev.ottlib.tv.ui.components.tryRequestFocus
import kotlinx.coroutines.delay

internal enum class Control { Rewind, Play, Forward, Timeline, Tracks, Picture, Episodes, More }
internal enum class Menu { Tracks, Episodes, More }

internal class ControlFocus {
    var current by mutableStateOf(Control.Play)
    var timeline by mutableStateOf(false)
    var interaction by mutableLongStateOf(0L)
    val buttons = Control.entries.associateWith { FocusRequester() }

    fun modifier(item: Control) = Modifier.focusRequester(buttons.getValue(item)).onFocusChanged {
        if (it.isFocused) current = item
        if (item == Control.Timeline) timeline = it.isFocused
    }
}

@Composable
internal fun UnifiedControls(
    title: String,
    controller: PlaybackController,
    focus: ControlFocus,
    menu: Menu?,
    onMenu: (Menu?) -> Unit,
    onPicture: () -> Unit,
    onDownload: () -> Unit,
    onCredits: () -> Unit,
    onExternal: () -> Unit,
    onHide: () -> Unit,
    captions: CaptionStyle,
    burnedIn: Boolean,
    onStyle: (CaptionStyle) -> Unit,
    episodes: (@Composable (() -> Unit) -> Unit)?,
) {
    var state by remember(controller) { mutableStateOf(controller.snapshot()) }
    LaunchedEffect(controller) {
        while (true) {
            state = controller.snapshot()
            delay(350)
        }
    }
    LaunchedEffect(menu, focus.interaction, state.playing) {
        if (menu == null && state.playing) {
            delay(5000)
            onHide()
        }
    }
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Black.copy(.78f), Color.Transparent, Color.Black.copy(.92f)))).padding(36.dp)) {
        if (menu == null) {
            LaunchedEffect(Unit) { focus.buttons.getValue(focus.current).tryRequestFocus() }
            Text(title, style = MaterialTheme.typography.headlineSmall, maxLines = 2, color = Color.White)
            Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Button(onClick = controller::back, modifier = focus.modifier(Control.Rewind)) { Text("Rewind") }
                Button(onClick = controller::toggle, modifier = focus.modifier(Control.Play)) { Text(if (state.playing) "Pause" else "Play") }
                Button(onClick = controller::forward, modifier = focus.modifier(Control.Forward)) { Text("Forward") }
            }
            Column(Modifier.align(Alignment.BottomCenter), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Timeline(state, focus)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(onClick = { onMenu(Menu.Tracks) }, modifier = focus.modifier(Control.Tracks)) { Text("Audio & subtitles") }
                    Button(onClick = onPicture, modifier = focus.modifier(Control.Picture)) { Text("Picture") }
                    if (episodes != null) Button(onClick = { onMenu(Menu.Episodes) }, modifier = focus.modifier(Control.Episodes)) { Text("Episodes") }
                    Button(onClick = { onMenu(Menu.More) }, modifier = focus.modifier(Control.More)) { Text("More") }
                }
            }
        } else {
            BackHandler { onMenu(null) }
            if (menu == Menu.Episodes) episodes?.invoke { onMenu(null) }
            else Column(
                Modifier.align(Alignment.CenterEnd).width(460.dp).fillMaxHeight().background(Color.Black.copy(.92f))
                    .verticalScroll(rememberScrollState()).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val first = remember { FocusRequester() }
                LaunchedEffect(menu) { first.tryRequestFocus() }
                if (menu == Menu.More) {
                    Button(onClick = onCredits, modifier = Modifier.focusRequester(first)) { Text("Credits") }
                    state.speed?.let { speed ->
                        Button(onClick = { controller.speed(nextSpeed(speed)) }) { Text("Speed  ·  ${speed}×") }
                    }
                    Button(onClick = onExternal) { Text("Play in another app") }
                    Text("Playback diagnostics", color = Color.White, style = MaterialTheme.typography.titleMedium)
                    Text(state.diagnostics, color = Color.White)
                } else {
                    Button(onClick = onDownload, modifier = Modifier.focusRequester(first)) { Text("Find subtitles") }
                    TrackMenu(state, controller, captions, burnedIn, onStyle)
                }
            }
        }
    }
}

private fun nextSpeed(speed: Float) = listOf(.75f, 1f, 1.25f, 1.5f, 2f).firstOrNull { it > speed } ?: .75f

@Composable
private fun Timeline(state: ControlState, focus: ControlFocus) {
    Row(focus.modifier(Control.Timeline).focusable().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(formatPosition(state.position), color = Color.White)
        Box(Modifier.weight(1f).height(if (focus.timeline) 10.dp else 4.dp).background(Color.Gray)) {
            val fraction = (state.position.toFloat() / state.duration.coerceAtLeast(1)).coerceIn(0f, 1f)
            Box(Modifier.fillMaxHeight().fillMaxWidth(fraction).background(if (focus.timeline) MaterialTheme.colorScheme.primary else Color.White))
        }
        Text(if (state.duration > 0) "−${formatPosition((state.duration - state.position).coerceAtLeast(0))}" else "–", color = Color.White)
    }
}

@Composable
private fun TrackMenu(state: ControlState, controller: PlaybackController, style: CaptionStyle, burnedIn: Boolean, onStyle: (CaptionStyle) -> Unit) {
    for (audio in listOf(true, false)) {
        Text(if (audio) "Audio" else "Subtitles", color = Color.White, style = MaterialTheme.typography.titleMedium)
        if (!audio) {
            if (burnedIn) Text("Burned-in captions are part of the picture. Their timing and style cannot change.", color = Color.White)
            DenseListItem(selected = state.tracks.none { !it.audio && it.selected }, onClick = { controller.select(null) },
                headlineContent = { Text(if (burnedIn) "Additional text off" else "Off") })
        }
        state.tracks.filter { it.audio == audio }.forEach { option ->
            DenseListItem(selected = option.selected, enabled = option.supported,
                onClick = { controller.select(option) }, headlineContent = { Text(option.label) })
        }
    }
    if (burnedIn) return
    Text("Text captions  ·  ${style.delayMs} ms", color = Color.White)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Button(onClick = { onStyle(style.copy(delayMs = (style.delayMs - 100).coerceAtLeast(-5000))) }) { Text("Earlier") }
        Button(onClick = { onStyle(style.copy(delayMs = (style.delayMs + 100).coerceAtMost(5000))) }) { Text("Later") }
        Button(onClick = { onStyle(style.copy(delayMs = 0)) }) { Text("Reset") }
    }
    Button(onClick = { onStyle(style.copy(size = if (style.size >= 150) 75 else style.size + 25)) }) { Text("Size  ·  ${style.size}%") }
    Button(onClick = { onStyle(style.copy(background = !style.background)) }) { Text("Background  ·  ${if (style.background) "Black" else "Clear"}") }
    Button(onClick = { onStyle(style.copy(lift = if (style.lift >= 24) 4 else style.lift + 4)) }) { Text("Bottom margin  ·  ${style.lift}%") }
}
