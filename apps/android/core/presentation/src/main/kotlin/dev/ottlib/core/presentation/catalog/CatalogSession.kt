package dev.ottlib.core.presentation.catalog

import dev.ottlib.core.model.Capabilities
import dev.ottlib.core.network.WatchViewer

data class CatalogSession(val viewer: WatchViewer, val capabilities: Capabilities, val cacheAllowed: Boolean) {
    val scope = with(capabilities) {
        listOf(viewer.origin.toString(), installationId, dataEpoch, profileId.toString(), policyRevision)
            .joinToString("") { "${it.length}:$it" }
    }
    val launchKey = java.security.MessageDigest.getInstance("SHA-256").digest(scope.toByteArray())
        .take(16).joinToString("") { "%02x".format(it) }
    val enabled = listOf("catalog", "home", "list", "preferences", "filters", "search").all(capabilities::supports)
}
