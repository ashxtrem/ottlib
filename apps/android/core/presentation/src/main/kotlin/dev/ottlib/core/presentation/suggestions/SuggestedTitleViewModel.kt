package dev.ottlib.core.presentation.suggestions

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.CastMember
import dev.ottlib.core.model.OutsideRating
import dev.ottlib.core.model.UnownedTitle
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.presentation.LoadState
import dev.ottlib.core.presentation.formatRuntime
import dev.ottlib.core.presentation.userMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.Locale

/** What there is to read about a title the library lacks, ready to show; image URLs are absolute. */
data class SuggestedTitleDetails(
    val title: String,
    val overview: String?,
    val posterUrl: String?,
    val backdropUrl: String?,
    val logoUrl: String?,
    /** "TV  ·  2017  ·  45m  ·  ★ 7.5", like a library title's. */
    val meta: String,
    val genres: List<String>,
    val directors: List<String>,
    val ratings: List<OutsideRating>,
    val cast: List<CastMember>,
    /** The names in [cast] whose page has something to show. */
    val actorsInLibrary: Set<String>,
    val imdbId: String?,
)

fun UnownedTitle.toDetails(resolve: (String?) -> String?) = SuggestedTitleDetails(
    title = title,
    overview = overview,
    posterUrl = resolve(posterUrl),
    backdropUrl = resolve(backdropUrl),
    logoUrl = resolve(logoUrl),
    meta = listOfNotNull(
        "TV".takeIf { mediaType == "tv" }, year?.toString(), formatRuntime(runtime, null), rating?.let { "★ " + String.format(Locale.ROOT, "%.1f", it) },
    ).joinToString("  ·  "),
    genres = genres,
    directors = directors,
    ratings = ratings,
    cast = cast.map { CastMember(it.name, resolve(it.photoUrl)) },
    actorsInLibrary = cast.filter { it.inLibrary }.map { it.name }.toSet(),
    imdbId = imdbId,
)

/** Loads the details of [title]; the screen shows what the card already knew until they arrive, and when they can't be loaded. */
class SuggestedTitleViewModel(private val api: OttlibApi, val title: SuggestedTitle) : ViewModel() {
    private val state = MutableStateFlow<LoadState<SuggestedTitleDetails>>(LoadState.Loading)
    val details: StateFlow<LoadState<SuggestedTitleDetails>> = state.asStateFlow()

    /** The actor whose page was opened from here, so TV focus can go back to their card. */
    var openedActor: String? = null

    init { load() }

    fun load() {
        state.value = LoadState.Loading
        viewModelScope.launch {
            state.value = try {
                LoadState.Loaded(api.unownedTitle(title.mediaType, title.tmdbId).toDetails(api::resolve))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                LoadState.Failed(error.userMessage())
            }
        }
    }
}
