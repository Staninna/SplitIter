package nl.staninna.splititer.data

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.flow.first
import nl.staninna.splititer.MainActivity
import nl.staninna.splititer.R
import nl.staninna.splititer.SplitIterApp
import nl.staninna.splititer.domain.Money
import java.util.concurrent.TimeUnit

/**
 * Asks the server what other people changed in my ledgers since the last look and posts one
 * notification per ledger. Runs about hourly and on app start. The first run after pairing only
 * remembers where the log stands, so a new phone isn't flooded with old news.
 */
class ChangesWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as? SplitIterApp)?.container() ?: return Result.success()
        if (container.session() == null) return Result.success()
        val since = container.settings.notifiedSeq.first()
        val changes = container.changes(since ?: 0).getOrElse { return Result.retry() }
        if (since != null && changes.items.isNotEmpty()) {
            notify(applicationContext, changes.items)
            changes.items.map { it.ledger }.toSet().forEach { container.refreshLedger(it) }
            container.refreshHome()
        }
        container.settings.setNotifiedSeq(changes.seq)
        return Result.success()
    }

    companion object {
        private const val PERIODIC = "changes"
        private const val NOW = "changes-now"
        const val CHANNEL = "changes"

        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        /** The hourly poll, plus one run now. */
        fun schedule(context: Context) {
            val work = WorkManager.getInstance(context)
            work.enqueueUniquePeriodicWork(
                PERIODIC,
                ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<ChangesWorker>(1, TimeUnit.HOURS).setConstraints(online).build(),
            )
            work.enqueueUniqueWork(
                NOW,
                ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<ChangesWorker>().setConstraints(online).build(),
            )
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(PERIODIC)
            WorkManager.getInstance(context).cancelUniqueWork(NOW)
        }

        fun createChannel(context: Context) {
            val channel = NotificationChannel(CHANNEL, context.getString(R.string.notification_channel), NotificationManager.IMPORTANCE_DEFAULT)
            channel.description = context.getString(R.string.notification_channel_description)
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }

        /** One line per change: "Anna added Dinner (€ 45,00)". */
        fun line(context: Context, change: Change): String {
            val who = change.author ?: context.getString(R.string.someone)
            val what = change.title?.takeIf { it.isNotBlank() } ?: ""
            val amount = if (change.amount != null && change.currency != null) Money.format(change.amount, change.currency) else null
            val text = when (change.type) {
                Events.ENTRY_CREATED -> context.getString(R.string.change_entry_created, who, what)
                Events.ENTRY_REVISED -> context.getString(R.string.change_entry_revised, who, what)
                Events.ENTRY_VOIDED -> context.getString(R.string.change_entry_voided, who, what)
                Events.ENTRY_RESTORED -> context.getString(R.string.change_entry_restored, who, what)
                Events.MEMBER_ADDED -> context.getString(R.string.change_member_added, who)
                Events.LEDGER_CREATED -> context.getString(R.string.change_ledger_created, who)
                Events.LEDGER_UPDATED -> context.getString(R.string.change_ledger_renamed, who)
                Events.LEDGER_ARCHIVED -> context.getString(R.string.change_ledger_archived, who)
                Events.LEDGER_UNARCHIVED -> context.getString(R.string.change_ledger_unarchived, who)
                Events.LEDGER_DELETE_REQUESTED -> context.getString(R.string.change_delete_requested, who)
                Events.LEDGER_DELETE_DECLINED -> context.getString(R.string.change_delete_declined, who)
                Events.LEDGER_DELETE_CANCELLED -> context.getString(R.string.change_delete_cancelled, who)
                else -> context.getString(R.string.change_other, who)
            }
            return if (amount != null) "$text ($amount)" else text
        }

        fun notify(context: Context, items: List<Change>) {
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) return
            val manager = NotificationManagerCompat.from(context)
            // Paying back gets a notification of its own, in the server's words, on the balances tab.
            val (paying, others) = items.partition { it.confirm != null || it.type.startsWith("payment.") || it.type.startsWith("settlement.") }
            paying.forEach { payNotification(context, manager, it) }
            others.groupBy { it.ledger }.forEach { (ledger, changes) ->
                val lines = changes.map { line(context, it) }
                val open = Intent(context, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_LEDGER, ledger)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                val pending = PendingIntent.getActivity(
                    context, ledger.hashCode(), open,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                val style = NotificationCompat.InboxStyle()
                lines.takeLast(6).forEach { style.addLine(it) }
                if (lines.size > 1) style.setSummaryText(context.resources.getQuantityString(R.plurals.changes_count, lines.size, lines.size))
                val notification = NotificationCompat.Builder(context, CHANNEL)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(changes.last().ledgerName.ifBlank { context.getString(R.string.app_name) })
                    .setContentText(lines.last())
                    .setStyle(style)
                    .setNumber(lines.size)
                    .setContentIntent(pending)
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(true)
                    .build()
                manager.notify(ledger.hashCode(), notification)
            }
        }

        /**
         * A request to pay back, its reminder, Not received, or a repayment that waits for me: the
         * last comes with Received (queued at once) and Not received (opens its dialog).
         */
        @SuppressLint("MissingPermission")
        private fun payNotification(context: Context, manager: NotificationManagerCompat, change: Change) {
            val id = ("pay:" + (change.confirm ?: change.seq.toString())).hashCode()
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            fun open(notReceived: String?) = Intent(context, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_LEDGER, change.ledger)
                .putExtra(MainActivity.EXTRA_BALANCES, true)
                .apply { if (notReceived != null) putExtra(MainActivity.EXTRA_NOT_RECEIVED, notReceived) }
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val text = change.text?.takeIf { it.isNotBlank() } ?: line(context, change)
            val builder = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(change.ledgerName.ifBlank { context.getString(R.string.app_name) })
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setContentIntent(PendingIntent.getActivity(context, id, open(null), flags))
                .setAutoCancel(true)
            change.confirm?.let { entry ->
                val received = Intent(context, ReceivedReceiver::class.java)
                    .putExtra(ReceivedReceiver.EXTRA_LEDGER, change.ledger)
                    .putExtra(ReceivedReceiver.EXTRA_ENTRY, entry)
                    .putExtra(ReceivedReceiver.EXTRA_NOTIFICATION, id)
                builder.addAction(0, context.getString(R.string.pay_received), PendingIntent.getBroadcast(context, id, received, flags))
                builder.addAction(0, context.getString(R.string.pay_notreceived), PendingIntent.getActivity(context, id + 1, open(entry), flags))
            }
            manager.notify(id, builder.build())
        }
    }
}
