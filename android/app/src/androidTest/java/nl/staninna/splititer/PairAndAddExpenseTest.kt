package nl.staninna.splititer

import android.Manifest
import android.os.Build
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import nl.staninna.splititer.data.ApiJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Pairs with a pasted link and adds an expense split with a second member, against a small fake
 * of the server's JSON API. Checks what reaches the server, in which order.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class PairAndAddExpenseTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val events = CopyOnWriteArrayList<JsonObject>()

    // An account with a password, so it skips the setup screen.
    private val me = """{"id": "u1", "name": "Tester", "iban": null, "locale": "en", "admin": false, "has_password": true, "setup_required": false}"""

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.url.encodedPath
            val json = { body: String -> MockResponse.Builder().code(200).addHeader("content-type", "application/json").body(body).build() }
            val created = events.firstOrNull { it["type"]!!.jsonPrimitive.content == "ledger.created" }
            return when {
                path == "/api/pair" -> json("""{"token": "device-token", "user": $me}""")
                path == "/api/me" -> json(me)
                path == "/api/users" -> json("""[{"id": "u1", "name": "Tester"}, {"id": "u2", "name": "Buddy"}]""")
                path == "/api/people" || path == "/api/people/totals" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                path == "/api/ledgers" -> json(if (created == null) "[]" else "[${summary(created)}]")
                path.endsWith("/events") && request.method == "POST" -> {
                    events += ApiJson.parseToJsonElement(request.body!!.utf8()).jsonObject
                    MockResponse.Builder().code(201).body("""{"seq": ${events.size}, "duplicate": false}""").build()
                }
                path.startsWith("/api/ledgers/") && created != null -> json(state(created).toString())
                else -> MockResponse.Builder().code(404).body("""{"error": "not_found", "message": "no"}""").build()
            }
        }
    }

    private fun summary(created: JsonObject): String {
        val d = created["data"]!!.jsonObject
        return """{"id": "${ledgerIdFrom()}", "kind": "group", "name": ${d["name"]}, "currency": "EUR", "archived": false,
            "balance": 0, "seq": ${events.size}, "members": ${d["members"]!!.jsonArray.size}, "updated_at": "2026-11-29T10:00:00Z"}"""
    }

    /** The ledger ID the app made up, from the path it posted to. */
    @Volatile private var postedLedger: String? = null
    private fun ledgerIdFrom() = postedLedger ?: "unknown"

    private fun state(created: JsonObject): JsonObject {
        val d = created["data"]!!.jsonObject
        val members = d["members"]!!.jsonArray
        val entries = events.filter { it["type"]!!.jsonPrimitive.content == "entry.created" }.map { e ->
            val data = e["data"]!!.jsonObject
            JsonObject(data + mapOf("version" to kotlinx.serialization.json.JsonPrimitive(1), "effects" to JsonArray(emptyList())))
        }
        return buildJsonObject {
            put("id", ledgerIdFrom())
            put("kind", "group")
            put("name", d["name"]!!)
            put("raw_name", d["name"]!!)
            put("currency", "EUR")
            put("archived", false)
            put("seq", events.size)
            put("me", members.first { it.jsonObject["user"]?.jsonPrimitive?.content == "u1" }.jsonObject["id"]!!)
            put(
                "members",
                buildJsonArray {
                    members.forEach { m ->
                        val o = m.jsonObject
                        add(buildJsonObject {
                            put("id", o["id"]!!)
                            put("name", o["name"]!!)
                            put("user", o["user"]!!)
                            put("guest", false)
                            put("left", false)
                            put("balance", 0)
                        })
                    }
                },
            )
            put("entries", JsonArray(entries))
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "eating_out")
                    put("name", "Eating out")
                    put("emoji", "🍽️")
                    put("builtin", true)
                })
            })
        }
    }

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            private val inner = FakeServer()
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.url.encodedPath
                if (path.endsWith("/events")) postedLedger = path.removePrefix("/api/ledgers/").removeSuffix("/events")
                return inner.dispatch(request)
            }
        }
        server.start()
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp
        // The home screen asks for notifications; a permission dialog on top would hide the app.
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

    @Test
    fun pairThenAddAnExpenseSplitWithABuddy() {
        val link = server.url("/invite/test-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput(link)
        compose.onNodeWithTag("pair_button").performClick()

        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        compose.onNodeWithTag("new_ledger").performClick()
        compose.onNodeWithTag("ledger_name").performTextInput("Test trip")
        compose.waitUntilExactlyOneExists(hasText("Buddy"), 10_000)
        compose.onNodeWithText("Buddy").performClick()
        compose.onNodeWithTag("create_ledger").performClick()

        compose.waitUntilExactlyOneExists(hasTestTag("add_entry"), 15_000)
        compose.onNodeWithTag("add_entry").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("entry_title"), 10_000)
        compose.onNodeWithTag("entry_title").performTextInput("Dinner")
        compose.onNodeWithTag("entry_amount").performTextInput("45.00")
        compose.onNodeWithTag("save_entry").performClick()

        compose.waitUntil(30_000) { events.size >= 2 }
        assertEquals(listOf("ledger.created", "entry.created"), events.map { it["type"]!!.jsonPrimitive.content })
        val ledger = events[0]["data"]!!.jsonObject
        assertEquals(2, ledger["members"]!!.jsonArray.size)
        val entry = events[1]["data"]!!.jsonObject
        assertEquals(4500L, entry["amount"]!!.jsonPrimitive.long)
        assertEquals("Dinner", entry["title"]!!.jsonPrimitive.content)
        assertEquals(2, entry["split"]!!.jsonObject["parts"]!!.jsonArray.size)
        val me = ledger["members"]!!.jsonArray.first { it.jsonObject["user"]!!.jsonPrimitive.content == "u1" }.jsonObject["id"]
        assertEquals(me, entry["payers"]!!.jsonArray.single().jsonObject["member"])
    }

    @Test
    fun addsACategoryFromTheLedgerMenu() {
        val link = server.url("/invite/test-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput(link)
        compose.onNodeWithTag("pair_button").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        compose.onNodeWithTag("new_ledger").performClick()
        compose.onNodeWithTag("ledger_name").performTextInput("Pets")
        compose.onNodeWithTag("create_ledger").performClick()

        compose.waitUntilExactlyOneExists(hasTestTag("ledger_menu"), 15_000)
        compose.onNodeWithTag("ledger_menu").performClick()
        compose.onNodeWithTag("ledger_categories").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("category_new_name"), 5_000)
        compose.onNodeWithTag("category_new_emoji").performTextInput("🐶")
        compose.onNodeWithTag("category_new_name").performTextInput("Dog food")
        compose.onNodeWithTag("category_new_add").performClick()

        compose.waitUntil(30_000) { events.any { it["type"]!!.jsonPrimitive.content == "category.added" } }
        val data = events.first { it["type"]!!.jsonPrimitive.content == "category.added" }["data"]!!.jsonObject
        assertEquals("Dog food", data["name"]!!.jsonPrimitive.content)
        assertEquals("🐶", data["emoji"]!!.jsonPrimitive.content)
    }
}
