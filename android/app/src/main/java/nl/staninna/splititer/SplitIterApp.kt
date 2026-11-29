package nl.staninna.splititer

import android.app.Application
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import nl.staninna.splititer.data.ChangesWorker
import nl.staninna.splititer.data.SyncWorker

class SplitIterApp : Application() {
    /** Replaced by instrumented tests before the activity starts. */
    var container: AppContainer? = null

    fun container(): AppContainer = container ?: AppContainer(this).also { container = it }

    override fun onCreate() {
        super.onCreate()
        ChangesWorker.createChannel(this)
        val c = container()
        c.scope.launch {
            if (c.session() == null) return@launch
            // After a restore WorkManager's own queue is gone (it lives outside the backup): plan
            // the poll again, and upload whatever was still queued.
            ChangesWorker.schedule(this@SplitIterApp)
            if (c.queue.first().any { !it.failed }) SyncWorker.start(this@SplitIterApp)
            c.photos.trimCache()
        }
    }
}
