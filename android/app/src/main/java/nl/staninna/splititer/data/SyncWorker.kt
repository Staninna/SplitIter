package nl.staninna.splititer.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import nl.staninna.splititer.SplitIterApp
import java.util.concurrent.TimeUnit

/**
 * Uploads the offline queue when there is a network, in order, then refreshes the ledgers it
 * touched. Offline and 5xx retry with exponential backoff (30 s doubling, WorkManager caps it at
 * five hours).
 */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as? SplitIterApp)?.container() ?: return Result.success()
        val api = container.api() ?: return Result.success()
        val queue = container.db.queue()
        val store = object : QueueStore {
            override suspend fun pending() = queue.pending()
            override suspend fun markFailed(seq: Long, message: String) = queue.markFailed(seq, message)
            override suspend fun remove(seq: Long) = queue.remove(seq)
        }
        val sender = object : EventSender {
            override suspend fun photo(uuid: String): ByteArray? =
                container.photos.outboxFile(uuid).takeIf { it.exists() }?.readBytes()
            override suspend fun putPhoto(uuid: String, ledgerId: String, jpeg: ByteArray) = api.putPhoto(uuid, ledgerId, jpeg)
            override suspend fun post(ledgerId: String, event: EventEnvelope) {
                api.postEvent(ledgerId, event)
            }
            override suspend fun uploaded(event: QueuedEvent) {
                event.photo?.let { container.photos.uploaded(it) }
            }
        }
        val outcome = QueueUploader(store, sender).run()
        for (ledger in outcome.ledgers) container.refreshLedger(ledger)
        if (outcome.ledgers.isNotEmpty()) container.refreshHome()
        return when (outcome) {
            is UploadOutcome.Done -> Result.success()
            is UploadOutcome.Retry -> Result.retry()
            is UploadOutcome.SignedOut -> {
                container.signOut(revoked = true)
                Result.success()
            }
        }
    }

    companion object {
        private const val NAME = "sync"

        /**
         * Runs the upload as soon as there is a network. It replaces a run waiting out its backoff,
         * so a new event goes up at once; an event cut off mid-upload is sent again, and the server
         * ignores the repeat by its UUID.
         */
        fun start(context: Context) {
            val request = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.REPLACE, request)
        }
    }
}
