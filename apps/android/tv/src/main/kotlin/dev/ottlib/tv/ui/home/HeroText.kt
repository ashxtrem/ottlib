package dev.ottlib.tv.ui.home

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import dev.ottlib.core.model.Movie
import dev.ottlib.core.presentation.PosterItem
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.describe
import dev.ottlib.core.presentation.formatRemaining
import dev.ottlib.core.presentation.metaLine
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.tv.ui.components.LocalBrowse
import dev.ottlib.tv.ui.components.ScreenPadding
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

@Composable
internal fun HeroText(item: PosterItem?) {
    val api = appContainer().api
    val prefs = LocalBrowse.current
    val viewer = remember(item?.id) { api.watchViewer() }
    var details by remember(item?.id, viewer) { mutableStateOf<Movie?>(null) }
    LaunchedEffect(item?.id, viewer) {
        if (item == null || viewer == null) return@LaunchedEffect
        delay(250)
        try {
            details = api.movie(item.id, viewer).takeIf { viewer == api.watchViewer() }
        } catch (error: CancellationException) { throw error }
        catch (_: Exception) { /* Keep the immediate card summary. */ }
    }
    Row(Modifier.fillMaxWidth().height(if (prefs.large) 146.dp else 124.dp).padding(horizontal = ScreenPadding),
        horizontalArrangement = Arrangement.spacedBy(20.dp)) {
        if (item == null) return@Row
        val movie = details
        Column(Modifier.weight(1f)) {
            Text(item.title, style = MaterialTheme.typography.headlineSmall, color = OttlibColors.Foreground,
                maxLines = if (item.title.length > 50) 2 else 1, overflow = TextOverflow.Ellipsis)
            val meta = listOfNotNull(
                movie?.metaLine() ?: listOfNotNull(item.year, item.badge).joinToString(" · "),
                movie?.genres?.firstOrNull(), item.resumePositionMs?.let { formatRemaining(it, item.durationMs) },
                movie?.mediaInfo?.tracks?.firstOrNull { it.isAudio }?.describe(),
            )
            Text(meta.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium,
                color = OttlibColors.Accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (item.title.length <= 50) Text(movie?.overview.orEmpty(), style = MaterialTheme.typography.bodyMedium,
                color = OttlibColors.Muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (prefs.cinematic) {
            Box(Modifier.width(204.dp).height(112.dp)) {
                AsyncImage(api.resolve(movie?.backdropUrl, viewer), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                AsyncImage(api.resolve(movie?.logoUrl, viewer), null, Modifier.fillMaxSize().padding(22.dp))
            }
        }
    }
}
