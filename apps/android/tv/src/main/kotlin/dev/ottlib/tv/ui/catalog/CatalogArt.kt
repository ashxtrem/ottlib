package dev.ottlib.tv.ui.catalog

import dev.ottlib.core.model.BrowseItem

/** Protected sessions only use the server's per-viewer artwork endpoints, including on retry. */
internal fun BrowseItem.forViewer(protectedMedia: Boolean) =
    if (protectedMedia) copy(posterUrl = null, backdropUrl = null) else this

internal fun BrowseItem.retryArt(wide: Boolean): String? =
    if (wide) artwork["poster240"] ?: backdropUrl ?: posterUrl else posterUrl
