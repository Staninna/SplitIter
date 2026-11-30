package nl.staninna.splititer

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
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
 * The first-run tour, against a fake server that keeps `tour_seen` the way the real one does: it
 * shows once for a new account, Skip and Get started both end it and tell the server, an account
 * that saw it elsewhere never gets it, and the profile replays it without telling the server.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class TourTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val patches = CopyOnWriteArrayList<String>()

    @Volatile private var tourSeen = false

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun me() =
        """{"id": "u1", "name": "Anna", "email": "anna@example.org", "alias": null, "has_password": true, "setup_required": false,
            "tour_seen": $tourSeen, "iban": null, "locale": "en", "admin": false}"""

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.url.encodedPath
            return when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": ${me()}}""")
                path == "/api/me" && request.method == "PATCH" -> {
                    val body = request.body?.utf8().orEmpty()
                    patches += body
                    if (body.contains("\"tour_seen\":true")) tourSeen = true
                    json(me())
                }
                path == "/api/me" -> json(me())
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null}""")
                path == "/api/me/devices" -> json("[]")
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
        compose.waitForIdle()
    }

    private fun none(tag: String) = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isEmpty()

    @Test
    fun aNewAccountGoesThroughTheTourOnceThenSeesWhatAGroupIsFor() {
        pair()
        compose.waitUntilExactlyOneExists(hasTestTag("tour"), 15_000)
        compose.waitUntilExactlyOneExists(hasText("Start a group"), 5_000)
        tap("tour_next")
        compose.waitUntilExactlyOneExists(hasText("Add what you paid"), 5_000)
        tap("tour_next")
        compose.waitUntilExactlyOneExists(hasText("See who owes whom"), 5_000)
        tap("tour_next")
        compose.waitUntilExactlyOneExists(hasText("Pay back"), 5_000)
        // The last screen ends with Get started; Skip has nothing left to skip.
        assertTrue(none("tour_skip"))
        tap("tour_done")

        // Home with no groups says what a group is for, with the one button to start one.
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        compose.waitUntilExactlyOneExists(hasText("No groups yet"), 5_000)
        compose.waitUntil(10_000) { tourSeen }
        assertEquals(listOf("""{"tour_seen":true}"""), patches.toList())

        // Starting the app again doesn't bring the tour back.
        compose.activityRule.scenario.recreate()
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        assertTrue(none("tour"))
        tap("new_ledger")
        compose.waitUntilExactlyOneExists(hasTestTag("ledger_kind_direct"), 10_000)
    }

    @Test
    fun skipEndsItAndTheProfileReplaysItWithoutAskingTheServer() {
        pair()
        tap("tour_skip")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        compose.waitUntil(10_000) { tourSeen }

        tap("profile")
        tap("profile_tour")
        compose.waitUntilExactlyOneExists(hasTestTag("tour"), 10_000)
        tap("tour_skip")
        compose.waitUntilExactlyOneExists(hasTestTag("profile_tour"), 10_000)
        assertTrue(none("tour"))
        assertEquals(1, patches.size)
    }

    @Test
    fun anAccountThatSawTheTourElsewhereNeverGetsIt() {
        tourSeen = true
        pair()
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        assertTrue(none("tour"))
        assertTrue(patches.isEmpty())
    }
}
