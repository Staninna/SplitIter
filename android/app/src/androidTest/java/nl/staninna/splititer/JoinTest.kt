package nl.staninna.splititer

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * An opened pairing link on a phone that isn't paired: the join page says who sent it, uses
 * nothing until its button, and a new account goes on to setup. Against a fake server that knows
 * three links: Anna's invite from Stan, a device link for Bea, and one that was used.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class JoinTest {
    @get:Rule
    val compose = createEmptyComposeRule()

    private val server = MockWebServer()
    private val calls = CopyOnWriteArrayList<String>()
    private var scenario: ActivityScenario<MainActivity>? = null

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private val anna = """{"id": "u2", "name": "Anna", "email": null, "alias": null, "has_password": false, "setup_required": true,
        "iban": null, "locale": "en", "admin": false}"""
    private val bea = """{"id": "u3", "name": "Bea", "email": "bea@example.org", "alias": null, "has_password": true, "setup_required": false,
        "iban": null, "locale": "en", "admin": false}"""

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.url.encodedPath
            val body = request.body?.utf8().orEmpty()
            calls += "${request.method} $path $body".trim()
            val token = request.headers["Authorization"]?.removePrefix("Bearer ")
            return when {
                path == "/api/invite/anna-token" -> json("""{"name": "Anna", "invited_by": "Stan", "joined": false}""")
                path == "/api/invite/bea-token" -> json("""{"name": "Bea", "invited_by": null, "joined": true}""")
                path.startsWith("/api/invite/") -> json("""{"error": "invalid_invite", "message": "this pairing link was used or has expired"}""", 404)
                path == "/api/pair" && body.contains("anna-token") -> json("""{"token": "device-anna", "user": $anna}""")
                path == "/api/pair" && body.contains("bea-token") -> json("""{"token": "device-bea", "user": $bea}""")
                path == "/api/pair" -> json("""{"error": "invalid_invite", "message": "this pairing link was used or has expired"}""", 400)
                path == "/api/me" -> json(if (token == "device-bea") bea else anna)
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null}""")
                token != "device-bea" -> json("""{"error": "setup_required", "message": "Finish setting up your account first"}""", 403)
                path == "/api/people" || path == "/api/people/totals" || path == "/api/ledgers" || path == "/api/users" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                else -> json("""{"error": "not_found", "message": "no"}""", 404)
            }
        }
    }

    @Before
    fun setUp() {
        server.dispatcher = FakeServer()
        server.start()
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp
        runBlocking { app.container().signOut(revoked = false) }
    }

    @After
    fun tearDown() {
        scenario?.close()
        server.close()
    }

    /** Opens the app the way an App Link does: a VIEW intent with the link. */
    private fun open(path: String) {
        val link = server.url(path).toString().replace("localhost", "127.0.0.1")
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).setClass(context, MainActivity::class.java)
        scenario = ActivityScenario.launch(intent)
    }

    private fun tap(tag: String) {
        compose.waitUntilExactlyOneExists(hasTestTag(tag), 10_000)
        compose.onNodeWithTag(tag).performClick()
    }

    @Test
    fun anInviteSaysWhoSentItAndItsButtonPairsIntoSetup() {
        open("/invite/anna-token")
        compose.waitUntilExactlyOneExists(hasTestTag("join_screen"), 10_000)
        compose.waitUntilExactlyOneExists(hasText("Stan invited you"), 10_000)
        compose.waitUntilAtLeastOneExists(hasText("Hi Anna!", substring = true), 5_000)
        // Reading what the link is uses nothing.
        assertTrue(calls.toString(), calls.none { it.startsWith("POST /api/pair") })

        tap("join_button")
        compose.waitUntilExactlyOneExists(hasTestTag("setup_screen"), 15_000)
        val pair = calls.single { it.startsWith("POST /api/pair") }
        assertTrue(pair, pair.contains("\"token\":\"anna-token\""))
        assertEquals(1, calls.count { it == "GET /api/invite/anna-token" })
    }

    @Test
    fun aDeviceLinkSignsInWithoutAskingToSwitch() {
        open("/invite/bea-token")
        compose.waitUntilExactlyOneExists(hasText("Sign in as Bea"), 10_000)
        compose.waitUntilExactlyOneExists(hasText("Sign in"), 5_000)
        tap("join_button")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        // The link is used up by the pairing; the "switch account?" question is for paired phones.
        compose.waitForIdle()
        assertTrue(compose.onAllNodes(hasText("Already signed in")).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun aUsedLinkSaysSoAndLeadsBackToTheWelcomeScreen() {
        open("/invite/used-token")
        compose.waitUntilExactlyOneExists(hasTestTag("join_invalid"), 10_000)
        tap("join_back")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        assertTrue(calls.none { it.startsWith("POST /api/pair") })
    }

    @Test
    fun noConnectionOffersARetry() {
        val link = server.url("/invite/anna-token").toString().replace("localhost", "127.0.0.1")
        server.close()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        scenario = ActivityScenario.launch(Intent(Intent.ACTION_VIEW, Uri.parse(link)).setClass(context, MainActivity::class.java))
        compose.waitUntilExactlyOneExists(hasTestTag("join_failed"), 20_000)
        compose.waitUntilExactlyOneExists(hasTestTag("join_retry"), 5_000)
        tap("join_back")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
    }
}
