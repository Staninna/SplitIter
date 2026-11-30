package nl.staninna.splititer

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import nl.staninna.splititer.data.AppLocale
import nl.staninna.splititer.ui.SplitIterNavHost
import nl.staninna.splititer.ui.theme.SplitIterTheme
import nl.staninna.splititer.ui.theme.wallpaperColours
import nl.staninna.splititer.ui.welcome.SetupScreen
import nl.staninna.splititer.ui.welcome.WelcomeScreen

class MainActivity : ComponentActivity() {
    /** A pairing link this activity was opened with, until it is used or dismissed. */
    private val inviteLink = MutableStateFlow<String?>(null)

    /** A ledger to open, from a tapped notification. */
    private val openLedger = MutableStateFlow<String?>(null)

    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(AppLocale.wrap(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) read(intent)
        val container = (application as SplitIterApp).container()
        setContent {
            val colour by container.colour.collectAsStateWithLifecycle(null)
            SplitIterTheme(colour) {
                // Test tags double as resource IDs, so UI Automator and adb scripts find them.
                Surface(Modifier.semantics { testTagsAsResourceId = true }) {
                    val pairing by container.pairing.collectAsStateWithLifecycle()
                    val invite by inviteLink.collectAsStateWithLifecycle()
                    when (val p = pairing) {
                        Pairing.Loading -> Unit
                        Pairing.None -> WelcomeScreen(container, invite, onInviteUsed = { inviteLink.value = null })
                        is Pairing.Paired -> {
                            // An account without a password sets up first. Asking on every start
                            // catches accounts from before 0.5; a 403 from any call does too.
                            val me by container.me.collectAsStateWithLifecycle(null)
                            LaunchedEffect(p.session.token) { container.refreshMe() }
                            val m = me
                            if (m != null && m.setupRequired) {
                                SetupScreen(container, m)
                            } else {
                                SplitIterNavHost(
                                    container = container,
                                    session = p.session,
                                    openLedger = openLedger,
                                    invite = invite,
                                    onInviteHandled = { inviteLink.value = null },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    // The account's colour can change on any device or the website; and while this phone is the
    // source of system colours, a new wallpaper means new colours to send. A wallpaper change
    // recreates the activity, so resuming covers it; a handled configuration change checks too.
    override fun onResume() {
        super.onResume()
        followColour()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        followColour()
    }

    private fun followColour() {
        val container = (application as SplitIterApp).container()
        val context = applicationContext
        container.scope.launch { container.keepSystemColours { wallpaperColours(context) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        read(intent)
    }

    private fun read(intent: Intent?) {
        intent ?: return
        if (intent.action == Intent.ACTION_VIEW) intent.dataString?.let { inviteLink.value = it }
        intent.getStringExtra(EXTRA_LEDGER)?.let { openLedger.value = it }
    }

    companion object {
        const val EXTRA_LEDGER = "ledger"
    }
}
