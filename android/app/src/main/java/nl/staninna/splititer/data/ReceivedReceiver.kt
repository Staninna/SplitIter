package nl.staninna.splititer.data

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import kotlinx.coroutines.launch
import nl.staninna.splititer.SplitIterApp

/**
 * "Received" on a notification about a repayment: queues `settlement.confirmed` for it, as the
 * button on its card does, and takes the notification away. The queue uploads it, also offline.
 */
class ReceivedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val ledger = intent.getStringExtra(EXTRA_LEDGER) ?: return
        val entry = intent.getStringExtra(EXTRA_ENTRY) ?: return
        val container = (context.applicationContext as? SplitIterApp)?.container() ?: return
        NotificationManagerCompat.from(context).cancel(intent.getIntExtra(EXTRA_NOTIFICATION, 0))
        val done = goAsync()
        container.scope.launch {
            try {
                container.enqueue(ledger, Events.SETTLEMENT_CONFIRMED, Events.id(entry))
            } finally {
                done.finish()
            }
        }
    }

    companion object {
        const val EXTRA_LEDGER = "ledger"
        const val EXTRA_ENTRY = "entry"
        const val EXTRA_NOTIFICATION = "notification"
    }
}
