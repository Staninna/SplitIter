package nl.staninna.splititer

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import nl.staninna.splititer.data.ApiJson
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The setup gate: an account without a password sees only the setup screen until it has chosen a
 * sign-in name and a password, against a fake server that answers 403 `setup_required` like the
 * real one does.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class SetupGateTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val calls = CopyOnWriteArrayList<String>()

    @Volatile private var hasPassword = false
    @Volatile private var alias: String? = null

    /** False imitates a pairing answered before the server knew about setup. */
    @Volatile private var pairSaysSetup = true

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun me(setupField: Boolean = true) =
        """{"id": "u1", "name": "Anna", "email": null, "alias": ${alias?.let { "\"$it\"" } ?: "null"}, "has_password": $hasPassword,
            "iban": null, "locale": "en", "admin": false${if (setupField) """, "setup_required": ${!hasPassword}""" else ""}}"""

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.url.encodedPath
            val body = request.body?.utf8().orEmpty()
            calls += "${request.method} $path $body".trim()
            return when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": ${me(setupField = pairSaysSetup)}}""")
                path == "/api/me" && request.method == "GET" -> json(me())
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null}""")
                path == "/api/logout" -> json("""{"ok": true}""")
                path == "/api/me/setup" -> {
                    val b = ApiJson.parseToJsonElement(body).jsonObject
                    val wanted = b["alias"]?.jsonPrimitive?.contentOrNull
                    if (wanted == "taken") {
                        json("""{"error": "alias_taken", "message": "another account has that alias"}""", 409)
                    } else {
                        alias = wanted
                        hasPassword = true
                        json(me())
                    }
                }
                !hasPassword -> json("""{"error": "setup_required", "message": "Finish setting up your account first"}""", 403)
                path == "/api/people" || path == "/api/people/totals" || path == "/api/ledgers" || path == "/api/users" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                else -> json("""{"error": "not_found", "message": "no"}""", 404)
            }
        }
    }

    private val container get() = (InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp).container()

    @Before
    fun setUp() {
        server.dispatcher = FakeServer()
        server.start()
        runBlocking { container.signOut(revoked = false) }
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun pair() {
        val link = server.url("/invite/anna-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput(link)
        compose.onNodeWithTag("pair_button").performClick()
    }

    private fun tap(tag: String) {
        compose.waitUntilExactlyOneExists(hasTestTag(tag), 10_000)
        runCatching { compose.onNodeWithTag(tag).performScrollTo() }
        compose.onNodeWithTag(tag).performClick()
    }

    @Test
    fun aNewAccountChoosesASignInNameAndPasswordBeforeAnythingElse() {
        pair()
        compose.waitUntilExactlyOneExists(hasTestTag("setup_screen"), 15_000)
        assertTrue(compose.onAllNodes(hasTestTag("new_ledger")).fetchSemanticsNodes().isEmpty())

        // A taken username shows under its field, and the gate stays shut.
        compose.onNodeWithTag("setup_alias").performTextInput("taken")
        compose.onNodeWithTag("setup_password").performTextInput("annas-password")
        tap("setup_button")
        compose.waitUntilAtLeastOneExists(hasText("Another account already has that username."), 10_000)
        assertTrue(compose.onAllNodes(hasTestTag("new_ledger")).fetchSemanticsNodes().isEmpty())

        compose.onNodeWithTag("setup_alias").performTextReplacement("anna")
        tap("setup_button")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        val setup = calls.last { it.startsWith("POST /api/me/setup ") }
        assertTrue(setup, setup.endsWith("""{"email":null,"alias":"anna","password":"annas-password"}"""))
    }

    @Test
    fun anAccountFromBeforeSetupIsAskedOnStartAndCanSignOut() {
        // Paired as if by an older server: nothing says setup yet, but the server now does.
        pairSaysSetup = false
        pair()
        compose.waitUntilExactlyOneExists(hasTestTag("setup_screen"), 15_000)
        assertTrue(calls.any { it == "GET /api/me" })

        tap("setup_sign_out")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        assertTrue(calls.any { it.startsWith("POST /api/logout") })
    }
}
