package dev.ottlib.core.model

import kotlinx.serialization.Serializable

@Serializable
data class CatalogPermissions(val localOnly: Boolean, val canMaintain: Boolean)

@Serializable
data class Capabilities(
    val installationId: String, val dataEpoch: String, val profileId: Int,
    val policyRevision: String, val catalogueRevision: String,
    val permissions: CatalogPermissions, val features: Map<String, Int>,
) {
    fun supports(feature: String) = features[feature] == 1
}

@Serializable
data class BrowseItem(
    val key: String, val kind: String, val title: String, val year: Int?,
    val seriesId: String?, val season: Int?, val episode: Int?, val provenance: String,
    val posterUrl: String?, val backdropUrl: String?, val artwork: Map<String, String>,
    val overview: String?, val genres: List<String>, val rating: Double?,
    val available: Boolean, val watched: Boolean, val rewatch: Boolean,
    val resumePositionMs: Long?, val durationMs: Long?,
    val editionId: String?, val movieId: Long?, val inList: Boolean, val versionCount: Int,
    val directors: List<String>, val metadataIncomplete: Boolean, val requiresConfirmation: Boolean,
    val reason: String?, val canPlay: Boolean, val canMaintain: Boolean,
    val showKey: String? = null, val selectedSeason: Int? = null, val selectedEpisode: Int? = null,
)

@Serializable
data class BrowsePage(val items: List<BrowseItem>, val nextCursor: String?, val revision: String, val total: Int)

@Serializable
data class CatalogVersion(
    val movieId: Long, val editionId: String, val sizeBytes: Long, val audioLanguages: List<String>,
    val subtitleLanguages: List<String>, val available: Boolean, val reason: String,
    val durationMs: Long?, val height: Int?, val hdr: String?, val resumePositionMs: Long?,
)

@Serializable
data class Season(
    val id: String, val season: Int, val count: Int, val availableCount: Int, val watchedCount: Int,
    val gaps: List<Int>,
)

@Serializable
data class TitleDetail(
    val item: BrowseItem, val versions: List<CatalogVersion>, val seasons: List<Season>,
    val revision: String, val resumeMovieId: Long?,
)

@Serializable
data class SeasonChange(val watched: Boolean, val expectedRevision: String, val confirmedCount: Int)

@Serializable
data class SeasonResult(val changed: Int, val revision: String)

@Serializable
data class Membership(val inList: Boolean, val revision: String)

@Serializable
data class FeedRow(val id: String, val title: String, val page: BrowsePage?)

@Serializable
data class HomeFeed(val rows: List<FeedRow>, val revision: String, val expiresAtMs: Long)

@Serializable
data class CatalogPreferences(
    val version: Int, val rowOrder: List<String>, val hiddenRows: List<String>, val personalization: Boolean,
    val audioLanguage: String?, val subtitleLanguage: String?, val autoplaySeries: Boolean, val autoplayShelf: Boolean,
)

@Serializable
data class FilterRules(
    val kind: String? = null, val genre: String? = null, val director: String? = null, val actor: String? = null,
    val year: Int? = null, val minRating: Double? = null, val watched: Boolean? = null, val available: Boolean? = null,
    val maxRuntime: Int? = null, val hdr: Boolean? = null, val audioLanguage: String? = null, val quality: String? = null,
    val collection: Long? = null, val inList: Boolean? = null,
)

@Serializable
data class SavedFilter(val id: String, val name: String, val rules: FilterRules)

@Serializable
data class FilterInput(val name: String, val rules: FilterRules)

@Serializable
data class NextDecision(
    val target: Movie?, val reason: String, val gap: Boolean, val requiresConfirmation: Boolean, val autoplay: Boolean,
    val intent: String? = null, val shelfId: Long? = null,
)

data class QueueContext(val intent: String, val shelfId: Long? = null) {
    init {
        require(intent in setOf("single", "series", "collection", "resume", "orderedShelf"))
        require((intent == "orderedShelf") == (shelfId != null))
    }
}
