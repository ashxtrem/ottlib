package dev.ottlib.core.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.ottlib.core.model.HiddenTitle
import dev.ottlib.core.model.toHiddenTitle
import dev.ottlib.core.model.Movie
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/** Device preferences shared by profiles, fenced by the negotiated library identity. */
class HiddenTitleStore(
    private val context: Context,
    private val scopes: Flow<String?>,
    private val current: () -> String?,
) {
    private fun observe(accept: (String) -> Boolean) =
        combine(scopes, context.ottlibPreferences.data) { scope, preferences ->
            HiddenTitles.read(preferences, scope?.takeIf { it == current() && accept(it) })
        }.distinctUntilChanged()

    val titles = observe { true }
    val keys: Flow<Set<String>> = titles.map { list -> list.mapTo(HashSet()) { it.key } }.distinctUntilChanged()

    // The old list has no evidence of origin. Never claim it for the first server visited after upgrade.
    val hasUnassigned = context.ottlibPreferences.data.map { HiddenTitles.hasUnassigned(it) }.distinctUntilChanged()

    /** Capture before fetching a movie or launching an edit so a late result cannot move to another library. */
    fun bind(scope: String? = current()) = Bound(scope)

    inner class Bound(private val scope: String?) {
        val titles = observe { it == scope }
        val keys: Flow<Set<String>> = titles.map { list -> list.mapTo(HashSet()) { it.key } }.distinctUntilChanged()

        fun active() = scope != null && scope == current()

        suspend fun hide(movie: Movie) = edit { HiddenTitles.with(it, movie.toHiddenTitle()) }
        suspend fun unhide(key: String) = edit { HiddenTitles.without(it, key) }
        suspend fun unhideAll() = edit { emptyList() }

        private suspend fun edit(change: (List<HiddenTitle>) -> List<HiddenTitle>) {
            if (scope == null) return
            context.ottlibPreferences.edit { preferences ->
                if (active()) preferences[HiddenTitles.key(scope)] = HiddenTitles.encode(change(HiddenTitles.read(preferences, scope)))
            }
        }
    }

    companion object {
        fun installation(id: String, epoch: String) = "installation:${id.length}:$id:$epoch"
        fun legacy(origin: String) = "origin:$origin"
    }
}

/** Storage format for [HiddenTitleStore]: a JSON list, oldest first, capped. */
internal object HiddenTitles {
    fun key(scope: String) = stringPreferencesKey("hidden_titles:$scope")

    fun read(preferences: Preferences, scope: String?): List<HiddenTitle> =
        scope?.let { decode(preferences[key(it)]) }.orEmpty()

    fun hasUnassigned(preferences: Preferences): Boolean =
        preferences[stringPreferencesKey("hidden_titles")]?.let { it != "[]" && it.isNotBlank() } == true

    const val MAX_ENTRIES = 2000
    private val json = Json { ignoreUnknownKeys = true }
    private val serializer = ListSerializer(HiddenTitle.serializer())

    fun decode(stored: String?): List<HiddenTitle> =
        stored?.let { runCatching { json.decodeFromString(serializer, it) }.getOrNull() }.orEmpty()

    fun encode(titles: List<HiddenTitle>): String = json.encodeToString(serializer, titles)

    /** Re-hiding a title moves it to the end; every episode of a show maps to the same entry. */
    fun with(titles: List<HiddenTitle>, title: HiddenTitle): List<HiddenTitle> =
        (titles.filterNot { it.key == title.key } + title).takeLast(MAX_ENTRIES)

    fun without(titles: List<HiddenTitle>, key: String): List<HiddenTitle> = titles.filterNot { it.key == key }
}
