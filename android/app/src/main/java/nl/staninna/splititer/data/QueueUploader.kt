package nl.staninna.splititer.data

import kotlinx.serialization.json.JsonObject

/** Where the queue lives (Room in the app, a list in tests). */
interface QueueStore {
    suspend fun pending(): List<QueuedEvent>
    suspend fun markFailed(seq: Long, message: String)
    suspend fun remove(seq: Long)
}

/** How events reach the server. Throws [HttpError] for an answer that isn't 2xx, IOException offline. */
interface EventSender {
    /** The outbox photo's bytes, or null when the file is gone. */
    suspend fun photo(uuid: String): ByteArray?
    suspend fun putPhoto(uuid: String, ledgerId: String, jpeg: ByteArray)
    suspend fun post(ledgerId: String, event: EventEnvelope)
    /** Called once an event is on the server, to move its photo into the cache. */
    suspend fun uploaded(event: QueuedEvent) {}
}

sealed interface UploadOutcome {
    val ledgers: Set<String>

    /** Every pending event was sent or marked failed. */
    data class Done(override val ledgers: Set<String>) : UploadOutcome

    /** Offline or a server error: try again later, from the first event still pending. */
    data class Retry(override val ledgers: Set<String>, val reason: String) : UploadOutcome

    /** The device token no longer works; nothing more will upload. */
    data class SignedOut(override val ledgers: Set<String>) : UploadOutcome
}

/**
 * Uploads the offline queue strictly in the order it was made. Each event carries its own UUID, so
 * sending one twice is harmless: the server returns the first result.
 *
 * - 2xx: the event leaves the queue.
 * - 401: the device was revoked. Stop and keep everything.
 * - other 4xx: the server refused it for good. The event is marked failed with the server's
 *   message, and the rest of the queue goes on.
 * - network error or 5xx: stop here and retry later, so later events never overtake earlier ones.
 */
class QueueUploader(private val store: QueueStore, private val sender: EventSender) {
    suspend fun run(): UploadOutcome {
        val touched = mutableSetOf<String>()
        // New events can arrive while uploading; keep going until the queue is drained.
        while (true) {
            val batch = store.pending()
            if (batch.isEmpty()) return UploadOutcome.Done(touched)
            for (event in batch) {
                try {
                    event.photo?.let { uuid ->
                        val bytes = sender.photo(uuid)
                        if (bytes != null) sender.putPhoto(uuid, event.ledgerId, bytes)
                    }
                    val data = ApiJson.decodeFromString(JsonObject.serializer(), event.data)
                    sender.post(event.ledgerId, EventEnvelope(event.eventId, event.type, data))
                    store.remove(event.seq)
                    sender.uploaded(event)
                    touched += event.ledgerId
                } catch (e: HttpError) {
                    when {
                        e.status == 401 -> return UploadOutcome.SignedOut(touched)
                        e.permanent -> {
                            store.markFailed(event.seq, e.message ?: e.code)
                            touched += event.ledgerId
                        }
                        else -> return UploadOutcome.Retry(touched, e.message ?: "HTTP ${e.status}")
                    }
                } catch (e: java.io.IOException) {
                    return UploadOutcome.Retry(touched, e.message ?: e.javaClass.simpleName)
                }
            }
        }
    }
}
