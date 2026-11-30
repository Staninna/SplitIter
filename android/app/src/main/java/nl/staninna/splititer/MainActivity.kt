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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import nl.staninna.splititer.data.AppLocale
import nl.staninna.splititer.domain.parseInvite
import nl.staninna.splititer.ui.OpenLedger
import nl.staninna.splititer.ui.SplitIterNavHost
import nl.staninna.splititer.ui.theme.SplitIterTheme
import nl.staninna.splititer.ui.theme.wallpaperColours
import nl.staninna.splititer.ui.welcome.JoinScreen
import nl.staninna.splititer.ui.welcome.SetupScreen
import nl.staninna.splititer.ui.welcome.TourScreen
import nl.staninna.splititer.ui.welcome.WelcomeScreen

class MainActivity : ComponentActivity() {
    /** A pairing link this activity was opened with, until it is used or dismissed. */
    private val inviteLink = MutableStateFlow<String?>(null)

    /** A ledger to open, from a tapped notification. */
    private val openLedger = MutableStateFlow<OpenLedger?>(null)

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
                        Pairing.None -> {
                            // An opened invite or device link shows who it is from first; reset
                            // links and anything else go to the welcome screen as they are.
                            var joining by rememberSaveable { mutableStateOf<String?>(null) }
                            val opened = invite?.takeIf { parseInvite(it)?.reset == false }
                            LaunchedEffect(opened) {
                                if (opened != null) {
                                    joining = opened
                                    inviteLink.value = null
                                }
                            }
                            val join = (opened ?: joining)?.let(::parseInvite)
                            if (join != null) {
                                JoinScreen(container, join, onBack = { joining = null })
                            } else {
                                WelcomeScreen(container, invite, onInviteUsed = { inviteLink.value = null })
                            }
                        }
                        is Pairing.Paired -> {
                            // An account without a password sets up first. Asking on every start
                            // catches accounts from before 0.5; a 403 from any call does too.
                            // Null until the saved account is read: home must not start (and ask
                            // for notifications) in the moment before setup or the tour takes over.
                            val saved by remember(container) { container.me.map { listOfNotNull(it) } }.collectAsStateWithLifecycle(null)
                            LaunchedEffect(p.session.token) { container.refreshMe() }
                            val m = saved?.firstOrNull()
                            // Ended here this session: an answer the server sent before it heard
                            // about that doesn't bring the tour back.
                            var toured by rememberSaveable { mutableStateOf(false) }
                            if (saved == null) {
                                Unit
                            } else if (m != null && m.setupRequired) {
                                SetupScreen(container, m)
                            } else if (m != null && !m.tourSeen && !toured) {
                                TourScreen(onDone = {
                                    toured = true
                                    container.scope.launch { container.finishTour() }
                                })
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
        if (intent.action == Intent.ACTION_VIEW) {
            intent.dataString?.let { link ->
                // A link this phone already used comes back when Android restarts the app with
                // the intent it was first opened from; it would only offer a dead link.
                val container = (application as SplitIterApp).container()
                lifecycleScope.launch {
                    if (parseInvite(link)?.token?.let { it == container.settings.usedLinkToken() } != true) inviteLink.value = link
                }
            }
        }
        intent.getStringExtra(EXTRA_LEDGER)?.let {
            openLedger.value = OpenLedger(it, balances = intent.getBooleanExtra(EXTRA_BALANCES, false), notReceived = intent.getStringExtra(EXTRA_NOT_RECEIVED))
        }
    }

    companion object {
        const val EXTRA_LEDGER = "ledger"
        /** Open the ledger on its balances tab. */
        const val EXTRA_BALANCES = "balances"
        /** Open the Not received dialog of this repayment. */
        const val EXTRA_NOT_RECEIVED = "not_received"
    }
}
