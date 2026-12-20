package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.data.HiddenTitleStore
import dev.ottlib.core.model.Capabilities
import dev.ottlib.core.network.WatchViewer

data class CatalogSession(
    val viewer: WatchViewer,
    val capabilities: Capabilities,
    val cacheAllowed: Boolean,
    val groupedBrowse: Boolean = true,
) {
    val hiddenScope = HiddenTitleStore.installation(capabilities.installationId, capabilities.dataEpoch)
    val viewerScope = with(capabilities) {
        listOf(viewer.origin.toString(), installationId, dataEpoch, profileId.toString())
            .joinToString("") { "${it.length}:$it" }
    }
    val scope = viewerScope + capabilities.policyRevision
    val launchKey = java.security.MessageDigest.getInstance("SHA-256").digest(scope.toByteArray())
        .take(16).joinToString("") { "%02x".format(it) }
    val restricted = "restricted" in capabilities.features
    val protectedMedia = restricted || "protectedMedia" in capabilities.features
    val enabled = (groupedBrowse || restricted) && listOf("catalog", "home", "list", "preferences", "search").all(capabilities::supports) &&
        (restricted || capabilities.supports("filters"))
}
