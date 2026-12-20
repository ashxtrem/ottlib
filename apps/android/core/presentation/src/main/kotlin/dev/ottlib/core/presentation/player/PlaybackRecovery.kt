package dev.ottlib.core.presentation.player

import dev.ottlib.core.data.PendingPlayback
import dev.ottlib.core.data.PendingPlaybackStore
import dev.ottlib.core.model.PlaybackProgressResult
import dev.ottlib.core.network.ApiException
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.WatchViewer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class PlaybackOwner(val viewer: WatchViewer, val scope: String)

enum class SaveStatus { Applied, Replaced, Superseded, Pending, StorageError, Missing }

// API v1 also returns applied=false when a previously accepted sequence is replayed
// after its acknowledgement was lost. A fresh sequence will confirm a real replacement.
internal fun progressStatus(applied: Boolean, replay: Boolean): SaveStatus = when {
    applied -> SaveStatus.Applied
    replay -> SaveStatus.Replaced
    else -> SaveStatus.Superseded
}

data class SaveResult(val status: SaveStatus, val progress: PlaybackProgressResult? = null)

/** A retry reuses the exact ordered write. It cannot open a new generation or trigger navigation. */
class PlaybackRecovery(
    private val api: OttlibApi,
    private val store: PendingPlaybackStore,
    private val appScope: CoroutineScope,
    val owner: () -> PlaybackOwner?,
    val resolveOwner: suspend (WatchViewer) -> PlaybackOwner? = { viewer -> owner()?.takeIf { it.viewer == viewer } },
    private val publishedReplay: suspend (PlaybackOwner, PendingPlayback, SaveResult) -> Unit = { _, _, _ -> },
) {
    // Keep retries for a slow, unrelated title from holding up foreground playback.
    private val locks = Array(32) { Mutex() }
    private fun sending(movieId: Long) = locks[(movieId.hashCode() and Int.MAX_VALUE) % locks.size]
    private val live = java.util.concurrent.ConcurrentHashMap.newKeySet<PendingPlayback>()
    internal val conflicts = MutableSharedFlow<PendingPlayback>(extraBufferCapacity = 16)
    private val outstanding = MutableStateFlow<List<PendingPlayback>>(emptyList())
    val pending = outstanding.asStateFlow()
    private val storage = MutableStateFlow(false)
    val storageError = storage.asStateFlow()

    private suspend fun refresh(user: PlaybackOwner): List<PendingPlayback> {
        val rows = store.list(user.scope)
        if (user == owner()) outstanding.value = rows
        return rows
    }

    suspend fun save(user: PlaybackOwner, event: PendingPlayback): SaveResult = guarded {
        require(user.scope == event.scope)
        if (!live.add(event)) return@guarded SaveResult(SaveStatus.Replaced)
        try {
            if (!store.stage(event)) return@guarded SaveResult(SaveStatus.Replaced)
            sending(event.movieId).withLock {
                if (event !in refresh(user)) return@withLock SaveResult(SaveStatus.Replaced)
                dispatch(user, event, replay = false)
            }
        } finally {
            live.remove(event)
        }
    }

    private suspend fun dispatch(user: PlaybackOwner, event: PendingPlayback, replay: Boolean): SaveResult {
        if (user != owner() || event.scope != user.scope) return SaveResult(SaveStatus.Pending)
        val result = try {
            if (event.complete) {
                api.complete(event.movieId, event.update.shelfId, user.viewer, event.order)
                SaveResult(SaveStatus.Applied)
            } else {
                val response = api.saveProgress(event.movieId, event.update, user.viewer)
                SaveResult(progressStatus(response.applied, replay), response)
            }
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) {
            when {
                error is ApiException && error.errorCode == "PLAYBACK_SUPERSEDED" -> SaveResult(SaveStatus.Superseded)
                error is ApiException && error.statusCode == 404 -> SaveResult(SaveStatus.Missing)
                else -> return SaveResult(SaveStatus.Pending)
            }
        }
        store.remove(event)
        refresh(user)
        // Retried writes carry their original order. Publication must never cause a replay.
        if (replay && result.status == SaveStatus.Applied && user == owner()) {
            try { publishedReplay(user, event, result) }
            catch (error: CancellationException) { throw error }
            catch (_: Exception) { /* The launcher will reconcile on the next accepted update. */ }
        }
        if (result.status == SaveStatus.Superseded || result.status == SaveStatus.Missing) {
            conflicts.emit(event)
            if (result.status == SaveStatus.Superseded) runCatching { api.refreshWatchState(event.movieId, user.viewer) }
        }
        return result
    }

    private suspend fun guarded(block: suspend () -> SaveResult): SaveResult = try {
        block().also { storage.value = false }
    } catch (error: CancellationException) { throw error }
    catch (_: Exception) {
        storage.value = true
        SaveResult(SaveStatus.StorageError)
    }

    suspend fun flush(user: PlaybackOwner, movie: Long? = null, discard: Boolean = false): SaveStatus = guarded {
        if (user != owner()) return@guarded SaveResult(SaveStatus.Pending)
        for (row in refresh(user).filter { movie == null || it.movieId == movie }) {
            sending(row.movieId).withLock {
                if (row in live || row !in refresh(user) || user != owner()) return@withLock
                if (discard) store.remove(row)
                else if (store.stage(row)) {
                    val result = dispatch(user, row, replay = true)
                    if ((result.status == SaveStatus.Applied || result.status == SaveStatus.Replaced) && !row.complete) {
                        runCatching { api.refreshWatchState(row.movieId, user.viewer) }
                    }
                }
            }
        }
        val unresolved = refresh(user).any { movie == null || it.movieId == movie }
        SaveResult(if (unresolved) SaveStatus.Pending else SaveStatus.Applied)
    }.status

    suspend fun reconnect() {
        outstanding.value = emptyList()
        val user = owner() ?: return
        for (backoff in listOf(0L, 1500L, 5000L)) {
            delay(backoff)
            if (user != owner() || flush(user) != SaveStatus.Pending) break
        }
    }

    fun retry() { appScope.launch { owner()?.let { flush(it) } } }

    fun discard(row: PendingPlayback) {
        val user = owner()?.takeIf { it.scope == row.scope } ?: return
        appScope.launch {
            guarded {
                sending(row.movieId).withLock {
                    store.remove(row)
                    refresh(user)
                    SaveResult(SaveStatus.Applied)
                }
            }
        }
    }
}
