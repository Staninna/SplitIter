package nl.staninna.splititer.data

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class QueueUploaderTest {
    private class FakeStore(events: List<QueuedEvent>) : QueueStore {
        val events = events.toMutableList()
        override suspend fun pending() = events.filter { !it.failed }.sortedBy { it.seq }
        override suspend fun markFailed(seq: Long, message: String) {
            val i = events.indexOfFirst { it.seq == seq }
            events[i] = events[i].copy(failed = true, error = message)
        }
        override suspend fun remove(seq: Long) {
            events.removeAll { it.seq == seq }
        }
    }

    /** Answers each event by its id: a status code, or an IOException for "offline". */
    private class FakeSender(val answers: MutableMap<String, Int> = mutableMapOf(), val photos: Map<String, ByteArray> = emptyMap()) : EventSender {
        val posted = mutableListOf<String>()
        val uploadedPhotos = mutableListOf<String>()
        var offline = false
        var onPost: (() -> Unit)? = null

        override suspend fun photo(uuid: String) = photos[uuid]
        override suspend fun putPhoto(uuid: String, ledgerId: String, jpeg: ByteArray) {
            if (offline) throw IOException("offline")
            uploadedPhotos += uuid
        }
        override suspend fun post(ledgerId: String, event: EventEnvelope) {
            if (offline) throw IOException("offline")
            val status = answers[event.id] ?: 201
            if (status >= 400) throw HttpError(status, "invalid", "refused ${event.id}")
            posted += event.id
            onPost?.invoke()
        }
    }

    private fun event(seq: Long, ledger: String = "l1", photo: String? = null) =
        QueuedEvent(seq = seq, ledgerId = ledger, eventId = "e$seq", type = Events.ENTRY_CREATED, data = "{}", photo = photo, createdAt = seq)

    @Test
    fun uploadsInQueueOrder() = runTest {
        val store = FakeStore(listOf(event(3), event(1), event(2, ledger = "l2")))
        val sender = FakeSender()
        val outcome = QueueUploader(store, sender).run()
        assertEquals(listOf("e1", "e2", "e3"), sender.posted)
        assertTrue(store.events.isEmpty())
        assertEquals(UploadOutcome.Done(setOf("l1", "l2")), outcome)
    }

    @Test
    fun aRefusedEventIsMarkedFailedAndTheRestGoesOn() = runTest {
        val store = FakeStore(listOf(event(1), event(2), event(3)))
        val sender = FakeSender(mutableMapOf("e2" to 422))
        val outcome = QueueUploader(store, sender).run()
        assertEquals(listOf("e1", "e3"), sender.posted)
        assertEquals(1, store.events.size)
        val failed = store.events.single()
        assertEquals("e2", failed.eventId)
        assertTrue(failed.failed)
        assertEquals("refused e2", failed.error)
        assertTrue(outcome is UploadOutcome.Done)
    }

    @Test
    fun aServerErrorStopsTheQueueSoNothingOvertakes() = runTest {
        val store = FakeStore(listOf(event(1), event(2), event(3)))
        val sender = FakeSender(mutableMapOf("e2" to 503))
        val outcome = QueueUploader(store, sender).run()
        assertEquals(listOf("e1"), sender.posted)
        assertEquals(listOf("e2", "e3"), store.events.map { it.eventId })
        assertTrue(store.events.none { it.failed })
        assertTrue(outcome is UploadOutcome.Retry)
    }

    @Test
    fun offlineKeepsEverythingForLater() = runTest {
        val store = FakeStore(listOf(event(1), event(2)))
        val sender = FakeSender().apply { offline = true }
        val outcome = QueueUploader(store, sender).run()
        assertTrue(outcome is UploadOutcome.Retry)
        assertEquals(2, store.events.size)
        assertTrue(store.events.none { it.failed })

        sender.offline = false
        assertTrue(QueueUploader(store, sender).run() is UploadOutcome.Done)
        assertEquals(listOf("e1", "e2"), sender.posted)
    }

    @Test
    fun tooManyRequestsIsRetriedNotFailed() = runTest {
        val store = FakeStore(listOf(event(1)))
        val outcome = QueueUploader(store, FakeSender(mutableMapOf("e1" to 429))).run()
        assertTrue(outcome is UploadOutcome.Retry)
        assertTrue(store.events.single().let { !it.failed })
    }

    @Test
    fun aRevokedDeviceStopsWithoutFailingAnything() = runTest {
        val store = FakeStore(listOf(event(1), event(2)))
        val outcome = QueueUploader(store, FakeSender(mutableMapOf("e1" to 401))).run()
        assertTrue(outcome is UploadOutcome.SignedOut)
        assertTrue(store.events.none { it.failed })
    }

    @Test
    fun thePhotoGoesUpBeforeItsEntry() = runTest {
        val store = FakeStore(listOf(event(1, photo = "p1")))
        val sender = FakeSender(photos = mapOf("p1" to byteArrayOf(1)))
        QueueUploader(store, sender).run()
        assertEquals(listOf("p1"), sender.uploadedPhotos)
        assertEquals(listOf("e1"), sender.posted)
    }

    @Test
    fun eventsQueuedDuringTheUploadGoUpInTheSameRun() = runTest {
        val store = FakeStore(listOf(event(1)))
        val sender = FakeSender()
        sender.onPost = {
            if (store.events.none { it.seq == 2L } && sender.posted.size == 1) store.events += event(2)
        }
        QueueUploader(store, sender).run()
        assertEquals(listOf("e1", "e2"), sender.posted)
    }
}
