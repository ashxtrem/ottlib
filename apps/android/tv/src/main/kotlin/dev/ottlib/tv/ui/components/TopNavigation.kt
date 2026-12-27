package dev.ottlib.tv.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.runtime.Composable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import dev.ottlib.core.presentation.theme.OttlibColors

enum class TopDestination(val label: String, val icon: ImageVector) {
    Home("Home", Icons.Filled.Home),
    Library("Library", Icons.AutoMirrored.Filled.List),
    Movies("Movies", Icons.AutoMirrored.Filled.List),
    Series("Series", Icons.AutoMirrored.Filled.List),
    MyList("My List", Icons.AutoMirrored.Filled.List),
    Search("Search", Icons.Filled.Search),
    Settings("Profile", Icons.Filled.Settings),
}

@Composable
fun TopNavigation(current: TopDestination, onNavigate: (TopDestination) -> Unit, modifier: Modifier = Modifier, ask: AskShortcut? = null) {

    Row(
        modifier.fillMaxWidth().padding(start = ScreenPadding, end = ScreenPadding, top = 24.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("Ottlib", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = OttlibColors.Accent)
        Spacer(Modifier.width(24.dp))
        val session = dev.ottlib.core.presentation.appContainer().catalogSession.collectAsStateWithLifecycle().value
        val grouped = session?.enabled == true
        TopDestination.entries.filter {
            if (grouped) it != TopDestination.Library else it !in listOf(TopDestination.Movies, TopDestination.Series, TopDestination.MyList)
        }.forEach { destination ->
            val selected = destination == current
            Surface(
                modifier = Modifier.semantics { this.selected = selected },
                onClick = { if (!selected) onNavigate(destination) },
                shape = ClickableSurfaceDefaults.shape(androidx.compose.foundation.shape.RoundedCornerShape(50)),
                colors = ClickableSurfaceDefaults.colors(
                    containerColor = if (selected) OttlibColors.SurfaceRaised else OttlibColors.Canvas.copy(alpha = 0f),
                    contentColor = if (selected) OttlibColors.Foreground else OttlibColors.Muted,
                    focusedContainerColor = OttlibColors.Foreground,
                    focusedContentColor = OttlibColors.Canvas,
                ),
                scale = ClickableSurfaceDefaults.scale(focusedScale = 1.05f),
            ) {
                Row(Modifier.padding(horizontal = if (grouped) 10.dp else 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!grouped) Icon(destination.icon, contentDescription = null, modifier = Modifier.size(20.dp))
                    Text(destination.label, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
        // Pushed to the far end: the tabs above are places to go, this is an action.
        Spacer(Modifier.weight(1f))
        if (ask != null) androidx.tv.material3.OutlinedButton(
            onClick = ask.open, modifier = Modifier.focusRequester(ask.focus),
        ) { Text(stringResource(dev.ottlib.core.presentation.R.string.ask_title)) }
        val sync = dev.ottlib.core.presentation.appContainer().librarySync.state.collectAsStateWithLifecycle().value
        if (sync is dev.ottlib.core.presentation.sync.SyncState.Running) Text("Sync · ${sync.filesProcessed}")
    }
}
