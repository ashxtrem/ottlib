package dev.ottlib.core.model

import kotlinx.serialization.Serializable

/** Mirrors `unownedTitleSchema` in packages/shared/src/suggestions.ts: what there is to read about a title the library does not have. Image URLs are server-relative. */
@Serializable
data class UnownedTitle(
    val tmdbId: String,
    /** "movie" or "tv". */
    val mediaType: String,
    val title: String,
    val year: Int?,
    val posterUrl: String?,
    val rating: Double?,
    val overview: String?,
    val backdropUrl: String?,
    val logoUrl: String?,
    val genres: List<String>,
    val directors: List<String>,
    val cast: List<UnownedCastMember>,
    /** Minutes. */
    val runtime: Int?,
    val ratings: List<OutsideRating>,
    val imdbId: String?,
    val trailerKey: String?,
)

/** [inLibrary]: someone a title in the library credits, so their page has something to show. */
@Serializable
data class UnownedCastMember(val name: String, val photoUrl: String?, val inLibrary: Boolean)
