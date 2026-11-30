package nl.staninna.splititer

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.os.Build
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import nl.staninna.splititer.data.ApiJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * What job 3 made changeable, against a small fake of the server that keeps one ledger: a
 * category of the ledger's own edited and removed, a request to delete the ledger asked and
 * cancelled, the last agreement taking the ledger away, renaming a device, and a new ledger with
 * accounts only.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class LedgerChangesTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()

    /** Every call as "METHOD path body", and the events the app posted. */
    private val calls = CopyOnWriteArrayList<String>()
    private val events = CopyOnWriteArrayList<JsonObject>()

    private val me = """{"id": "u1", "name": "Tester", "iban": null, "locale": "en", "admin": false, "has_password": true, "setup_required": false}"""

    // The ledger as the fake keeps it. Tester is owed 15 euros by Buddy; Cleo is settled.
    @Volatile private var categoryName = "Taxi"
    @Volatile private var categoryEmoji = "🚕"
    @Volatile private var categoryRemoved = false
    /** The open request: its ID, who asked (a member ID) and who agreed. */
    @Volatile private var request: Triple<String, String, MutableList<String>>? = null
    @Volatile private var deleted = false
    @Volatile private var seq = 10
    private val devices = mutableMapOf("d1" to "Pixel test", "d2" to "Old tablet")

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun ledgerJson(): String {
        val r = request
        val voters = listOf("m1", "m2", "m3")
        val req = r?.let { (id, by, agreed) ->
            """{"id": "$id", "by": "$by", "at": "2026-11-29T10:00:00Z", "agreed": [${agreed.joinToString { "\"$it\"" }}],
                "waiting": [${voters.filter { it !in agreed }.joinToString { "\"$it\"" }}]}"""
        } ?: "null"
        return """{"id": "l1", "kind": "group", "name": "Ski trip", "raw_name": "Ski trip", "currency": "EUR", "archived": false, "seq": $seq,
            "me": "m1",
            "members": [{"id": "m1", "name": "Tester", "user": "u1", "guest": false, "left": false, "balance": 1500},
                        {"id": "m2", "name": "Buddy", "user": "u2", "guest": false, "left": false, "balance": -1500},
                        {"id": "m3", "name": "Cleo", "user": "u3", "guest": false, "left": false, "balance": 0}],
            "entries": [], "settle": [{"from": "m2", "to": "m1", "amount": 1500}], "rules": [], "due": [],
            "categories": [{"id": "groceries", "name": "Groceries", "emoji": "🛒", "builtin": true, "removed": false},
                           {"id": "k1", "name": "$categoryName", "emoji": "$categoryEmoji", "builtin": false, "removed": $categoryRemoved}],
            "activity": [], "delete_request": $req}"""
    }

    private fun summary() =
        """[{"id": "l1", "kind": "group", "name": "Ski trip", "currency": "EUR", "archived": false, "balance": 1500, "seq": $seq,
            "members": 3, "updated_at": "2026-11-29T10:00:00Z"}]"""

    /** Applies an event the way the server would, for what this test needs. */
    private fun apply(ev: JsonObject) {
        val type = ev["type"]!!.jsonPrimitive.content
        val d = ev["data"]!!.jsonObject
        seq++
        when (type) {
            "category.updated" -> {
                categoryName = d["name"]!!.jsonPrimitive.content
                categoryEmoji = d["emoji"]!!.jsonPrimitive.content
            }
            "category.removed" -> categoryRemoved = true
            "ledger.delete_requested" -> request = Triple(d["id"]!!.jsonPrimitive.content, "m1", mutableListOf("m1"))
            "ledger.delete_cancelled", "ledger.delete_declined" -> request = null
            "ledger.delete_confirmed" -> {
                val r = request!!
                r.third += "m1"
                if (r.third.size == 3) {
                    deleted = true
                    request = null
                }
            }
        }
    }

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse = synchronized(events) {
            val path = request.url.encodedPath
            val body = request.body?.utf8().orEmpty()
            calls += "${request.method} $path $body".trim()
            when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": $me}""")
                path == "/api/me" -> json(me)
                path == "/api/users" -> json("""[{"id": "u2", "name": "Buddy"}, {"id": "u3", "name": "Cleo"}]""")
                path == "/api/people" || path == "/api/people/totals" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                path == "/api/me/accent" -> json("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null, "seed": null, "phone": null}""")
                path == "/api/me/devices" && request.method == "GET" -> json(
                    "[" + devices.entries.joinToString { (id, name) ->
                        """{"id": "$id", "user_id": "u1", "name": "$name", "created_at": "2026-11-01T10:00:00Z", "last_seen_at": "2026-11-29T10:00:00Z", "current": ${id == "d1"}}"""
                    } + "]",
                )
                path.startsWith("/api/me/devices/") && request.method == "PATCH" -> {
                    val id = path.removePrefix("/api/me/devices/")
                    devices[id] = ApiJson.parseToJsonElement(body).jsonObject["name"]!!.jsonPrimitive.content
                    json("""{"id": "$id", "name": "${devices[id]}", "current": false}""")
                }
                path == "/api/ledgers" -> json(if (deleted) "[]" else summary())
                path.endsWith("/events") && request.method == "POST" -> {
                    val ev = ApiJson.parseToJsonElement(body).jsonObject
                    events += ev
                    if (path == "/api/ledgers/l1/events" && !deleted) apply(ev)
                    json("""{"seq": $seq, "duplicate": false}""", 201)
                }
                path == "/api/ledgers/l1" && !deleted -> json(ledgerJson())
                path.startsWith("/api/ledgers/l1/stats") && !deleted -> json("""{"currency": "EUR", "total": 0}""")
                else -> json("""{"error": "not_found", "message": "no such ledger"}""", 404)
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
        runCatching { compose.onNodeWithTag(tag).performScrollTo() }
        compose.onNodeWithTag(tag).performClick()
        compose.waitForIdle()
    }

    private fun openLedger() {
        tap("ledger_l1", wait = 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("ledger_menu"), 15_000)
    }

    private fun menu(item: String) {
        tap("ledger_menu")
        tap(item)
    }

    private fun posted(type: String) = events.filter { it["type"]!!.jsonPrimitive.content == type }

    private fun gone(tag: String) = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isEmpty()

    @Test
    fun aCategoryOfTheLedgersOwnIsEditedThenRemoved() {
        pair()
        openLedger()
        menu("ledger_categories")
        // Built-in ones don't open; the ledger's own one does.
        tap("category_chip_k1")
        compose.onNodeWithTag("category_edit_name").performTextReplacement("Cabs")
        compose.onNodeWithTag("category_edit_emoji").performTextReplacement("🚖")
        tap("category_edit_save")
        compose.waitUntil(30_000) { posted("category.updated").isNotEmpty() }
        val update = posted("category.updated").single()["data"]!!.jsonObject
        assertEquals("k1", update["id"]!!.jsonPrimitive.content)
        assertEquals("Cabs", update["name"]!!.jsonPrimitive.content)
        assertEquals("🚖", update["emoji"]!!.jsonPrimitive.content)
        compose.waitUntilExactlyOneExists(hasText("Cabs"), 15_000)

        tap("category_chip_k1")
        tap("category_remove")
        compose.waitUntilExactlyOneExists(hasText("Remove 🚖 Cabs?"), 5_000)
        tap("confirm_ok")
        compose.waitUntil(30_000) { posted("category.removed").isNotEmpty() }
        assertEquals("k1", posted("category.removed").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        // Gone from the sheet once the server has it.
        compose.waitUntil(15_000) { gone("category_chip_k1") }
        assertTrue(gone("category_chip_groceries").not())
    }

    @Test
    fun askingToDeleteShowsTheCardOnEveryTabAndTheAskerCancels() {
        pair()
        openLedger()
        menu("ledger_delete")
        // Open balances show as a warning in the dialog.
        compose.waitUntilExactlyOneExists(hasTestTag("delete_open"), 5_000)
        compose.waitUntilExactlyOneExists(hasText("Buddy owes €\u00a015.00"), 5_000)
        tap("confirm_ok")
        compose.waitUntil(30_000) { posted("ledger.delete_requested").isNotEmpty() }
        compose.waitUntilExactlyOneExists(hasTestTag("delete_card"), 15_000)
        compose.waitUntilExactlyOneExists(hasText("You asked to delete this group"), 5_000)
        compose.waitUntilExactlyOneExists(hasText("1 of 3 said yes. Waiting for Buddy and Cleo."), 5_000)
        assertTrue(gone("delete_agree"))
        assertTrue(gone("delete_keep"))
        // On another tab too, and the menu offers no second request.
        tap("tab_stats")
        compose.waitUntilExactlyOneExists(hasTestTag("delete_card"), 5_000)
        tap("ledger_menu")
        compose.waitUntilExactlyOneExists(hasTestTag("ledger_categories"), 5_000)
        assertTrue(gone("ledger_delete"))
        // A real back press closes the menu and leaves the ledger open.
        InstrumentationRegistry.getInstrumentation().uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        compose.waitUntil(5_000) { gone("ledger_categories") }

        tap("delete_cancel")
        compose.waitUntil(30_000) { posted("ledger.delete_cancelled").isNotEmpty() }
        val id = posted("ledger.delete_requested").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content
        assertEquals(id, posted("ledger.delete_cancelled").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        compose.waitUntil(15_000) { gone("delete_card") }
    }

    @Test
    fun theLastAgreementTakesTheLedgerAway() {
        request = Triple("req-1", "m2", mutableListOf("m2", "m3"))
        pair()
        openLedger()
        compose.waitUntilExactlyOneExists(hasText("Buddy wants to delete this group"), 10_000)
        compose.waitUntilExactlyOneExists(hasText("2 of 3 said yes. Waiting for Tester."), 5_000)
        assertTrue(gone("delete_cancel"))
        tap("delete_agree")
        compose.waitUntilExactlyOneExists(hasText("Delete this group for everyone?"), 5_000)
        compose.waitUntilExactlyOneExists(hasTestTag("delete_open"), 5_000)
        tap("confirm_ok")
        compose.waitUntil(30_000) { posted("ledger.delete_confirmed").isNotEmpty() }
        assertEquals("req-1", posted("ledger.delete_confirmed").single()["data"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        // The ledger is gone: the app leaves it for home, where it is no longer listed.
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 30_000)
        compose.waitUntil(15_000) { gone("ledger_l1") }
    }

    @Test
    fun aDeviceGetsANameOfYourChoosing() {
        pair()
        tap("profile")
        tap("device_d2")
        compose.onNodeWithTag("text_input").performTextReplacement("Kitchen tablet")
        tap("text_input_ok")
        compose.waitUntil(15_000) { calls.any { it == "PATCH /api/me/devices/d2 {\"name\":\"Kitchen tablet\"}" } }
        compose.waitUntilExactlyOneExists(hasText("Kitchen tablet"), 10_000)
    }

    @Test
    fun aNewLedgerHasAccountsOnly() {
        pair()
        tap("new_ledger")
        compose.waitUntilExactlyOneExists(hasText("Buddy"), 10_000)
        // No way to make a guest any more, in a group or one-on-one.
        assertTrue(gone("guest_name"))
        assertTrue(compose.onAllNodes(hasText("Guests")).fetchSemanticsNodes().isEmpty())
        tap("ledger_kind_direct")
        compose.waitUntilExactlyOneExists(hasTestTag("direct_u2"), 5_000)
        assertTrue(compose.onAllNodes(hasText("Or someone without an account")).fetchSemanticsNodes().isEmpty())
        tap("direct_u2")
        tap("create_ledger")
        compose.waitUntil(30_000) { posted("ledger.created").isNotEmpty() }
        val members = posted("ledger.created").single()["data"]!!.jsonObject["members"]!!.jsonArray
        assertEquals(listOf("u1", "u2"), members.map { it.jsonObject["user"]!!.jsonPrimitive.content })
    }
}
