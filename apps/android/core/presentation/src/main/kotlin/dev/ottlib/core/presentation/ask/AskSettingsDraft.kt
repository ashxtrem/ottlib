package dev.ottlib.core.presentation.ask

import dev.ottlib.core.model.AskMemory
import dev.ottlib.core.model.AskMemoryUpdate
import dev.ottlib.core.model.AskProviderInfo
import dev.ottlib.core.model.AskSettings
import dev.ottlib.core.model.ProfileSummary
import dev.ottlib.core.presentation.Choice

data class AskSettingsDraft(
    val settings: AskSettings,
    val providers: List<AskProviderInfo>,
    val profiles: List<ProfileSummary>,
    val checks: Map<String, Long> = emptyMap(),
) {
    val selected get() = providers.firstOrNull { it.id == settings.provider }
    private val models get() = selected?.takeIf { it.state == "ready" }?.models.orEmpty()
    private val model get() = models.firstOrNull { if (settings.model == null) it.isDefault else it.id == settings.model }
    val efforts get() = model?.efforts.orEmpty()
    val modelUnavailable get() = settings.model != null && model == null
    val effortUnavailable get() = settings.effort != null && settings.effort !in efforts
    val modelChoices get() = models.map { Choice(if (it.id == it.name) it.name else "${it.name} · ${it.id}", it.id) }

    fun checked(info: AskProviderInfo, now: Long) = copy(
        providers = providers.map { if (info.id == it.id) info else it },
        checks = checks + (info.id to now),
    )

    fun chooseProvider(id: String): AskSettingsDraft {
        if (settings.provider == id || providers.none { it.id == id && it.state == "ready" }) return this
        return copy(settings = settings.copy(provider = id, model = null, effort = null))
    }

    fun chooseModel(id: String?): AskSettingsDraft {
        if (id == settings.model || id != null && models.none { it.id == id }) return this
        return copy(settings = settings.copy(model = id, effort = null))
    }

    fun chooseEffort(value: String?): AskSettingsDraft =
        if (value == null || value in efforts) copy(settings = settings.copy(effort = value)) else this

    fun toggleProfile(id: Int): AskSettingsDraft {
        val ids = settings.allowedProfileIds
        if (profiles.none { it.id == id } || (id !in ids && ids.size >= 6)) return this
        return copy(settings = settings.copy(allowedProfileIds = if (id in ids) ids - id else ids + id))
    }
}

enum class AskFactGroup { Likes, Avoids, Preferences }

data class AskFactEdit(val group: AskFactGroup, val index: Int?, val value: String = "") {
    val valid get() = value.trim().length in 1..160 && !controls.containsMatchIn(value.trim())

    private companion object {
        val controls = Regex("""\p{C}""")
    }
}

fun AskMemory.facts(group: AskFactGroup): List<String> = when (group) {
    AskFactGroup.Likes -> likes
    AskFactGroup.Avoids -> avoids
    AskFactGroup.Preferences -> preferences
}

/** A change always belongs to the revision being reviewed. Never replay it against a fresh snapshot. */
internal fun AskMemory.update(edit: AskFactEdit, remove: Boolean): AskMemoryUpdate {
    val list = facts(edit.group).toMutableList()
    when {
        remove -> list.removeAt(requireNotNull(edit.index))
        edit.index == null -> { require(edit.valid && list.size < 24); list.add(edit.value.trim()) }
        else -> { require(edit.valid); list[edit.index] = edit.value.trim() }
    }
    val previous = AskMemoryUpdate(revision, likes, avoids, preferences)
    return when (edit.group) {
        AskFactGroup.Likes -> previous.copy(likes = list)
        AskFactGroup.Avoids -> previous.copy(avoids = list)
        AskFactGroup.Preferences -> previous.copy(preferences = list)
    }
}
