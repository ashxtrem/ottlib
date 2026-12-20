package dev.ottlib.core.data

import androidx.datastore.preferences.core.mutablePreferencesOf
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.ottlib.core.model.TrackChoice
import org.junit.Assert.*
import org.junit.Test

class TrackMigrationTest {
    private val legacy = stringPreferencesKey("track_choices")
    private val saved = TrackChoices.encode(mapOf(7L to TrackChoice(subtitlesOff = true)))

    @Test fun claimedOnlyOnce() {
        val preferences = mutablePreferencesOf(legacy to saved)
        TrackChoices.migrate(preferences, "a")
        TrackChoices.migrate(preferences, "b")
        assertEquals(saved, preferences[stringPreferencesKey("track_choices/a")])
        assertNull(preferences[stringPreferencesKey("track_choices/b")])
    }

    @Test fun unknownOwnerCannotBeClaimedLater() {
        val preferences = mutablePreferencesOf(legacy to saved)
        TrackChoices.migrate(preferences, null)
        TrackChoices.migrate(preferences, "b")
        assertTrue(preferences.asMap().isEmpty())
    }
}
