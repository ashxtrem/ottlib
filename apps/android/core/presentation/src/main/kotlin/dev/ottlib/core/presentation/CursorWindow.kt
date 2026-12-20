package dev.ottlib.core.presentation

/** Stop after three consecutive invisible pages. Only an explicit action opens another window. */
internal class CursorWindow {
    private val seen = mutableSetOf<String>()
    private var invisible = 0

    fun reset() {
        seen.clear()
        invisible = 0
    }

    fun accept(cursor: String?, visible: Boolean): Boolean {
        if (cursor != null && !seen.add(cursor)) return false
        invisible = if (visible) 0 else invisible + 1
        return true
    }

    val paused get() = invisible >= 3
    fun resume() { invisible = 0 }
}
