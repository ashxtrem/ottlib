package dev.ottlib.core.presentation.ask

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.ottlib.core.model.AskMemory
import dev.ottlib.core.model.AskPreferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

enum class AskErase { Memory, History, Everything, Fact, Exchange }

/** Owner settings and the current viewer's personal controls are independently authorized. */
class AskSettingsViewModel(private val access: AskAccess, private val maintenance: Boolean) : ViewModel() {
    val name = access.name
    val owner = maintenance && access.session.canConfigureAsk
    val personal = access.session.canAsk
    var admin by mutableStateOf<AskSettingsDraft?>(null)
        private set
    var preferences by mutableStateOf<AskPreferences?>(null)
        private set
    var memory by mutableStateOf<AskMemory?>(null)
        private set
    var invalid by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var issue by mutableStateOf<String?>(null)
        private set
    var saved by mutableStateOf(false)
        private set
    var edit by mutableStateOf<AskFactEdit?>(null)
        private set
    private val api = access.api
    private val viewer = access.viewer
    private var task: Job? = null

    init {
        viewModelScope.launch {
            access.valid.first { !it }
            invalid = true
            task?.cancel()
            memory = null
            preferences = null
            admin = null
            edit = null
        }
        load()
    }

    fun load() {
        perform {
            edit = null
            if (personal) {
                try {
                    preferences = api.preferences(viewer)
                    memory = api.memory(viewer)
                } catch (e: Exception) {
                    if (e is CancellationException) throw e
                    issue = e.askError()
                    if (issue == "ACCESS_DENIED") access.refresh()
                }
            }
            if (owner) {
                val response = api.settings(viewer)
                admin = AskSettingsDraft(response.settings, response.providers, api.profiles(viewer))
            }
        }
    }

    fun change(draft: AskSettingsDraft) {
        if (!owner || invalid || busy || draft.settings.revision != admin?.settings?.revision) return
        admin = draft
        saved = false
    }

    fun probe(provider: String) {
        val current = admin ?: return
        if (!owner) return
        perform {
            val info = api.probe(viewer, provider)
            admin = current.checked(info, System.currentTimeMillis())
        }
    }

    fun save() {
        val current = admin ?: return
        if (!owner) return
        perform {
            val response = api.saveSettings(viewer, current.settings)
            admin = current.copy(settings = response.settings, providers = response.providers)
            saved = true
            access.refresh()
        }
    }

    fun updatePreferences(value: AskPreferences) {
        if (!personal || preferences == null) return
        perform {
            preferences = api.savePreferences(viewer, value)
            saved = true
            memory = api.memory(viewer)
        }
    }

    fun editFact(value: AskFactEdit?) {
        if (!personal || invalid || busy) return
        saved = false
        edit = value
    }

    fun saveFact() = updateFact(false)

    private fun updateFact(remove: Boolean) {
        val current = memory ?: return
        val change = edit ?: return
        if (!personal || (!remove && !change.valid)) return
        perform {
            memory = api.saveMemory(viewer, current.update(change, remove))
            saved = true
            edit = null
        }
    }

    fun erase(what: AskErase) {
        if (!personal || what == AskErase.Exchange) return
        if (what == AskErase.Fact) { updateFact(true); return }
        perform {
            when (what) {
                AskErase.Memory -> api.clearMemory(viewer)
                AskErase.History -> api.forget(viewer)
                AskErase.Everything -> api.reset(viewer)
                else -> return@perform
            }
            if (what == AskErase.History || what == AskErase.Everything) access.resets.emit(access.session.scope)
            edit = null
            memory = null
            saved = true
            preferences = api.preferences(viewer)
            memory = api.memory(viewer)
        }
    }

    private fun perform(action: suspend () -> Unit) {
        if (busy || invalid || !access.current()) return
        busy = true
        issue = null
        saved = false
        task = viewModelScope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                issue = e.askError()
                if (issue == "ACCESS_DENIED") access.refresh()
            } finally {
                busy = false
            }
        }
    }
}
