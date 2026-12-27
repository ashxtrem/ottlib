package dev.ottlib.core.presentation.ask

import dev.ottlib.core.data.current
import dev.ottlib.core.model.AskPick
import dev.ottlib.core.model.HiddenTitle
import dev.ottlib.core.network.AskApi
import dev.ottlib.core.presentation.AppContainer
import dev.ottlib.core.presentation.catalog.CatalogNavigation
import dev.ottlib.core.presentation.catalog.CatalogSession
import dev.ottlib.core.presentation.suggestions.toSuggestedTitle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.combine

val CatalogSession?.canAsk: Boolean
    get() = this != null && !restricted && capabilities.supports("ask")

val CatalogSession?.canConfigureAsk: Boolean
    get() = this != null && !restricted && capabilities.supports("askAdmin") && capabilities.permissions.canMaintain

/** An Ask card always opens details. Only the separate, permitted Find gesture can send a title. */
fun AppContainer.openAskPick(vm: AskViewModel, nav: CatalogNavigation, pick: AskPick) {
    val bound = catalogSession.value ?: return
    if (!bound.canAsk || bound.viewer != vm.session.viewer || bound.scope != vm.session.scope ||
        bound.viewer != api.watchViewer() || vm.invalid || pick !in vm.visible.picks) return
    when (pick) {
        is AskPick.Library -> {
            playbackSequence.clear()
            if (bound.enabled) nav.open(pick.item, null) else pick.item.movieId?.let(nav.file)
        }
        is AskPick.Discover -> nav.suggested(pick.suggestion.toSuggestedTitle(api::resolve))
    }
}

/** The screen owns its jobs. Only best-effort Stop calls can outlive its navigation entry. */
class AskAccess internal constructor(
    val session: CatalogSession,
    val name: String,
    val api: AskApi,
    val hidden: Flow<List<HiddenTitle>>,
    val valid: Flow<Boolean>,
    val current: () -> Boolean,
    val cleanup: CoroutineScope,
    val refresh: () -> Unit,
    internal val resets: MutableSharedFlow<String> = MutableSharedFlow(extraBufferCapacity = 4),
    internal val runs: AskRuns = AskRuns(),
) {
    val viewer = session.viewer
}

fun AppContainer.askAccess(bound: CatalogSession, settings: Boolean = false): AskAccess {
    fun valid(session: CatalogSession?): Boolean = session != null &&
        session.viewer == bound.viewer && session.scope == bound.scope &&
        if (settings) session.canAsk == bound.canAsk && session.canConfigureAsk == bound.canConfigureAsk
        else session.canAsk

    return AskAccess(
        bound, profileSession.state.value.current?.name.orEmpty(), api.ask,
        hiddenTitles.bind(bound.hiddenScope).titles,
        combine(catalogSession, negotiated) { session, viewer -> viewer == bound.viewer && valid(session) },
        { valid(catalogSession.value) && negotiated.value == bound.viewer && api.watchViewer() == bound.viewer },
        appScope, ::refreshMaintenance, askResets, askRuns,
    )
}
