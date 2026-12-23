package dev.ottlib.mobile.ui.details

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.ottlib.core.model.Movie
import dev.ottlib.core.presentation.metaLine
import dev.ottlib.core.presentation.suggestions.SuggestionSource
import dev.ottlib.core.presentation.suggestions.rememberSuggestions
import dev.ottlib.core.presentation.suggestions.toSuggestedTitle
import dev.ottlib.core.presentation.theme.OttlibColors
import dev.ottlib.mobile.ui.components.TitleLogo
import dev.ottlib.mobile.ui.components.WindowWidth
import dev.ottlib.mobile.ui.components.windowWidth
import dev.ottlib.mobile.ui.catalog.PlayOnTv
import dev.ottlib.mobile.ui.suggestions.SuggestionsRow

/** A library title's page: its buttons, details and the rows of other titles. */
@Composable
fun MovieDetails(movie: Movie, imageUrl: String?, posterUrl: String?, busy: Boolean, actions: DetailsActions) {
    DetailsLayout(imageUrl, posterUrl, title = { TitleBlock(movie, actions.extras, it) }) { fillWidth ->
        ActionButtons(movie, busy, actions, fillWidth)
        if (!movie.missing) PlayOnTv(movie.id, movie.title)
        MovieInfo(movie, actions)
        CollectionRow(
            actions.extras.collection, actions.onOpenMovie, actions.onOpenCollection, actions.findAvailable, actions.onFindMissing,
            onOpenMissing = { actions.onOpenSuggested(it.toSuggestedTitle()) },
        )
        RecommendationsRow(actions.recommendations, actions.onOpenMovie)
        SuggestionsRow(rememberSuggestions(SuggestionSource.Title(movie.id)), actions.onOpenSuggested)
    }
}

/** A details page around its content: [title] beside the poster, [body] below it. Two panes once the window is wide enough (unfolded, or phone landscape); one scrolling column otherwise. */
@Composable
fun DetailsLayout(imageUrl: String?, posterUrl: String?, title: @Composable (Modifier) -> Unit, body: @Composable (fillWidth: Boolean) -> Unit) {
    if (windowWidth() == WindowWidth.Compact) CompactDetails(imageUrl, posterUrl, title) { body(true) }
    else WideDetails(imageUrl, posterUrl, title) { body(false) }
}

/** Cover screen / portrait phone: backdrop banner, poster overlapping it, then everything in one column. */
@Composable
private fun CompactDetails(imageUrl: String?, posterUrl: String?, title: @Composable (Modifier) -> Unit, body: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f)) {
            AsyncImage(model = imageUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            // Dark at the top so the status bar stays readable over bright artwork, fading into the page at the bottom.
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to OttlibColors.Canvas.copy(alpha = 0.6f), 0.3f to Color.Transparent, 0.5f to Color.Transparent, 1f to OttlibColors.Canvas)))
        }
        Row(Modifier.padding(horizontal = 16.dp).offset(y = (-40).dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Bottom) {
            Poster(posterUrl, 104.dp)
            title(Modifier.padding(bottom = 4.dp))
        }
        Column(Modifier.padding(horizontal = 16.dp).offset(y = (-24).dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { body() }
    }
}

/** Unfolded or landscape: the backdrop fills the screen behind a poster pane and a scrolling info pane. */
@Composable
private fun WideDetails(imageUrl: String?, posterUrl: String?, title: @Composable (Modifier) -> Unit, body: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize()) {
        AsyncImage(model = imageUrl, contentDescription = null, contentScale = ContentScale.Crop, alpha = 0.45f, modifier = Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to OttlibColors.Canvas, 0.75f to OttlibColors.Canvas.copy(alpha = 0.7f), 1f to Color.Transparent)))
        Row(Modifier.fillMaxSize().safeDrawingPadding().padding(start = 64.dp, end = 24.dp, top = 24.dp), horizontalArrangement = Arrangement.spacedBy(32.dp)) {
            Poster(posterUrl, 200.dp)
            Column(
                Modifier.weight(1f).widthIn(max = 720.dp).verticalScroll(rememberScrollState()).padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                title(Modifier)
                body()
            }
        }
    }
}

@Composable
private fun Poster(url: String?, width: Dp) {
    AsyncImage(
        model = url,
        contentDescription = null,
        contentScale = ContentScale.Crop,
        modifier = Modifier.width(width).aspectRatio(2f / 3f).clip(RoundedCornerShape(8.dp)).background(OttlibColors.SurfaceRaised),
    )
}

@Composable
private fun TitleBlock(movie: Movie, extras: DetailsExtras, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        // The logo art stands in for the title text (the title stays as its content description).
        TitleLogo(extras.logoUrl, movie.title, maxHeight = 64.dp, maxWidth = 280.dp, style = MaterialTheme.typography.headlineSmall, maxLines = 3)
        Text(movie.metaLine(), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
        RatingChips(extras.ratings)
        if (movie.genres.isNotEmpty()) Text(movie.genres.joinToString("  ·  "), style = MaterialTheme.typography.bodyMedium, color = OttlibColors.Muted)
    }
}
