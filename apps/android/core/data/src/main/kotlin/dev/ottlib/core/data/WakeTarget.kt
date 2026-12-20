package dev.ottlib.core.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

internal fun magicPacket(mac: String): ByteArray {
    require(mac.matches(Regex("[0-9a-fA-F]{2}([:-][0-9a-fA-F]{2}){5}")))
    val bytes = mac.split(':', '-').map { it.toInt(16) }
    require(bytes.first() and 1 == 0 && bytes.any { it != 0 })
    return ByteArray(102) { if (it < 6) (-1).toByte() else bytes[it % 6].toByte() }
}

class WakeTarget(private val context: Context) {
    private fun key(url: HttpUrl) = stringPreferencesKey("wake:" + ProfileSessionStore.origin(url))

    suspend fun read(url: HttpUrl) = context.ottlibPreferences.data.first()[key(url)]

    suspend fun save(url: HttpUrl, mac: String) {
        if (mac.isNotBlank()) magicPacket(mac)
        context.ottlibPreferences.edit { if (mac.isBlank()) it.remove(key(url)) else it[key(url)] = mac }
    }

    suspend fun send(url: HttpUrl) = withContext(Dispatchers.IO) {
        val packet = magicPacket(checkNotNull(read(url)))
        DatagramSocket().use {
            it.broadcast = true
            it.send(DatagramPacket(packet, packet.size, InetAddress.getByName("255.255.255.255"), 9))
        }
    }
}
