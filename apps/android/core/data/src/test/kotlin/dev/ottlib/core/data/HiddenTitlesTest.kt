package dev.ottlib.core.data

import androidx.datastore.preferences.core.mutablePreferencesOf
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.ottlib.core.model.HiddenTitle
import dev.ottlib.core.model.hiddenDisplayTitle
import dev.ottlib.core.model.hideKeyOf
import org.junit.Assert.assertEquals
import org.junit.Test

class HiddenTitlesTest {
    private val movie = HiddenTitle(hideKeyOf(1, null), 1, "Alien", 1979, "/media/posters/a.jpg", isShow = false)
    private val show = HiddenTitle(hideKeyOf(9, "tv:imdb:tt11280740"), 9, "Severance", 2022, null, isShow = true)

    @Test
    fun isolatesReusedIdsAcrossInstallationsRestoresAndLegacyOrigins() {
        val first = HiddenTitleStore.installation("a", "epoch")
        val legacy = HiddenTitleStore.legacy("http://first:8081")
        val old = stringPreferencesKey("hidden_titles")
        val preferences = mutablePreferencesOf(old to HiddenTitles.encode(listOf(show)))
        assertEquals(true, HiddenTitles.hasUnassigned(preferences))
        assertEquals(emptyList<HiddenTitle>(), HiddenTitles.read(preferences, first))
        preferences[HiddenTitles.key(first)] = HiddenTitles.encode(listOf(movie))
        preferences[HiddenTitles.key(legacy)] = HiddenTitles.encode(listOf(show))
        for (other in listOf(null, HiddenTitleStore.installation("b", "epoch"),
            HiddenTitleStore.installation("a", "restored"), HiddenTitleStore.legacy("https://first:8081"))) {
            assertEquals(emptyList<HiddenTitle>(), HiddenTitles.read(preferences, other))
        }
        assertEquals(listOf(movie), HiddenTitles.read(preferences, first))
        assertEquals(listOf(show), HiddenTitles.read(preferences, legacy))
        assertEquals(listOf(show), HiddenTitles.decode(preferences[old]))
    }

    @Test
    fun hidesAMovieByIdAndAShowOnceHoweverManyEpisodes() {
        val episodeTwo = show
        val episodeThree = show.copy(id = 10)
        val list = HiddenTitles.with(HiddenTitles.with(HiddenTitles.with(emptyList(), movie), episodeTwo), episodeThree)
        assertEquals(listOf("m:1", "tv:imdb:tt11280740"), list.map { it.key })
        assertEquals(10L, list.last().id)
    }

    @Test
    fun roundTripsUnhidesAndIgnoresCorruptData() {
        val list = listOf(movie, show)
        assertEquals(list, HiddenTitles.decode(HiddenTitles.encode(list)))
        assertEquals(listOf(show), HiddenTitles.without(list, "m:1"))
        assertEquals(emptyList<HiddenTitle>(), HiddenTitles.decode("not json"))
        assertEquals(emptyList<HiddenTitle>(), HiddenTitles.decode(null))
    }

    @Test
    fun showsTheShowNameRatherThanTheEpisodeTitle() {
        assertEquals("Breaking Bad", hiddenDisplayTitle("Breaking Bad · S1E2 · Cat's in the Bag...", "tv:imdb:tt0903747"))
        assertEquals("Dune · Part Two", hiddenDisplayTitle("Dune · Part Two", null))
    }
}
