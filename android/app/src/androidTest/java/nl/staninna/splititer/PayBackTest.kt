package nl.staninna.splititer

import android.Manifest
import android.content.Intent
import android.os.Build
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import nl.staninna.splititer.data.ApiJson
import nl.staninna.splititer.data.ReceivedReceiver
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Paying back against a small fake of the server: asking with a link, changing and cancelling it,
 * the payer's card and "I paid", Received and Not received on a repayment that waits, and the two
 * notification buttons (Received queued at once, Not received opening its dialog).
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class PayBackTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val events = CopyOnWriteArrayList<JsonObject>()
    private val me = """{"id": "u1", "name": "Tester", "iban": null, "locale": "en", "admin": false, "has_password": true, "setup_required": false}"""

    // Buddy owes Tester 15.00; Tester owes Cleo 5.00.
    @Volatile private var requests = listOf<String>()
    @Volatile private var waiting = false
    @Volatile private var seq = 10

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun ledgerJson(): String {
        val entries = if (waiting) {
            """[{"id": "p1", "kind": "payment", "title": "Buddy to Tester", "raw_title": "", "date": "2026-11-28", "currency": "EUR", "amount": 1500,
                "payers": [{"member": "m2", "amount": 1500}], "split": {"mode": "exact", "parts": [{"member": "m1", "value": 1500}]},
                "effects": [{"member": "m2", "amount": 1500}, {"member": "m1", "amount": -1500}], "voided": false, "waiting": true}]"""
        } else {
            "[]"
        }
        return """{"id": "l1", "kind": "group", "name": "Ski trip", "raw_name": "Ski trip", "currency": "EUR", "archived": false, "seq": $seq,
            "me": "m1",
            "members": [{"id": "m1", "name": "Tester", "user": "u1", "balance": 1000},
                        {"id": "m2", "name": "Buddy", "user": "u2", "balance": -1500},
                        {"id": "m3", "name": "Cleo", "user": "u3", "balance": 500, "iban": "NL91ABNA0417164300"}],
            "entries": $entries,
            "settle": [{"from": "m2", "to": "m1", "amount": 1500, "requested": 0}, {"from": "m1", "to": "m3", "amount": 500, "requested": 0}],
            "requests": [${requests.joinToString()}], "rules": [], "due": [], "categories": [], "activity": [], "delete_request": null}"""
    }

    private fun summary() =
        """[{"id": "l1", "kind": "group", "name": "Ski trip", "currency": "EUR", "archived": false, "balance": 1000, "seq": $seq,
            "members": 3, "updated_at": "2026-11-29T10:00:00Z"}]"""

    private fun request(id: String, from: String, to: String, amount: Long, link: String?, site: String?, note: String? = null) =
        """{"id": "$id", "from": "$from", "to": "$to", "amount": $amount, "at": "2026-11-27T09:00:00Z", "status": "open",
            "link": ${link?.let { "\"$it\"" }}, "link_at": "2026-11-27T09:00:00Z", "link_site": $site, "payment": null,
            "not_received": ${note?.let { """{"at": "2026-11-28T09:00:00Z", "message": "$it"}""" }}}"""

    /** Applies an event the way the server would, for what this test needs. */
    private fun apply(ev: JsonObject) {
        val d = ev["data"]!!.jsonObject
        seq++
        when (ev["type"]!!.jsonPrimitive.content) {
            "payment.requested" -> requests = listOf(
                request(d["id"]!!.jsonPrimitive.content, "m2", "m1", d["amount"]!!.jsonPrimitive.long, d["link"]!!.jsonPrimitive.content, """{"key": "tikkie", "name": "Tikkie"}"""),
            )
            "payment.link_set" -> requests = listOf(request(d["id"]!!.jsonPrimitive.content, "m2", "m1", 1200, d["link"]!!.jsonPrimitive.content, """{"key": "bunq", "name": "bunq.me"}"""))
            "payment.cancelled", "entry.created" -> requests = emptyList()
            "settlement.confirmed", "settlement.disputed" -> waiting = false
        }
    }

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse = synchronized(events) {
            val path = request.url.encodedPath
            when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": $me}""")
                path == "/api/me" -> json(me)
                path == "/api/people" || path == "/api/people/totals" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null, "seed": null, "phone": null}""")
                path == "/api/ledgers" -> json(summary())
                path == "/api/ledgers/l1/events" && request.method == "POST" -> {
                    val ev = ApiJson.parseToJsonElement(request.body?.utf8().orEmpty()).jsonObject
                    events += ev
                    apply(ev)
                    json("""{"seq": $seq, "duplicate": false}""", 201)
                }
                path == "/api/ledgers/l1" -> json(ledgerJson())
                path.startsWith("/api/ledgers/l1/stats") -> json("""{"currency": "EUR", "total": 0}""")
                else -> json("""{"error": "not_found", "message": "not here"}""", 404)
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

    /**
     * Clicks through the node's own click action: a tap at its place can land on the ledger's
     * collapsing header, which comes back over a row the list just scrolled to the top.
     */
    private fun tap(tag: String, wait: Long = 10_000) {
        compose.waitUntilExactlyOneExists(hasTestTag(tag), wait)
        runCatching { compose.onNodeWithTag(tag).performScrollTo() }
        compose.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
    }

    private fun balances() {
        tap("ledger_l1", wait = 15_000)
        tap("tab_balances", wait = 15_000)
    }

    private fun posted(type: String) = events.filter { it["type"]!!.jsonPrimitive.content == type }
    private fun gone(tag: String) = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isEmpty()
    private fun shows(text: String, wait: Long = 10_000) = compose.waitUntilAtLeastOneExists(hasText(text, substring = true), wait)

    @Test
    fun askWithALinkThenChangeItThenCancel() {
        pair()
        balances()
        // The person owed asks or says it came in; the payer of the other suggestion says I paid.
        shows("Ask to pay back")
        compose.onNodeWithTag("balances_list").performScrollToNode(hasText("I paid"))
        shows("I paid")
        compose.onNodeWithTag("balances_list").performScrollToNode(hasTestTag("pay_ask"))
        tap("pay_ask")
        compose.onNodeWithTag("pay_ask_amount").assertTextContains("15.00")
        compose.onNodeWithTag("pay_ask_amount").performTextReplacement("16")
        compose.onNodeWithTag("pay_ask_send").assertIsNotEnabled()
        compose.onNodeWithTag("pay_ask_amount").performTextReplacement("12")
        compose.onNodeWithTag("pay_ask_link").performTextInput("http://tikkie.me/pay/x")
        compose.onNodeWithTag("pay_ask_send").assertIsNotEnabled()
        compose.onNodeWithTag("pay_ask_link").performTextReplacement("https://tikkie.me/pay/x")
        tap("pay_ask_send")
        compose.waitUntil(30_000) { posted("payment.requested").isNotEmpty() }
        val ask = posted("payment.requested").single()["data"]!!.jsonObject
        assertEquals("m2", ask["from"]!!.jsonPrimitive.content)
        assertEquals(1200L, ask["amount"]!!.jsonPrimitive.long)
        assertEquals("https://tikkie.me/pay/x", ask["link"]!!.jsonPrimitive.content)
        shows("You asked Buddy to pay back", 15_000)
        shows("Tikkie")

        tap("pay_link")
        compose.waitUntilExactlyOneExists(hasTestTag("pay_link_field"), 10_000)
        compose.onNodeWithTag("pay_link_field").performTextReplacement("https://bunq.me/tester")
        tap("pay_link_save")
        compose.waitUntil(30_000) { posted("payment.link_set").isNotEmpty() }
        shows("bunq.me", 15_000)

        tap("pay_cancel")
        shows("Cancel this request?")
        tap("confirm_ok")
        compose.waitUntil(30_000) { posted("payment.cancelled").isNotEmpty() }
        assertEquals(ask["id"], posted("payment.cancelled").single()["data"]!!.jsonObject["id"])
        compose.waitUntil(15_000) { gone("pay_cancel") }
    }

    @Test
    fun thePayersCardAndIPaid() {
        requests = listOf(request("r9", "m1", "m3", 500, "https://pay.example.org/x", null, note = "Nothing yet"))
        pair()
        balances()
        shows("Cleo asks you to pay back")
        shows("Unknown payment site, check before paying")
        shows("pay.example.org")
        shows("Cleo didn't receive this yet")
        shows("\"Nothing yet\"")
        shows("IBAN of Cleo: NL91")
        compose.onNodeWithTag("pay_open").assertIsEnabled()
        tap("pay_ipaid")
        shows("Did you pay Cleo?")
        tap("confirm_ok")
        compose.waitUntil(30_000) { posted("entry.created").isNotEmpty() }
        val paid = posted("entry.created").single()["data"]!!.jsonObject
        assertEquals("r9", paid["request"]!!.jsonPrimitive.content)
        assertEquals("payment", paid["kind"]!!.jsonPrimitive.content)
        assertEquals(500L, paid["amount"]!!.jsonPrimitive.long)
        assertEquals("m1", paid["payers"]!!.jsonArray[0].jsonObject["member"]!!.jsonPrimitive.content)
    }

    @Test
    fun receivedOnTheCard() {
        waiting = true
        pair()
        balances()
        shows("Did you receive this from Buddy?")
        // The (i) on a repayment that waits says what waiting means, in one sentence.
        tap("hint_waiting")
        shows("A repayment counts once the person who got the money taps Received, or by itself after 7 days.")
        tap("hint_ok")
        compose.waitUntil(5_000) { gone("hint_text") }
        tap("pay_received")
        compose.waitUntil(30_000) { posted("settlement.confirmed").isNotEmpty() }
        assertEquals("p1", posted("settlement.confirmed").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        compose.waitUntil(15_000) { gone("pay_received") }
    }

    @Test
    fun notReceivedFromANotificationOpensItsDialog() {
        waiting = true
        pair()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        // What the notification's Not received button starts.
        context.startActivity(
            Intent(context, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_LEDGER, "l1")
                .putExtra(MainActivity.EXTRA_BALANCES, true)
                .putExtra(MainActivity.EXTRA_NOT_RECEIVED, "p1")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        )
        compose.waitUntilExactlyOneExists(hasTestTag("pay_not_message"), 20_000)
        compose.onNodeWithTag("pay_not_message").performTextInput("Not on my account")
        tap("pay_not_send")
        compose.waitUntil(30_000) { posted("settlement.disputed").isNotEmpty() }
        val d = posted("settlement.disputed").single()["data"]!!.jsonObject
        assertEquals("p1", d["id"]!!.jsonPrimitive.content)
        assertEquals("Not on my account", d["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun receivedFromANotificationIsQueuedAtOnce() {
        waiting = true
        pair()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        // What the notification's Received button sends; it needs no screen.
        context.sendBroadcast(
            Intent(context, ReceivedReceiver::class.java)
                .putExtra(ReceivedReceiver.EXTRA_LEDGER, "l1")
                .putExtra(ReceivedReceiver.EXTRA_ENTRY, "p1")
                .putExtra(ReceivedReceiver.EXTRA_NOTIFICATION, 7),
        )
        compose.waitUntil(30_000) { posted("settlement.confirmed").isNotEmpty() }
        assertTrue(posted("settlement.confirmed").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content == "p1")
    }
}
