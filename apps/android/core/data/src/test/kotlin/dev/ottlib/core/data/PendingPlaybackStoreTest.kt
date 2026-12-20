package dev.ottlib.core.data

import dev.ottlib.core.model.PlaybackOrder
import dev.ottlib.core.model.PlaybackProgressUpdate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class PendingPlaybackStoreTest {
    private class FakeDisk : PlaybackDisk {
        val rows = mutableListOf<PendingPlayback>()
        var full = false
        override fun list(scope: String) = rows.filter { it.scope == scope }
        override fun put(event: PendingPlayback) {
            check(!full)
            rows.removeAll { it.key == event.key }
            rows.add(event)
        }
        override fun remove(event: PendingPlayback) { rows.remove(event) }
    }

    private fun save(seq: Long, terminal: Boolean = false, scope: String = "http://a:80/1", generation: String = "gen") =
        PendingPlayback(scope, 4, PlaybackProgressUpdate(90_000L - seq, 100_000, 27, PlaybackOrder(generation, seq)), terminal)

    @Test fun completionSurvivesRestartAndLateAck() = runBlocking {
        val disk = FakeDisk()
        val store = PendingPlaybackStore(disk)
        assertTrue(store.stage(save(1)))
        assertTrue(store.stage(save(2)))
        assertFalse(store.stage(save(1)))
        assertTrue(store.stage(save(3, true)))
        store.remove(save(2))
        assertFalse(store.stage(save(4)))
        val restarted = PendingPlaybackStore(disk)
        assertEquals(listOf(save(3, true)), restarted.list(save(1).scope))
    }

    @Test fun identicalIdsAcrossServersProfilesAndGenerationsDoNotCollide() = runBlocking {
        val store = PendingPlaybackStore(FakeDisk())
        val events = listOf(save(1), save(1, scope = "http://b:80/1"), save(1, scope = "http://a:80/2"), save(1, generation = "new"))
        for (event in events) assertTrue(store.stage(event))
        store.remove(events.first())
        for (event in events.drop(1)) assertEquals(listOf(event), store.list(event.scope))
    }

    @Test fun storageFailureIsReportedAndMemoryRetainsTerminalUntilRetry() = runBlocking {
        val disk = FakeDisk()
        val store = PendingPlaybackStore(disk)
        store.stage(save(1))
        disk.full = true
        val event = save(2, true)
        assertTrue(runCatching { store.stage(event) }.isFailure)
        assertEquals(listOf(event), store.list(event.scope))
        disk.full = false
        assertTrue(store.stage(event))
        assertEquals(listOf(event), PendingPlaybackStore(disk).list(event.scope))
    }
}
