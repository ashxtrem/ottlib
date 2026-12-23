package dev.ottlib.mobile.ui.suggestions

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.appContainer
import dev.ottlib.core.presentation.suggestions.SuggestedTitle
import dev.ottlib.core.presentation.suggestions.SuggestedTitleDetails
import dev.ottlib.core.presentation.suggestions.SuggestedTitleViewModel
import dev.ottlib.core.presentation.suggestions.find
import dev.ottlib.core.presentation.suggestions.rememberQuickFind
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.TitleLogo
import dev.ottlib.mobile.ui.details.CastRow
import dev.ottlib.mobile.ui.details.DetailsLayout
import dev.ottlib.mobile.ui.details.FloatingBackButton
import dev.ottlib.mobile.ui.details.RatingChips

/** Read about a title the library lacks, then send it to Hashlark. Find works from what the card knew, so it never waits for the details. */
@Composable
fun SuggestedTitleScreen(title: SuggestedTitle, onOpenActor: (String) -> Unit, onBack: () -> Unit) {
    val container = appContainer()
    val viewModel = viewModel(key = "suggested-${title.key}") { SuggestedTitleViewModel(container.api, title) }
    val state by viewModel.details.collectAsStateWithLifecycle()
    val details = (state as? LoadState.Loaded)?.value
    val canFind = rememberQuickFind() != null
    Box(Modifier.fillMaxSize().background(OttlibColors.Canvas)) {
        DetailsLayout(
            imageUrl = details?.backdropUrl ?: title.posterUrl,
            posterUrl = details?.posterUrl ?: title.posterUrl,
            title = { Heading(title, details, it) },
        ) { fillWidth ->
            if (canFind) Button(onClick = { container.findLauncher.find(title, details?.imdbId) }, modifier = if (fillWidth) Modifier.fillMaxWidth() else Modifier) {
                Icon(Icons.Filled.Search, contentDescription = null)
                Text("Find in Hashlark", modifier = Modifier.padding(start = 8.dp))
            }
            when (val current = state) {
                LoadState.Loading -> Text("Loading details…", style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
                is LoadState.Failed -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(current.message, style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
                    OutlinedButton(onClick = viewModel::load) { Text("Try again") }
                }
                is LoadState.Loaded -> About(current.value, onOpenActor)
            }
        }
        FloatingBackButton(onBack, Modifier.align(Alignment.TopStart))
    }
}

@Composable
private fun Heading(title: SuggestedTitle, details: SuggestedTitleDetails?, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Not in your library", style = MaterialTheme.typography.labelMedium, color = OttlibColors.Accent)
        TitleLogo(details?.logoUrl, details?.title ?: title.title, maxHeight = 64.dp, maxWidth = 280.dp, style = MaterialTheme.typography.headlineSmall, maxLines = 3)
        Text(details?.meta ?: title.facts, style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
        details?.let {
            RatingChips(it.ratings)
            if (it.genres.isNotEmpty()) Text(it.genres.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
        }
    }
}

@Composable
private fun About(details: SuggestedTitleDetails, onOpenActor: (String) -> Unit) {
    Text(details.overview ?: "No description available.", style = MaterialTheme.typography.bodyLarge)
    if (details.directors.isNotEmpty()) Text(details.directors.joinToString(prefix = "Directed by "), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
    if (details.cast.isNotEmpty()) CastRow(details.cast, onOpenActor, canOpen = { it.name in details.actorsInLibrary })
}
