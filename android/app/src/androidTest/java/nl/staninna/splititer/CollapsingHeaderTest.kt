package nl.staninna.splititer

import android.Manifest
import android.os.Build
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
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

/**
 * The headers that hide while the content scrolls up come back when it scrolls down again: the
 * ledger's hero card on every tab, long list or short, and the home screen's app bar. Both sit
 * above a pull to refresh, which once took every downward drag at the top of the list for
 * itself, so the header stayed hidden until the screen was opened again.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class CollapsingHeaderTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val me = """{"id": "u1", "name": "Tester", "iban": null, "locale": "en", "admin": false, "has_password": true, "setup_required": false}"""

    private fun json(body: String) =
        MockResponse.Builder().code(200).addHeader("content-type", "application/json").body(body).build()

    // Forty expenses and forty lines of activity make long lists; the other tabs stay short.
    private fun ledgerJson(): String {
        val entries = (1..40).joinToString { i ->
            """{"id": "e$i", "kind": "expense", "title": "Groceries $i", "raw_title": "Groceries $i", "date": "2026-11-${(i % 28 + 1).toString().padStart(2, '0')}",
                "currency": "EUR", "amount": 1200, "payers": [{"member": "m1", "amount": 1200}],
                "split": {"mode": "equal", "parts": [{"member": "m1", "value": 1}, {"member": "m2", "value": 1}]},
                "effects": [{"member": "m1", "amount": 600}, {"member": "m2", "amount": -600}], "voided": false}"""
        }
        val activity = (1..40).joinToString { i ->
            """{"seq": $i, "at": "2026-11-28T10:00:00Z", "author": "Tester", "type": "entry.created", "text": "Tester added Groceries $i"}"""
        }
        return """{"id": "l1", "kind": "group", "name": "Ski trip", "raw_name": "Ski trip", "currency": "EUR", "archived": false, "seq": 50,
            "me": "m1",
            "members": [{"id": "m1", "name": "Tester", "user": "u1", "balance": 24000},
                        {"id": "m2", "name": "Buddy", "user": "u2", "balance": -24000}],
            "entries": [$entries],
            "settle": [{"from": "m2", "to": "m1", "amount": 24000, "requested": 0}],
            "requests": [], "rules": [], "due": [], "categories": [], "activity": [$activity], "delete_request": null}"""
    }

    // Thirty ledgers so the home list scrolls well past its app bar.
    private fun summary() = (1..30).joinToString(prefix = "[", postfix = "]") { i ->
        """{"id": "l$i", "kind": "group", "name": "Ledger $i", "currency": "EUR", "archived": false, "balance": 0, "seq": 50,
            "members": 2, "updated_at": "2026-11-29T10:00:00Z"}"""
    }

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.url.encodedPath
            return when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": $me}""")
                path == "/api/me" -> json(me)
                path == "/api/people" || path == "/api/people/totals" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null, "seed": null, "phone": null}""")
                path == "/api/ledgers" -> json(summary())
                path == "/api/ledgers/l1" -> json(ledgerJson())
                path.startsWith("/api/ledgers/l1/stats") -> json("""{"currency": "EUR", "total": 48000}""")
                else -> MockResponse.Builder().code(404).addHeader("content-type", "application/json")
                    .body("""{"error": "not_found", "message": "not here"}""").build()
            }
        }
    }

    @Before
    fun setUp() {
        server.dispatcher = FakeServer()
        server.start()
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp
        if (Build.VERSION.SDK_INT >= 33) {
            InstrumentationRegistry.getInstrumentation().uiAutomation
                .grantRuntimePermission(app.packageName, Manifest.permission.POST_NOTIFICATIONS)
        }
        runBlocking { app.container().signOut(revoked = false) }
    }

    @After
    fun tearDown() {
        server.close()
    }

    private fun pair() {
        val link = server.url("/invite/test-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput(link)
        compose.onNodeWithTag("pair_button").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
    }

    private fun tap(tag: String, wait: Long = 10_000) {
        compose.waitUntilExactlyOneExists(hasTestTag(tag), wait)
        compose.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    /** How much of the node shows, in pixels of height, after its parents clip it. */
    private fun shownHeight(tag: String) = compose.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.height

    /**
     * A finger dragged [dy] pixels, then held still before lifting, so nothing flings: the slow
     * drag the header has to answer to on its own.
     */
    private fun drag(list: String, dy: Float) {
        compose.onNodeWithTag(list).performTouchInput {
            val start = if (dy < 0) Offset(centerX, bottom - 40f) else Offset(centerX, top + 40f)
            down(start)
            repeat(20) { moveBy(Offset(0f, dy / 20)) }
            advanceEventTime(300)
            moveBy(Offset.Zero)
            up()
        }
        compose.waitForIdle()
    }

    private fun fling(list: String) {
        compose.onNodeWithTag(list).performTouchInput { swipeDown(durationMillis = 80) }
        compose.waitForIdle()
    }

    private fun listHeight(list: String) = compose.onNodeWithTag(list).fetchSemanticsNode().boundsInRoot.height

    /** Drags the content up until the header is gone. */
    private fun collapse(list: String, header: String, collapsed: (Float) -> Boolean) {
        repeat(3) { drag(list, -listHeight(list) * 0.6f) }
        assertTrue("$header should hide while $list scrolls up", collapsed(shownHeight(header)))
    }

    /** Slow drags down, enough to bring any of these lists back to its top and then some. */
    private fun dragBack(list: String) {
        repeat(8) { drag(list, listHeight(list) * 0.6f) }
    }

    private fun ledger(): Float {
        pair()
        tap("ledger_l1", wait = 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("ledger_hero"), 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("entries_list"), 15_000)
        return shownHeight("ledger_hero")
    }

    @Test
    fun theHeroComesBackOnEveryTab() {
        val full = ledger()
        assertTrue(full > 0f)
        for (tab in listOf("entries", "balances", "stats", "recurring", "members", "activity")) {
            tap("tab_$tab")
            val list = if (tab == "recurring") "rules_list" else "${tab}_list"
            compose.waitUntilExactlyOneExists(hasTestTag(list), 10_000)
            collapse(list, "ledger_hero") { it < 1f }
            dragBack(list)
            assertEquals("the hero should be whole again on $tab", full, shownHeight("ledger_hero"), 1f)
        }
    }

    @Test
    fun aFlingBringsTheHeroBack() {
        val full = ledger()
        collapse("entries_list", "ledger_hero") { it < 1f }
        repeat(6) { fling("entries_list") }
        assertEquals(full, shownHeight("ledger_hero"), 1f)
    }

    @Test
    fun switchingTabsWhileHiddenStillBringsTheHeroBack() {
        val full = ledger()
        collapse("entries_list", "ledger_hero") { it < 1f }
        // A short tab: its list can't scroll, so all of the drag is the header's.
        tap("tab_members")
        compose.waitUntilExactlyOneExists(hasTestTag("members_list"), 10_000)
        drag("members_list", listHeight("members_list") * 0.6f)
        assertEquals(full, shownHeight("ledger_hero"), 1f)
        // And back to the long one, still scrolled down: dragging it to its top brings the header.
        collapse("members_list", "ledger_hero") { it < 1f }
        tap("tab_entries")
        dragBack("entries_list")
        assertEquals(full, shownHeight("ledger_hero"), 1f)
    }

    @Test
    fun theHomeAppBarExpandsAgain() {
        pair()
        compose.waitUntilExactlyOneExists(hasTestTag("ledger_l1"), 15_000)
        val full = shownHeight("home_bar")
        collapse("home_list", "home_bar") { it < full - 1f }
        dragBack("home_list")
        assertEquals(full, shownHeight("home_bar"), 1f)
    }
}
