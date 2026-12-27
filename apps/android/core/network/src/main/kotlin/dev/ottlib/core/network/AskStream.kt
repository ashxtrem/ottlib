package dev.ottlib.core.network

import dev.ottlib.core.model.AskEvent
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.*
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.EOFException
import java.io.IOException

private const val MAX_EVENT_BYTES = 128L * 1024

class AskProtocolException : IOException("Invalid recommendation stream")
class AskViewerChanged : IOException("Viewer changed")

/** Read on OkHttp's worker. A bounded delimiter search handles split UTF-8 and never buffers an unbounded line. */
internal fun askEvents(
    client: OkHttpClient,
    request: Request,
    runId: String,
    stillCurrent: () -> Boolean,
): Flow<AskEvent> = callbackFlow {
    if (!stillCurrent()) throw AskViewerChanged()
    val call = client.newCall(request)
    call.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { close(e) }

        override fun onResponse(call: Call, response: Response) {
            try {
                response.use {
                    if (!stillCurrent()) throw AskViewerChanged()
                    if (!it.isSuccessful) throw httpError(it.code, it.peekBody(8192).string())
                    val body = it.body ?: throw AskProtocolException()
                    if (body.contentType()?.subtype != "x-ndjson") throw AskProtocolException()
                    val source = body.source()
                    while (!call.isCanceled()) {
                        val size = source.indexOf(10.toByte(), 0, MAX_EVENT_BYTES + 1)
                        if (size < 0) {
                            if (source.buffer.size > MAX_EVENT_BYTES) throw AskProtocolException()
                            throw EOFException("Recommendation stream interrupted")
                        }
                        val bytes = source.readByteArray(size)
                        source.skip(1)
                        if (!stillCurrent()) throw AskViewerChanged()
                        if (bytes.isEmpty() || (size == 1L && bytes[0] == 13.toByte())) continue
                        val event = decodeAskEvent(bytes, runId)
                        if (trySendBlocking(event).isFailure || event is AskEvent.Finished) break
                    }
                }
                close()
            } catch (e: Exception) {
                close(e)
            }
        }
    })
    // Cancels an outstanding read even if the peer has gone silent.
    awaitClose { call.cancel() }
}

internal fun decodeAskEvent(bytes: ByteArray, runId: String): AskEvent {
    try {
        val element = OttlibJson.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)).jsonObject
        val kind = element.getValue("kind").jsonPrimitive.content
        val event = if (kind !in knownKinds && element["optional"]?.jsonPrimitive?.booleanOrNull == true &&
            "outcome" !in element) {
            // Preserve the replay cursor when a newer server sends an explicitly skippable extension.
            AskEvent.Notice(element.getValue("v").jsonPrimitive.int, element.getValue("runId").jsonPrimitive.content,
                element.getValue("seq").jsonPrimitive.int, "OPTIONAL_EXTENSION")
        } else OttlibJson.decodeFromJsonElement<AskEvent>(element)
        require(event.v == 1 && event.seq > 0 && event.runId == runId)
        return event
    } catch (_: Exception) {
        // Serialization exceptions may contain viewer data. Never forward them to logs or UI.
        throw AskProtocolException()
    }
}

private val knownKinds = setOf("progress", "library", "discover", "notice", "finished")
