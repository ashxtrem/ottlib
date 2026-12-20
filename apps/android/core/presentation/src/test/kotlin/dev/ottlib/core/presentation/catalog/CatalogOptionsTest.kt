package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.model.CatalogPreferences
import dev.ottlib.core.model.FilterRules
import org.junit.Assert.*
import org.junit.Test

class CatalogOptionsTest {
    @Test fun permissionChangesInvalidateOnlyTheBrowseScope() {
        val api = dev.ottlib.core.network.OttlibApi(okhttp3.OkHttpClient()) {
            okhttp3.HttpUrl.Builder().scheme("http").host("localhost").build()
        }
        val viewer = checkNotNull(api.watchViewer())
        val caps = dev.ottlib.core.model.Capabilities("first", "epoch", 1, "policy", "revision",
            dev.ottlib.core.model.CatalogPermissions(false, true), mapOf("catalog" to 1))
        val kids = caps.copy(features = listOf("catalog", "search", "home", "list", "preferences", "restricted").associateWith { 1 })
        assertTrue(CatalogSession(viewer, kids, false).enabled)
        assertTrue(CatalogSession(viewer, kids, false).protectedMedia)
        assertFalse(CatalogSession(viewer, kids.copy(features = kids.features - "home"), false).enabled)
        assertTrue(CatalogSession(viewer, kids, false, groupedBrowse = false).enabled)
        assertFalse(CatalogSession(viewer, kids.copy(features = kids.features - "home"), false, groupedBrowse = false).enabled)
        val adult = kids.copy(features = kids.features - "restricted" + ("filters" to 1))
        assertTrue(CatalogSession(viewer, adult, true).enabled)
        assertFalse(CatalogSession(viewer, adult, true, groupedBrowse = false).enabled)
        val original = CatalogSession(viewer, caps, true)
        val changed = CatalogSession(viewer, caps.copy(policyRevision = "new"), false)
        assertEquals(original.hiddenScope, CatalogSession(viewer, caps.copy(profileId = 2), false).hiddenScope)
        assertNotEquals(original.hiddenScope, CatalogSession(viewer, caps.copy(dataEpoch = "restored"), true).hiddenScope)
        assertNotEquals(original.scope, changed.scope)
        assertEquals(original.viewerScope, changed.viewerScope)
        assertNotEquals(original.viewerScope, CatalogSession(viewer, caps.copy(dataEpoch = "restored"), true).viewerScope)
    }

    @Test fun searchSeparatesDirectorAndActorWithSharedFilters() {
        val search = BrowseOptions(FilterRules(audioLanguage = "Hindi", quality = "4K"), text = "Action")
        val sections = search.sections("search")
        assertEquals(listOf("suggest", "title", "episode", "actor", "director", "collection"), sections.map { it.id })
        assertTrue(sections.all { it.query["quality"] == "4K" && it.query["audioLanguage"] == "Hindi" })
        assertEquals("director", sections.single { it.id == "director" }.query["group"])
        assertTrue(search.copy(text = "  ").sections("search").isEmpty())
    }

    @Test fun rowOrderPreservesPersonalSettingsAndStopsAtBoundaries() {
        val prefs = CatalogPreferences(1, emptyList(), listOf("hidden"), false, null, "en", true, false)
        val rows = listOf("recent", "movies", "list").map { Section(it, it, it) }
        assertEquals(prefs, prefs.move(rows, "list", 1))
        assertEquals(prefs.copy(rowOrder = listOf("recent", "list", "movies")), prefs.move(rows, "list", -1))
    }
}
