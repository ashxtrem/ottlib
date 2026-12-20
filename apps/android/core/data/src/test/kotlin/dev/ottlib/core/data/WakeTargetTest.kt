package dev.ottlib.core.data

import org.junit.Assert.*
import org.junit.Test

class WakeTargetTest {
    @Test fun sendsSixSyncBytesAndSixteenCopiesOfAnExplicitMac() {
        val packet = magicPacket("02:11:22:33:44:55")
        assertEquals(102, packet.size)
        assertTrue(packet.take(6).all { it.toInt() == -1 })
        repeat(16) {
            val start = 6 + it * 6
            assertArrayEquals(byteArrayOf(2, 17, 34, 51, 68, 85), packet.copyOfRange(start, start + 6))
        }
        for (bad in listOf("", "ff:ff:ff:ff:ff:ff", "00:00:00:00:00:00", "192.168.0.1")) {
            assertTrue(runCatching { magicPacket(bad) }.isFailure)
        }
    }
}
