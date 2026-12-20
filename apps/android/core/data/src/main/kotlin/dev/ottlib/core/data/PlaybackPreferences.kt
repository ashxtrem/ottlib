package dev.ottlib.core.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import dev.ottlib.core.model.PictureMode
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

/**
 * Per-TV playback preferences. Language codes are as the server reports them (`eng`, `hin`, …): a null audio
 * language keeps the file's default track; a null subtitle language means subtitles off (forced ones still show).
 */
data class PlaybackSettings(
    val unifiedControls: Boolean = false,
    val matchFrameRate: Boolean = false,
    val autoRecover: Boolean = false,
    val captions: CaptionStyle = CaptionStyle(),
    val audioLanguage: String? = null,
    val subtitleLanguage: String? = null,
    val subtitleSearchLanguages: List<String> = emptyList(),
    val skipBackSeconds: Int = DEFAULT_SKIP_SECONDS,
    val skipForwardSeconds: Int = DEFAULT_SKIP_SECONDS,
    val defaultPictureMode: PictureMode = PictureMode.Fit,
    val pictureHintShown: Boolean = false,
    /** When on, changing audio/subtitles during playback also updates the language defaults for new titles. */
    val languagesFollowLastChoice: Boolean = false,
    /** Seconds the ended screen counts down before playing the next title; 0 means wait for the viewer. */
    val autoPlayNextSeconds: Int = DEFAULT_AUTO_PLAY_SECONDS,
) {
    companion object {
        const val DEFAULT_SKIP_SECONDS = 10
        const val DEFAULT_AUTO_PLAY_SECONDS = 10
        val SKIP_BACK_CHOICES = listOf(5, 10, 15, 30)
        val SKIP_FORWARD_CHOICES = listOf(5, 10, 15, 30, 60)
        val AUTO_PLAY_CHOICES = listOf(0, 5, 10, 15, 30)
    }
}

data class CaptionStyle(val delayMs: Int = 0, val size: Int = 100, val background: Boolean = true, val lift: Int = 8)

class PlaybackPreferences(private val context: Context, private val scope: () -> String? = { null }) {
    private val unified = booleanPreferencesKey("unified_controller")
    private val match = booleanPreferencesKey("frame_rate_match")
    private val recover = booleanPreferencesKey("auto_recover")
    private fun scoped(name: String) = "$name/${scope() ?: "device"}"
    private val audioKey = stringPreferencesKey("audio_language")
    private val subtitleKey = stringPreferencesKey("subtitle_language")
    private val subtitleSearchKey = stringPreferencesKey("subtitle_search_languages")
    private val skipBackKey = intPreferencesKey("skip_back_seconds")
    private val skipForwardKey = intPreferencesKey("skip_forward_seconds")
    private val pictureModeKey = stringPreferencesKey("default_picture_mode")
    private val pictureHintKey = booleanPreferencesKey("picture_hint_shown")
    private val followChoiceKey = booleanPreferencesKey("languages_follow_last_choice")
    private val autoPlayKey = intPreferencesKey("auto_play_next_seconds")

    val settings: Flow<PlaybackSettings> = context.ottlibPreferences.data.map {
        PlaybackSettings(
            unifiedControls = it[unified] ?: false,
            matchFrameRate = it[match] ?: false,
            autoRecover = it[recover] ?: false,
            captions = CaptionStyle(
                it[intPreferencesKey(scoped("caption_delay"))] ?: 0,
                it[intPreferencesKey(scoped("caption_size"))] ?: 100,
                it[booleanPreferencesKey(scoped("caption_background"))] ?: true,
                it[intPreferencesKey(scoped("caption_lift"))] ?: 8,
            ),
            audioLanguage = (it[stringPreferencesKey(scoped(audioKey.name))] ?: it[audioKey])?.ifBlank { null },
            subtitleLanguage = (it[stringPreferencesKey(scoped(subtitleKey.name))] ?: it[subtitleKey])?.ifBlank { null },
            subtitleSearchLanguages = (it[stringPreferencesKey(scoped(subtitleSearchKey.name))] ?: it[subtitleSearchKey])?.split(',')?.filter(String::isNotBlank).orEmpty(),
            skipBackSeconds = it[skipBackKey] ?: PlaybackSettings.DEFAULT_SKIP_SECONDS,
            skipForwardSeconds = it[skipForwardKey] ?: PlaybackSettings.DEFAULT_SKIP_SECONDS,
            defaultPictureMode = PictureMode.fromName(it[pictureModeKey]) ?: PictureMode.Fit,
            pictureHintShown = it[pictureHintKey] ?: false,
            languagesFollowLastChoice = it[booleanPreferencesKey(scoped(followChoiceKey.name))] ?: it[followChoiceKey] ?: false,
            autoPlayNextSeconds = it[autoPlayKey] ?: PlaybackSettings.DEFAULT_AUTO_PLAY_SECONDS,
        )
    }

    suspend fun unifiedControls(enabled: Boolean) = set(unified, enabled)
    suspend fun matchFrameRate(enabled: Boolean) = set(match, enabled)
    suspend fun autoRecover(enabled: Boolean) = set(recover, enabled)
    suspend fun captions(style: CaptionStyle) {
        val owner = scope() ?: "device"
        context.ottlibPreferences.edit {
            it[intPreferencesKey("caption_delay/$owner")] = style.delayMs
            it[intPreferencesKey("caption_size/$owner")] = style.size
            it[booleanPreferencesKey("caption_background/$owner")] = style.background
            it[intPreferencesKey("caption_lift/$owner")] = style.lift
        }
    }

    suspend fun current(): PlaybackSettings = settings.first()

    suspend fun setAudioLanguage(language: String?, owner: String = scope() ?: "device") = set(stringPreferencesKey("${audioKey.name}/$owner"), language.orEmpty())
    suspend fun setSubtitleLanguage(language: String?, owner: String = scope() ?: "device") = set(stringPreferencesKey("${subtitleKey.name}/$owner"), language.orEmpty())
    suspend fun setSubtitleSearchLanguages(languages: List<String>) = set(stringPreferencesKey(scoped(subtitleSearchKey.name)), languages.joinToString(","))
    suspend fun setSkipBackSeconds(seconds: Int) = set(skipBackKey, seconds)
    suspend fun setSkipForwardSeconds(seconds: Int) = set(skipForwardKey, seconds)
    suspend fun setDefaultPictureMode(mode: PictureMode) = set(pictureModeKey, mode.name)
    suspend fun markPictureHintShown() = set(pictureHintKey, true)
    suspend fun setLanguagesFollowLastChoice(enabled: Boolean) = set(booleanPreferencesKey(scoped(followChoiceKey.name)), enabled)
    suspend fun setAutoPlayNextSeconds(seconds: Int) = set(autoPlayKey, seconds)

    private suspend fun <T> set(key: Preferences.Key<T>, value: T?) {
        context.ottlibPreferences.edit { if (value == null) it.remove(key) else it[key] = value }
    }
}
