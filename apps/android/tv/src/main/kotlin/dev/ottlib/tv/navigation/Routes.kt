package dev.ottlib.tv.navigation

import android.net.Uri
import dev.ottlib.tv.ui.components.TopDestination

object Routes {
    const val CONNECT = "connect?auto={auto}"
    const val PROFILES = "profiles"
    const val HOME = "home"
    const val LIBRARY = "library"
    const val SEARCH = "search"
    const val ASK = "ask"
    const val ASK_SETTINGS = "ask-settings"
    const val SETTINGS = "settings"
    const val HIDDEN = "hidden"
    const val COMPARE = "compare/{id}"
    const val DETAILS = "details/{id}"
    const val PLAYER = "player/{id}?fromStart={fromStart}"
    /** The library for one actor or one collection, pushed from Details (not a top tab). [NO_COLLECTION] means no collection. */
    const val FILTERED = "filtered?actor={actor}&collection={collection}&title={title}"
    const val NO_COLLECTION = -1L

    fun connect(autoConnect: Boolean) = "connect?auto=$autoConnect"
    fun filteredByActor(name: String) = "filtered?actor=${Uri.encode(name)}&title=${Uri.encode(name)}"
    fun filteredByCollection(id: Long, name: String) = "filtered?collection=$id&title=${Uri.encode(name)}"
    fun details(id: Long) = "details/$id"
    fun compare(id: Long) = "compare/$id"
    fun player(id: Long, fromStart: Boolean) = "player/$id?fromStart=$fromStart"

    fun of(destination: TopDestination) = when (destination) {
        TopDestination.Home -> HOME
        TopDestination.Library -> LIBRARY
        TopDestination.Movies -> "movie"
        TopDestination.Series -> "series"
        TopDestination.MyList -> "list"
        TopDestination.Search -> SEARCH
        TopDestination.Settings -> SETTINGS
    }
}
