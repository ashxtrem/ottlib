package dev.ottlib.core.model

import kotlinx.serialization.Serializable

/** Mirrors `titleSuggestionSchema` in packages/shared/src/suggestions.ts: a film or show the library does not have. */
@Serializable
data class TitleSuggestion(
    val tmdbId: String,
    /** "movie" or "tv". */
    val mediaType: String,
    val title: String,
    val year: Int?,
    /** Server-relative (resolve it with `OttlibApi.resolve`). */
    val posterUrl: String?,
    val rating: Double?,
    /** The part a person plays in it; null for suggestions made from a title. */
    val role: String?,
)
