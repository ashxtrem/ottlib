package dev.ottlib.core.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Decodes every server response fixture (written by packages/server/src/routes/nativeClient.test.ts)
 * strictly: an unknown field or a missing non-null field fails here instead of silently on the TV.
 */
class ContractFixturesTest {
    private val strict = Json { ignoreUnknownKeys = false }
    private val fixtures = File(requireNotNull(System.getProperty("contract.fixtures")) { "contract.fixtures system property is not set" })

    private val serializers: Map<String, KSerializer<*>> = mapOf(
        "ask-settings" to AskSettingsResponse.serializer(),
        "ask-provider" to AskProviderInfo.serializer(),
        "ask-status" to AskStatus.serializer(),
        "ask-run" to AskRun.serializer(),
        "ask-events" to ListSerializer(AskEvent.serializer()),
        "ask-memory" to AskMemory.serializer(),
        "ask-preferences" to AskPreferences.serializer(),
        "ask-history" to AskHistory.serializer(),
        "ask-detail" to AskHistoryDetail.serializer(),
        "catalog-file" to CatalogFile.serializer(),
        "history" to History.serializer(),
        "markers" to Markers.serializer(),
        "pairing" to Invitation.serializer(),
        "remote-devices" to RemoteDevices.serializer(),
        "remote-commands" to RemoteCommands.serializer(),
        "policy" to Policy.serializer(),
        "media-grant" to MediaGrant.serializer(),
        "capabilities" to Capabilities.serializer(),
        "catalog" to BrowsePage.serializer(),
        "title-detail" to TitleDetail.serializer(),
        "series-detail" to TitleDetail.serializer(),
        "season" to BrowsePage.serializer(),
        "season-result" to SeasonResult.serializer(),
        "membership" to Membership.serializer(),
        "preferences" to CatalogPreferences.serializer(),
        "filters" to ListSerializer(SavedFilter.serializer()),
        "home" to HomeFeed.serializer(),
        "next-decision" to NextDecision.serializer(),
        "server-info" to ServerInfo.serializer(),
        "maintenance-status" to MaintenanceStatus.serializer(),
        "duplicate-comparison" to DuplicateComparison.serializer(),
        "delete-copy" to DeleteCopyResponse.serializer(),
        "find-handoff" to FindHandoffResult.serializer(),
        "movie-list-page" to MovieListPage.serializer(),
        "recommendations" to ListSerializer(Recommendation.serializer()),
        "title-suggestions" to ListSerializer(TitleSuggestion.serializer()),
        "unowned-title" to UnownedTitle.serializer(),
        "movie" to Movie.serializer(),
        "movie-collection" to MovieCollection.serializer(),
        "movie-unmatched" to Movie.serializer(),
        "filter-options" to MovieFilterOptions.serializer(),
        "continue-watching" to ListSerializer(MovieListItem.serializer()),
        "queued-next" to ListSerializer(MovieListItem.serializer()),
        "next-episode" to Movie.serializer(),
        "completed-episode" to Movie.serializer(),
        "shelf-summaries" to ListSerializer(ShelfSummary.serializer()),
        "shelf-detail" to ShelfDetail.serializer(),
        "playback-source" to PlaybackSource.serializer(),
        "playback-source-hls" to PlaybackSource.serializer(),
        "auto-skip-defaults" to AutoSkipDefaults.serializer(),
        "progress-result" to PlaybackProgressResult.serializer(),
        "scan-status-idle" to ScanStatus.serializer(),
        "scan-status-running" to ScanStatus.serializer(),
        "scan-status-completed" to ScanStatus.serializer(),
        "metadata-refresh-idle" to ScanStatus.serializer(),
        "metadata-refresh-completed" to ScanStatus.serializer(),
        "metadata-candidates" to ListSerializer(MetadataCandidate.serializer()),
        "metadata-search-results" to ListSerializer(MetadataCandidate.serializer()),
        "auth-status" to AuthStatus.serializer(),
        "pin-login-result" to PinLoginResult.serializer(),
        "subtitle-options" to SubtitleOptions.serializer(),
        "subtitle-search" to SubtitleSearchResponse.serializer(),
        "subtitle-download" to SubtitleDownloadResponse.serializer(),
        "profiles" to ListSerializer(ProfileSummary.serializer()),
        "profile-select-result" to ProfileSelectResult.serializer(),
        "profile-me" to ProfileMe.serializer(),
        "profile-summary" to ProfileSummary.serializer(),
        "profile-required" to ApiError.serializer(),
        "profile-pin-invalid" to ApiError.serializer(),
    )

    @Test
    fun everyFixtureHasAMappedModel() {
        val names = fixtures.listFiles { file -> file.extension == "json" }.orEmpty().map { it.nameWithoutExtension }.toSet()
        assertTrue("No fixtures found in $fixtures", names.isNotEmpty())
        assertEquals("Fixtures without a Kotlin model (add them to the map above)", emptySet<String>(), names - serializers.keys)
    }

    @Test
    fun fixturesDecodeStrictly() {
        serializers.forEach { (name, serializer) ->
            val file = File(fixtures, "$name.json")
            runCatching { strict.decodeFromString(serializer, file.readText()) }
                .onFailure { throw AssertionError("$name.json no longer matches its Kotlin model: ${it.message}", it) }
        }
    }

    @Test
    fun catalogIncludesNullableSelectionAndEffectiveQueueFields() {
        fun fields(name: String) = strict.parseToJsonElement(File(fixtures, "$name.json").readText()) as kotlinx.serialization.json.JsonObject
        val detail = fields("title-detail").getValue("item") as kotlinx.serialization.json.JsonObject
        assertTrue(detail.keys.containsAll(listOf("showKey", "selectedSeason", "selectedEpisode")))
        assertTrue(fields("next-decision").keys.containsAll(listOf("intent", "shelfId")))
    }

    @Test
    fun scanStatusTellsRunningFromFinished() {
        fun status(name: String) = strict.decodeFromString(ScanStatus.serializer(), File(fixtures, "$name.json").readText())
        assertFalse(status("scan-status-idle").isRunning)
        assertTrue(status("scan-status-running").isRunning)
        assertEquals(120, status("scan-status-running").filesProcessed)
        assertFalse(status("scan-status-completed").isRunning)
        assertEquals(3, status("scan-status-completed").titlesAdded)
    }

    @Test
    fun playbackSourceCarriesResumeAndSubtitles() {
        val source = strict.decodeFromString(PlaybackSource.serializer(), File(fixtures, "playback-source.json").readText())
        assertEquals("direct", source.kind)
        assertEquals("f4531855-5e2f-4272-92e9-45a3160c0425", source.progressGeneration)
        assertTrue(source.subtitles.isNotEmpty())
        assertEquals(null, source.mode)
        assertEquals(SUPPORTED_API_VERSION, strict.decodeFromString(ServerInfo.serializer(), File(fixtures, "server-info.json").readText()).apiVersion)
    }

    @Test
    fun profileFixturesCarryTheErrorCodesAndOwner() {
        fun text(name: String) = File(fixtures, "$name.json").readText()
        assertEquals(PROFILE_REQUIRED, strict.decodeFromString(ApiError.serializer(), text("profile-required")).error)
        assertEquals(PROFILE_PIN_INVALID, strict.decodeFromString(ApiError.serializer(), text("profile-pin-invalid")).error)
        val list = strict.decodeFromString(ListSerializer(ProfileSummary.serializer()), text("profiles"))
        assertTrue(list.any { it.isOwner })
        assertTrue(list.all { it.color in PROFILE_COLORS })
        assertTrue(list.size <= MAX_PROFILES)
    }

    @Test
    fun hlsPlaybackSourceCarriesTheDecision() {
        val source = strict.decodeFromString(PlaybackSource.serializer(), File(fixtures, "playback-source-hls.json").readText())
        assertEquals("hls", source.kind)
        assertEquals("application/vnd.apple.mpegurl", source.mimeType)
        assertEquals("transcode", source.mode)
        assertTrue(source.reasons.contains("hdr"))
        assertEquals("/api/hls/1/session-1", source.sessionUrl)
        assertEquals(1, source.audioOrder)
        assertEquals(1, source.audioTracks.size)
        assertEquals(2, source.burnSubtitleOrder)
        assertEquals("PGS", source.burnInSubtitles.single().codec)
        assertEquals(null, source.pictureArea)
        assertEquals(Credits(startMs = 6_780_000, source = "chapter"), source.credits)
    }

    @Test
    fun directPlaybackSourceCarriesThePictureAsFractions() {
        val source = strict.decodeFromString(PlaybackSource.serializer(), File(fixtures, "playback-source.json").readText())
        assertEquals(PictureArea(x = 0f, y = 0.125f, width = 1f, height = 0.75f), source.pictureArea)
    }

    @Test
    fun playbackSourceCarriesCreditsAndFramePreview() {
        val source = strict.decodeFromString(PlaybackSource.serializer(), File(fixtures, "playback-source.json").readText())
        assertEquals(null, source.credits)
        assertFalse(source.autoSkipCredits)
        assertEquals("/api/movies/1/frame?", source.framePreviewUrl)
        val defaults = strict.decodeFromString(AutoSkipDefaults.serializer(), File(fixtures, "auto-skip-defaults.json").readText())
        assertEquals(AutoSkipDefaults(movie = true, tv = true), defaults)
    }

    @Test
    fun movieFixtureCarriesTheDetectedPictureSize() {
        val movie = strict.decodeFromString(Movie.serializer(), File(fixtures, "movie.json").readText())
        assertEquals(3840, movie.mediaInfo?.pictureWidth)
        assertEquals(1620, movie.mediaInfo?.pictureHeight)
    }

    @Test
    fun movieCollectionFixtureCarriesOwnedAndMissingParts() {
        val collection = strict.decodeFromString(MovieCollection.serializer(), File(fixtures, "movie-collection.json").readText())
        assertEquals(1234L, collection.id)
        assertEquals(listOf(1L, 3L), collection.owned.map { it.id })
        assertEquals(MissingCollectionPart("401", "Arrival Origins", 2022, "/media/posters/tmdb-part-401.jpg"), collection.missing.single())
        val options = strict.decodeFromString(MovieFilterOptions.serializer(), File(fixtures, "filter-options.json").readText())
        assertEquals(emptyList<CollectionFilterOption>(), options.collections)
    }

    @Test
    fun movieFixtureCarriesTheTitleExtras() {
        val movie = strict.decodeFromString(Movie.serializer(), File(fixtures, "movie.json").readText())
        assertEquals(listOf("Amy Adams", "Jeremy Renner"), movie.castMembers.map { it.name })
        assertEquals("/media/people/tmdb-person-amy.jpg", movie.castMembers.first().photoUrl)
        assertEquals(null, movie.castMembers.last().photoUrl)
        assertEquals("/media/logos/tmdb-logo-arrival.png", movie.logoUrl)
        assertEquals(listOf("imdb", "rottenTomatoes", "metacritic"), movie.ratings.map { it.source })
        assertEquals(CollectionRef(1234, "Arrival Collection"), movie.collection)
        assertEquals("tNZfcqGEmnQ", movie.trailerKey)
        assertEquals(null, movie.fresh)
        val unmatched = strict.decodeFromString(Movie.serializer(), File(fixtures, "movie-unmatched.json").readText())
        assertEquals("new", unmatched.fresh)
    }
}
