package dev.ottlib.core.presentation.ask

import dev.ottlib.core.network.WatchViewer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.CopyOnWriteArraySet

/** Keep pending handshakes and cleanup jobs reachable even after their navigation entry is gone. */
internal class AskRuns {
    private val readers = CopyOnWriteArraySet<AskRunReader>()

    fun track(reader: AskRunReader) {
        readers.add(reader)
        reader.released.invokeOnCompletion { readers.remove(reader) }
    }

    suspend fun beforeDeselect(viewer: WatchViewer) = withContext(Dispatchers.Main.immediate) {
        val previous = readers.filter { it.viewer == viewer }
        previous.forEach { it.stop() }
        // A disconnected server must not indefinitely block a switch. Late cleanup still uses the old token.
        withTimeoutOrNull(2_000) { previous.forEach { it.released.join() } }
    }
}
