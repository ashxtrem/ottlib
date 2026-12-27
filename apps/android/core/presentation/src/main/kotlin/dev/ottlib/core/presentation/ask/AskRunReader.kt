package dev.ottlib.core.presentation.ask

import dev.ottlib.core.model.AskEvent
import dev.ottlib.core.model.AskRun
import dev.ottlib.core.model.AskStart
import dev.ottlib.core.network.ApiException
import dev.ottlib.core.network.AskProtocolException
import dev.ottlib.core.network.AskViewerChanged
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.EOFException
import java.io.IOException

/** One request, one run ID. Reconnects resume the event cursor without repeating model work. */
internal class AskRunReader(private val access: AskAccess) {
    val viewer = access.viewer
    val released = CompletableDeferred<Unit>()
    private var stopped = false
    private var accepted: AskRun? = null

    fun stop() {
        if (stopped) return
        stopped = true
        accepted?.let { cancelOnServer(it) }
    }

    private fun cancelOnServer(run: AskRun) {
        access.cleanup.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                access.api.stop(viewer, run.runId)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) { /* A closed reader also expires on the server. */ }
        }.invokeOnCompletion { released.complete(Unit) }
    }

    suspend fun read(request: AskStart, onStart: (AskRun) -> Unit, onEvent: (AskEvent) -> Unit, reconnecting: () -> Unit) {
        access.runs.track(this)
        try {
            val run = start(request)
            checkActive()
            onStart(run)
            stream(run, onEvent, reconnecting)
            if (!request.privateSearch) released.complete(Unit)
        } catch (e: Exception) {
            if (accepted == null) released.complete(Unit) else stop()
            throw e
        }
    }

    private suspend fun start(request: AskStart): AskRun {
        // If Stop won while the 202 was in flight, let the handshake finish just to DELETE its ID.
        return withContext(NonCancellable) {
            val result = try {
                access.api.start(viewer, request)
            } catch (e: IOException) {
                if (e is ApiException || e is AskViewerChanged || stopped || !access.current()) throw e
                // A lost 202 may have left a live run. The identical request UUID recovers it idempotently.
                access.api.start(viewer, request)
            }
            accepted = result
            if (stopped) cancelOnServer(result)
            result
        }
    }

    private suspend fun stream(run: AskRun, onEvent: (AskEvent) -> Unit, reconnecting: () -> Unit) {
        var cursor = 0
        var attempt = 0
        while (true) {
            try {
                var terminal = false
                access.api.events(viewer, run.runId, cursor).collect { event ->
                    checkActive()
                    if (event.seq <= cursor) return@collect
                    if (event.seq != cursor + 1) throw AskSequenceGap()
                    onEvent(event)
                    cursor = event.seq
                    terminal = event is AskEvent.Finished
                }
                if (terminal) return
                throw EOFException()
            } catch (e: IOException) {
                if (e is ApiException || e is AskProtocolException || e is AskViewerChanged || attempt >= 3) throw e
                checkActive()
                reconnecting()
                delay(1_000L shl attempt++)
                checkActive()
            }
        }
    }

    private suspend fun checkActive() {
        currentCoroutineContext().ensureActive()
        if (stopped) throw CancellationException()
        if (!access.current()) throw AskViewerChanged()
    }
}

internal fun Exception.askError(): String = when (this) {
    is ApiException -> if (errorCode in setOf("REFERENCE_REQUIRED", "REFERENCE_UNAVAILABLE")) errorCode!! else when (statusCode) {
        401, 403 -> "ACCESS_DENIED"
        409 -> if (errorCode == "PROFILE_REQUIRED") "ACCESS_DENIED" else "CONFLICT"
        410 -> "EXPIRED"
        429 -> errorCode ?: "BUSY"
        400 -> errorCode?.takeIf { it == "INVALID_PROFILES" || it == "INVALID_MODEL" } ?: "INVALID_INPUT"
        else -> errorCode ?: "UNAVAILABLE"
    }
    is AskProtocolException -> "BAD_STREAM"
    is AskViewerChanged -> "ACCESS_DENIED"
    is IOException -> "DISCONNECTED"
    else -> "UNAVAILABLE"
}
