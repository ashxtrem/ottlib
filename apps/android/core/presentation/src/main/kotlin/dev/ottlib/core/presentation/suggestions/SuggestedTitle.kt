package dev.ottlib.core.presentation.suggestions

import dev.ottlib.core.model.TitleSuggestion
import dev.ottlib.core.presentation.details.MissingPart
import dev.ottlib.core.presentation.find.FindLauncher
import java.util.Locale

/** What suggestions are made from: a title in the library, or a person credited in one. */
sealed interface SuggestionSource {
    data class Title(val movieId: Long) : SuggestionSource
    data class Person(val name: String) : SuggestionSource
}

/** A title the library lacks, ready for a card; [posterUrl] is absolute and [facts] reads like "TV · 2017 · ★ 7.5". */
data class SuggestedTitle(val mediaType: String, val tmdbId: String, val title: String, val year: Int?, val posterUrl: String?, val facts: String, val role: String? = null) {
    val key: String get() = "$mediaType-$tmdbId"
}

fun TitleSuggestion.toSuggestedTitle(resolve: (String?) -> String?) = SuggestedTitle(
    mediaType = mediaType,
    tmdbId = tmdbId,
    title = title,
    year = year,
    posterUrl = resolve(posterUrl),
    facts = listOfNotNull("TV".takeIf { mediaType == "tv" }, year?.toString(), rating?.let { "★ " + String.format(Locale.ROOT, "%.1f", it) }).joinToString(" · "),
    role = role?.let { "as $it" },
)

/** Collections hold films only. */
fun MissingPart.toSuggestedTitle() = SuggestedTitle("movie", tmdbId, title, year, posterUrl, facts = year?.toString().orEmpty())

/** Hands [item] to Hashlark, as a film or a show; [imdbId] makes the search exact when it is known. */
fun FindLauncher.find(item: SuggestedTitle, imdbId: String? = null) = find(item.title, item.year, imdbId, item.mediaType)
