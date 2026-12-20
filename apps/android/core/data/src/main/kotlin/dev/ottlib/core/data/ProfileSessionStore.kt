package dev.ottlib.core.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl

/** Where [ProfileSession] keeps profile session tokens; [ProfileSessionStore] in the app, an in-memory fake in tests. */
interface ProfileTokens {
    /** For the OkHttp interceptor, which runs on background threads. */
    fun tokenBlocking(server: HttpUrl): String?
    suspend fun save(server: HttpUrl, token: String)
    suspend fun clear(server: HttpUrl)
    suspend fun claimLegacyTracks(scope: String?) = Unit
    /** `origin#profileId` of the profile this device last used, to notice a profile change across restarts. */
    suspend fun lastProfile(): String?
    suspend fun saveLastProfile(key: String)
}

/** Profile session tokens, one per server origin (key `profile_session:<scheme://host:port>`), so each server remembers its profile. */
class ProfileSessionStore(private val context: Context) : ProfileTokens {
    @Volatile private var cached: Map<String, String>? = null

    /**
     * Only blocks on the very first call, which is the interceptor's on an OkHttp thread (every [ProfileSession] call
     * that reads a token first makes a request), so `runBlocking` never runs on the main thread.
     */
    override fun tokenBlocking(server: HttpUrl): String? = (cached ?: runBlocking { load() })[origin(server)]

    override suspend fun save(server: HttpUrl, token: String) {
        context.ottlibPreferences.edit { it[key(server)] = token }
        load()
    }

    override suspend fun clear(server: HttpUrl) {
        cached = (cached ?: load()) - origin(server)
        context.ottlibPreferences.edit { it.remove(key(server)) }
        load()
    }

    override suspend fun claimLegacyTracks(scope: String?) {
        context.ottlibPreferences.edit { TrackChoices.migrate(it, scope) }
    }

    override suspend fun lastProfile(): String? = context.ottlibPreferences.data.first()[LAST_PROFILE]

    override suspend fun saveLastProfile(key: String) {
        context.ottlibPreferences.edit { it[LAST_PROFILE] = key }
    }

    private suspend fun load(): Map<String, String> =
        context.ottlibPreferences.data.first().asMap()
            .mapNotNull { (key, value) -> if (key.name.startsWith(PREFIX) && value is String) key.name.removePrefix(PREFIX) to value else null }
            .toMap().also { cached = it }

    /** A missing capability endpoint must never downgrade a previously protected origin. */
    private fun protectedKey(server: HttpUrl) = stringPreferencesKey("protected_origin:" + origin(server))

    suspend fun wasProtected(server: HttpUrl) = context.ottlibPreferences.data.first()[protectedKey(server)] != null

    suspend fun verifiedPolicy(server: HttpUrl, installation: String, protected: Boolean) {
        context.ottlibPreferences.edit {
            if (protected) it[protectedKey(server)] = installation else it.remove(protectedKey(server))
        }
    }

    private fun key(server: HttpUrl): Preferences.Key<String> = stringPreferencesKey(PREFIX + origin(server))

    companion object {
        private const val PREFIX = "profile_session:"
        private val LAST_PROFILE = stringPreferencesKey("profile_last_used")
        fun origin(url: HttpUrl) = "${url.scheme}://${url.host}:${url.port}"
    }
}
