package dev.ottlib.core.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import dev.ottlib.core.model.PlaybackProgressUpdate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json

data class PendingPlayback(
    val scope: String,
    val movieId: Long,
    val update: PlaybackProgressUpdate,
    val complete: Boolean,
) {
    val order = requireNotNull(update.order)
    internal val key get() = Triple(scope, movieId, order.generation)

    fun replaces(other: PendingPlayback): Boolean = key == other.key &&
        (if (complete != other.complete) complete else order.sequence > other.order.sequence)
}

internal interface PlaybackDisk {
    fun list(scope: String): List<PendingPlayback>
    fun put(event: PendingPlayback)
    fun remove(event: PendingPlayback)
}

private class PlaybackDatabase(context: Context) : SQLiteOpenHelper(context, "pending-playback.db", null, 1), PlaybackDisk {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""CREATE TABLE saves(scope TEXT, movie INTEGER, generation TEXT, seq INTEGER,
            terminal INTEGER, payload TEXT, PRIMARY KEY(scope,movie,generation))""")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    override fun list(scope: String): List<PendingPlayback> =
        readableDatabase.rawQuery("SELECT movie,payload,terminal FROM saves WHERE scope=?", arrayOf(scope)).use { cursor ->
            buildList {
                while (cursor.moveToNext()) add(PendingPlayback(scope, cursor.getLong(0),
                    Json.decodeFromString(PlaybackProgressUpdate.serializer(), cursor.getString(1)), cursor.getInt(2) == 1))
            }
        }

    override fun put(event: PendingPlayback) {
        writableDatabase.replaceOrThrow("saves", null, ContentValues().apply {
            put("scope", event.scope)
            put("movie", event.movieId)
            put("generation", event.order.generation)
            put("seq", event.order.sequence)
            put("terminal", event.complete)
            put("payload", Json.encodeToString(PlaybackProgressUpdate.serializer(), event.update))
        })
    }

    override fun remove(event: PendingPlayback) {
        writableDatabase.delete("saves", "scope=? AND movie=? AND generation=? AND seq=? AND terminal=?",
            arrayOf(event.scope, event.movieId.toString(), event.order.generation, event.order.sequence.toString(), if (event.complete) "1" else "0"))
    }
}

/** One application instance. Keep failed writes in memory until durable storage works again. */
interface PendingPlaybackQueue {
    suspend fun list(scope: String): List<PendingPlayback>
    suspend fun stage(event: PendingPlayback): Boolean
    suspend fun remove(event: PendingPlayback)
}

class PendingPlaybackStore internal constructor(private val disk: PlaybackDisk) : PendingPlaybackQueue {
    constructor(context: Context) : this(PlaybackDatabase(context))
    private val mutex = Mutex()
    private val memory = mutableMapOf<Triple<String, Long, String>, PendingPlayback>()

    private suspend fun <T> access(block: () -> T) = mutex.withLock { withContext(Dispatchers.IO) { block() } }

    override suspend fun list(scope: String) = access {
        val rows = disk.list(scope).associateBy { it.key }.toMutableMap()
        for (event in memory.values.filter { it.scope == scope }) {
            val current = rows[event.key]
            if (current == null || event.replaces(current)) rows[event.key] = event
        }
        rows.values.toList()
    }

    override suspend fun stage(event: PendingPlayback): Boolean = access {
        val previous = memory[event.key]
        if (previous != null && previous != event && !event.replaces(previous)) return@access false
        memory[event.key] = event
        val rows = disk.list(event.scope)
        val current = rows.find { it.key == event.key }
        if (current != null && current != event && !event.replaces(current)) {
            memory.remove(event.key)
            return@access false
        }
        check(current != null || rows.size < 256) { "Pending playback storage is full" }
        disk.put(event)
        memory.remove(event.key)
        true
    }

    override suspend fun remove(event: PendingPlayback) = access {
        disk.remove(event)
        if (memory[event.key] == event) memory.remove(event.key)
    }
}
