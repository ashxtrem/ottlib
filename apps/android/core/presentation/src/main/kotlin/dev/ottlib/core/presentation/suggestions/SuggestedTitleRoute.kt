package dev.ottlib.core.presentation.suggestions

import android.net.Uri
import android.os.Bundle

/**
 * The navigation route both apps use for the details of a title the library lacks. It carries what the card already showed,
 * so the screen has something to show (and to send to Hashlark) before the details arrive.
 */
object SuggestedTitleRoute {
    const val PATTERN = "suggested/{mediaType}/{tmdbId}?title={title}&year={year}&poster={poster}&facts={facts}"
    /** The arguments after the `?`; register each as a string that defaults to "". */
    val optionalArguments = listOf("title", "year", "poster", "facts")

    fun of(item: SuggestedTitle) = "suggested/${item.mediaType}/${item.tmdbId}?title=${Uri.encode(item.title)}&year=${item.year ?: ""}" +
        "&poster=${Uri.encode(item.posterUrl.orEmpty())}&facts=${Uri.encode(item.facts)}"

    fun read(arguments: Bundle): SuggestedTitle {
        fun text(name: String) = arguments.getString(name).orEmpty()
        return SuggestedTitle(text("mediaType"), text("tmdbId"), text("title"), text("year").toIntOrNull(), text("poster").ifEmpty { null }, text("facts"))
    }
}
