package dev.ottlib.core.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Separate from durable progress. Hard cap of 40 rows of at most 256 KiB. */
class SummaryCache(context: Context) : SQLiteOpenHelper(context, "browse-cache.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE summaries (id TEXT PRIMARY KEY, saved INTEGER NOT NULL, payload TEXT NOT NULL)")
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        db.execSQL("DROP TABLE summaries")
        onCreate(db)
    }

    suspend fun put(key: String, text: String) = withContext(Dispatchers.IO) {
        if (text.toByteArray().size > 256 * 1024 || text.contains("?") && text.contains("/api/")) return@withContext
        val db = writableDatabase
        db.replace("summaries", null, ContentValues().apply {
            put("id", key)
            put("saved", System.currentTimeMillis())
            put("payload", text)
        })
        db.execSQL("DELETE FROM summaries WHERE id IN (SELECT id FROM summaries ORDER BY saved DESC LIMIT -1 OFFSET 40)")
    }

    suspend fun get(key: String) = withContext(Dispatchers.IO) {
        readableDatabase.rawQuery("SELECT saved,payload FROM summaries WHERE id=?", arrayOf(key)).use {
            if (it.moveToFirst()) it.getLong(0) to it.getString(1) else null
        }
    }
}
