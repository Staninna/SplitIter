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
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import nl.staninna.splititer.data.ApiJson
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The admin screen and the accent colour against a small in-process fake of the server's admin,
 * device and theme endpoints. Run with `-e demo true` for pauses a screen recording can follow.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class AdminAndAccentTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    private val server = MockWebServer()
    private val demo = InstrumentationRegistry.getArguments().getString("demo") == "true"

    /** What reached the fake, as "METHOD path body". */
    private val calls = CopyOnWriteArrayList<String>()

    private data class FakeUser(val id: String, var name: String, var email: String?, var admin: Boolean, var disabled: Boolean, val devices: MutableList<String>)

    private val users = mutableListOf(
        FakeUser("u1", "Stan", "stan@example.org", admin = true, disabled = false, devices = mutableListOf("d1")),
        FakeUser("u2", "Bob", null, admin = false, disabled = false, devices = mutableListOf("d2", "d3")),
    )
    @Volatile private var accent: String? = null

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun meJson(u: FakeUser) =
        """{"id": "${u.id}", "name": "${u.name}", "email": ${u.email?.let { "\"$it\"" } ?: "null"}, "has_password": false, "iban": null, "locale": "en", "admin": ${u.admin}}"""

    private fun device(id: String, user: String, current: Boolean) =
        """{"id": "$id", "user_id": "$user", "name": "${if (id == "d1") "Pixel test" else "Phone $id"}", "created_at": "2026-11-01T10:00:00Z",
            "last_seen_at": "2026-11-29T10:00:00Z", "revoked_at": null, "accent": ${if (current) accent?.let { "\"$it\"" } ?: "null" else "null"}, "current": $current}"""

    private fun adminJson(u: FakeUser) =
        """{"id": "${u.id}", "name": "${u.name}", "email": ${u.email?.let { "\"$it\"" } ?: "null"}, "has_password": false, "admin": ${u.admin},
            "disabled": ${u.disabled}, "devices": [${u.devices.joinToString { device(it, u.id, false) }}]}"""

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse = synchronized(users) {
            val path = request.url.encodedPath
            val body = request.body?.utf8().orEmpty()
            calls += "${request.method} $path $body".trim()
            val me = users.first()
            when {
                path == "/api/pair" || path == "/api/reset" -> json("""{"token": "device-token", "user": ${meJson(me)}}""")
                path == "/api/me" -> json(meJson(me))
                path == "/api/me/devices" -> json("[${device("d1", "u1", current = true)}]")
                path == "/api/me/accent" && request.method == "PUT" -> {
                    accent = ApiJson.parseToJsonElement(body).jsonObject["accent"]?.jsonPrimitive?.contentOrNull
                    json("""{"accent": ${accent?.let { "\"$it\"" } ?: "null"}}""")
                }
                path.startsWith("/api/theme/") -> FAKE_PALETTES[path.removePrefix("/api/theme/")]?.let { json(it) }
                    ?: json("""{"error": "not_found", "message": "no"}""", 404)
                path == "/api/users" -> json("[" + users.filter { !it.disabled }.joinToString { """{"id": "${it.id}", "name": "${it.name}"}""" } + "]")
                path == "/api/people" || path == "/api/ledgers" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                path == "/api/admin/users" && request.method == "GET" -> json("[" + users.joinToString { adminJson(it) } + "]")
                path == "/api/admin/users" && request.method == "POST" -> {
                    val b = ApiJson.parseToJsonElement(body).jsonObject
                    val u = FakeUser(
                        "u${users.size + 1}",
                        b["name"]!!.jsonPrimitive.content,
                        b["email"]?.jsonPrimitive?.contentOrNull,
                        admin = b["admin"]?.jsonPrimitive?.booleanOrNull == true,
                        disabled = false,
                        devices = mutableListOf(),
                    )
                    users += u
                    json("""{"user": ${meJson(u)}, "invite_url": "${server.url("/invite/pair-${u.id}")}"}""", 201)
                }
                path.matches(Regex("/api/admin/users/[^/]+/invite")) ->
                    json("""{"invite_url": "${server.url("/invite/again-" + path.split("/")[4])}"}""")
                path.matches(Regex("/api/admin/users/[^/]+/reset")) ->
                    json("""{"reset_url": "${server.url("/reset/reset-" + path.split("/")[4])}"}""")
                path.matches(Regex("/api/admin/users/[^/]+")) && request.method == "POST" -> {
                    val u = users.first { it.id == path.split("/")[4] }
                    val b: JsonObject = ApiJson.parseToJsonElement(body).jsonObject
                    b["name"]?.let { u.name = it.jsonPrimitive.content }
                    b["email"]?.let { u.email = if (it is JsonNull) null else it.jsonPrimitive.content }
                    b["admin"]?.let { u.admin = it.jsonPrimitive.booleanOrNull == true }
                    b["disabled"]?.let {
                        u.disabled = it.jsonPrimitive.booleanOrNull == true
                        if (u.disabled) u.devices.clear()
                    }
                    json(meJson(u))
                }
                path.startsWith("/api/admin/devices/") && request.method == "DELETE" -> {
                    val id = path.removePrefix("/api/admin/devices/")
                    users.forEach { it.devices.remove(id) }
                    json("""{"ok": true}""")
                }
                else -> json("""{"error": "not_found", "message": "no"}""", 404)
            }
        }
    }

    private fun pause(ms: Long = 900) {
        compose.waitForIdle()
        if (demo) Thread.sleep(ms)
    }

    private fun tap(tag: String, wait: Long = 10_000) {
        compose.waitUntilExactlyOneExists(hasTestTag(tag), wait)
        compose.onNodeWithTag(tag).performClick()
        pause()
    }

    private fun waitForCall(prefix: String) = compose.waitUntil(15_000) { calls.any { it.startsWith(prefix) } }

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
        tap("pair_button")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        pause()
    }

    /** Shows the share sheet in a demo run, then comes back to the app. */
    private fun showShareSheet() {
        if (!demo) return
        compose.onNodeWithTag("link_share").performClick()
        Thread.sleep(2_000)
        InstrumentationRegistry.getInstrumentation().uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        Thread.sleep(800)
    }

    @Test
    fun adminCreatesAUserHandsOutLinksAndDisablesThem() {
        pair()
        tap("admin", wait = 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("admin_user_Bob"), 10_000)
        pause()

        // A new account: the server answers with a pairing link to hand on.
        tap("admin_new")
        compose.onNodeWithTag("admin_new_name").performTextInput("Dana")
        pause(400)
        compose.onNodeWithTag("admin_new_email").performTextInput("dana@example.org")
        pause(400)
        tap("admin_new_create")
        compose.waitUntilExactlyOneExists(hasTestTag("link_url"), 10_000)
        compose.waitUntilExactlyOneExists(hasText(server.url("/invite/pair-u3").toString()), 5_000)
        pause(1_500)
        tap("link_copy")
        showShareSheet()
        tap("link_close")
        val created = calls.first { it.startsWith("POST /api/admin/users ") }
        assertTrue(created, created.contains("\"email\":\"dana@example.org\""))

        // Her own page: a new pairing link and a password reset link.
        tap("admin_user_Dana")
        tap("admin_pair_link")
        compose.waitUntilExactlyOneExists(hasText(server.url("/invite/again-u3").toString()), 10_000)
        pause(1_500)
        tap("link_close")
        tap("admin_reset_link")
        compose.waitUntilExactlyOneExists(hasText(server.url("/reset/reset-u3").toString()), 10_000)
        pause(1_500)
        showShareSheet()
        tap("link_close")

        // Disabling asks first, then tells the server.
        tap("admin_toggle_disabled")
        tap("confirm_ok")
        waitForCall("POST /api/admin/users/u3 {\"disabled\":true}")
        compose.waitUntil(10_000) { synchronized(users) { users.first { it.id == "u3" }.disabled } }
        pause(1_500)

        // Bob: revoke one of his devices.
        compose.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        pause()
        tap("admin_user_Bob")
        compose.onNodeWithTag("admin_revoke_d2").performScrollTo()
        tap("admin_revoke_d2")
        tap("confirm_ok")
        waitForCall("DELETE /api/admin/devices/d2")
        pause(1_500)
    }

    @Test
    fun pickingAnAccentThemesThisPhoneAndComesBackToDefault() {
        val container = (InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp).container()
        pair()
        tap("profile")
        compose.onNodeWithTag("accent_1e88e5").performScrollTo()
        pause()

        tap("accent_1e88e5")
        waitForCall("PUT /api/me/accent {\"accent\":\"1e88e5\"}")
        compose.waitUntil(10_000) { runBlocking { container.accentTheme.first()?.accent == "1e88e5" } }
        pause(2_000)

        // Any colour: slide the hue around, then type one in.
        tap("accent_custom")
        compose.onNodeWithTag("accent_hue").performTouchInput { swipeRight() }
        pause(800)
        compose.onNodeWithTag("accent_hex").performTextReplacement("ff7043")
        pause(800)
        tap("accent_use")
        waitForCall("PUT /api/me/accent {\"accent\":\"ff7043\"}")
        compose.waitUntil(10_000) { runBlocking { container.accentTheme.first()?.accent == "ff7043" } }
        compose.onNodeWithTag("accent_reset").performScrollTo()
        pause(2_000)

        tap("accent_reset")
        waitForCall("PUT /api/me/accent {\"accent\":null}")
        compose.waitUntil(10_000) { runBlocking { container.accentTheme.first() == null } }
        pause(1_500)
        assertNull(accent)
        assertEquals(2, calls.count { it.startsWith("GET /api/theme/") })
    }

    @Test
    fun systemColoursStayOnThisPhoneAndAPresetTurnsThemOff() {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        val container = (InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp).container()
        pair()
        tap("profile")
        compose.onNodeWithTag("accent_system").performScrollTo()
        pause()

        tap("accent_system")
        compose.waitUntil(10_000) { runBlocking { container.settings.useSystemColors.first() } }
        pause(2_000)
        assertEquals(0, calls.count { it.startsWith("PUT /api/me/accent") })

        tap("accent_1e88e5")
        waitForCall("PUT /api/me/accent {\"accent\":\"1e88e5\"}")
        compose.waitUntil(10_000) { runBlocking { !container.settings.useSystemColors.first() } }
        pause(1_500)
    }

    @Test
    fun switchingLanguageRedrawsInPlaceWithoutRecreatingTheActivity() {
        assumeTrue(Build.VERSION.SDK_INT >= 33)
        pair()
        tap("profile")
        val before = compose.activity
        compose.onNodeWithTag("language_nl").performScrollTo()
        tap("language_nl")
        compose.waitUntilAtLeastOneExists(hasText("Kleur"), 10_000)
        assertTrue("the activity was recreated", compose.activity === before)
        pause(1_500)
        tap("language_en")
        compose.waitUntilAtLeastOneExists(hasText("Colour"), 10_000)
        assertTrue("the activity was recreated", compose.activity === before)
        pause(1_000)
        tap("language_")
    }

    @Test
    fun aResetLinkAsksForANewPasswordAndSignsIn() {
        val link = server.url("/reset/reset-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput("Your link: $link")
        compose.waitUntilExactlyOneExists(hasTestTag("reset_password"), 5_000)
        compose.onNodeWithTag("reset_password").performTextInput("a-new-password")
        tap("pair_button")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        val reset = calls.first { it.startsWith("POST /api/reset ") }
        assertTrue(reset, reset.contains("\"token\":\"reset-token\"") && reset.contains("\"password\":\"a-new-password\""))
    }
}
