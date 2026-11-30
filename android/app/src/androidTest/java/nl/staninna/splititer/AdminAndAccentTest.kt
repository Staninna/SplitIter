package nl.staninna.splititer

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.util.Log
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasAnyAncestor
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
 * The admin screens, groups and the account colour against a small in-process fake of the
 * server's admin, group, device and colour endpoints. Run with `-e demo true` for pauses a screen
 * recording can follow.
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

    /** [joined] false is an account with no password yet; [invite] is its open invite's link, if any. */
    private data class FakeUser(
        val id: String,
        var name: String,
        var email: String?,
        var admin: Boolean,
        var disabled: Boolean,
        val devices: MutableList<String>,
        var joined: Boolean = true,
        var invite: String? = null,
        var invitedBy: String? = null,
    )
    private data class FakeGroup(val id: String, var name: String, val users: MutableList<String>)

    private val users = mutableListOf(
        FakeUser("u1", "Stan", "stan@example.org", admin = true, disabled = false, devices = mutableListOf("d1")),
        FakeUser("u2", "Bob", null, admin = false, disabled = false, devices = mutableListOf("d2", "d3")),
    )
    private val groups = mutableListOf<FakeGroup>()

    /**
     * Stan's colour as the server keeps it: a seed, phone colours (light and dark role maps, from
     * this phone), and which of the two shows.
     */
    @Volatile private var seed: String? = null
    @Volatile private var phone: Pair<String, String>? = null
    @Volatile private var showPhone = false

    /** The colour as the server would answer it, for Stan. */
    private fun colour(): String {
        val phoneJson = phone?.let {
            val primary = ApiJson.parseToJsonElement(it.first).jsonObject["primary"]!!.jsonPrimitive.content
            """{"id": "d1", "name": "Pixel test", "current": true, "primary": "$primary"}"""
        } ?: "null"
        val keep = """"seed": ${str(seed)}, "phone": $phoneJson"""
        val p = phone
        if (showPhone && p != null) {
            return """{"mode": "system", "accent": null, "light": ${p.first}, "dark": ${p.second},
                "device": {"id": "d1", "name": "Pixel test", "current": true}, $keep}"""
        }
        val s = seed ?: return """{"mode": "default", "accent": null, "light": null, "dark": null, "device": null, $keep}"""
        val pal = ApiJson.parseToJsonElement(FAKE_PALETTES.getValue(s)).jsonObject
        return """{"mode": "seed", "accent": "$s", "light": ${pal["light"]}, "dark": ${pal["dark"]}, "device": null, $keep}"""
    }

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("content-type", "application/json").body(body).build()

    private fun str(s: String?) = s?.let { "\"$it\"" } ?: "null"

    // Every account here has a password already, so none of them sees the setup screen.
    private fun meJson(u: FakeUser) =
        """{"id": "${u.id}", "name": "${u.name}", "email": ${str(u.email)}, "alias": null, "has_password": true, "setup_required": false,
            "iban": null, "locale": "en", "admin": ${u.admin}}"""

    private fun device(id: String, user: String, current: Boolean) =
        """{"id": "$id", "user_id": "$user", "name": "${if (id == "d1") "Pixel test" else "Phone $id"}", "created_at": "2026-11-01T10:00:00Z",
            "last_seen_at": "2026-11-29T10:00:00Z", "revoked_at": null, "current": $current}"""

    private fun groupsOf(u: FakeUser) = groups.filter { u.id in it.users }

    private fun status(u: FakeUser) = if (u.disabled) "disabled" else if (u.joined) "joined" else "invited"

    private fun adminJson(u: FakeUser) =
        """{"id": "${u.id}", "name": "${u.name}", "email": ${str(u.email)}, "has_password": ${u.joined}, "admin": ${u.admin},
            "disabled": ${u.disabled}, "status": "${status(u)}",
            "last_seen_at": ${if (u.devices.isEmpty()) "null" else "\"2026-11-29T10:00:00Z\""},
            "invite": ${u.invite?.takeIf { status(u) == "invited" }?.let { """{"url": "$it", "created_at": "2026-11-28T09:00:00Z", "invited_by": ${str(u.invitedBy)}}""" } ?: "null"},
            "devices": [${u.devices.joinToString { device(it, u.id, false) }}],
            "groups": [${groupsOf(u).joinToString { """{"id": "${it.id}", "name": "${it.name}"}""" }}]}"""

    private fun groupJson(g: FakeGroup) =
        """{"id": "${g.id}", "name": "${g.name}", "users": [${g.users.map { id -> users.first { it.id == id } }.joinToString { """{"id": "${it.id}", "name": "${it.name}"}""" }}]}"""

    /** Like the server: an admin picks anyone, everyone else only those sharing a group. */
    private fun pickable(me: FakeUser) = users.filter { u ->
        !u.disabled && u.id != me.id && (me.admin || groups.any { me.id in it.users && u.id in it.users })
    }

    private inner class FakeServer : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse = synchronized(users) {
            val path = request.url.encodedPath
            val body = request.body?.utf8().orEmpty()
            calls += "${request.method} $path $body".trim()
            // Each pairing link signs in as one person; their device token says who is calling.
            val token = request.headers["Authorization"]?.removePrefix("Bearer ")
            val me = users.firstOrNull { token == "device-token-${it.id}" } ?: users.first()
            when {
                path == "/api/pair" || path == "/api/reset" -> {
                    val link = ApiJson.parseToJsonElement(body).jsonObject["token"]?.jsonPrimitive?.contentOrNull
                    val who = users.firstOrNull { link == "${it.name.lowercase()}-token" } ?: users.first()
                    json("""{"token": "device-token-${who.id}", "user": ${meJson(who)}}""")
                }
                path == "/api/me" -> json(meJson(me))
                path == "/api/me/devices" -> json("[${device("d1", "u1", current = true)}]")
                // Like the server: `select: false` only stores them, and shows them only when the
                // account has no colour of its own yet.
                path == "/api/me/accent/system" && request.method == "PUT" -> {
                    val b = ApiJson.parseToJsonElement(body).jsonObject
                    val select = b["select"]?.jsonPrimitive?.booleanOrNull != false
                    if (select || (seed == null && phone == null)) showPhone = true
                    phone = b["light"].toString() to b["dark"].toString()
                    json(colour())
                }
                path == "/api/me/accent" && request.method == "PUT" -> {
                    val b = ApiJson.parseToJsonElement(body).jsonObject
                    if (b["mode"]?.jsonPrimitive?.contentOrNull == "system") {
                        if (phone == null) {
                            json("""{"error": "no_phone_colours", "message": "No phone has sent its colours yet."}""", 409)
                        } else {
                            showPhone = true
                            json(colour())
                        }
                    } else {
                        seed = b["accent"]?.jsonPrimitive?.contentOrNull
                        showPhone = false
                        json(colour())
                    }
                }
                path == "/api/me/accent" -> json(colour())
                path == "/api/users" -> json("[" + pickable(me).joinToString { """{"id": "${it.id}", "name": "${it.name}"}""" } + "]")
                path == "/api/people" || path == "/api/people/totals" || path == "/api/ledgers" -> json("[]")
                path == "/api/changes" -> json("""{"seq": 0, "items": []}""")
                // Like the server: invited first, then joined, then disabled, by name inside each.
                path == "/api/admin/users" && request.method == "GET" -> {
                    val order = listOf("invited", "joined", "disabled")
                    json("[" + users.sortedWith(compareBy({ order.indexOf(status(it)) }, { it.name })).joinToString { adminJson(it) } + "]")
                }
                path == "/api/admin/users" && request.method == "POST" -> {
                    val b = ApiJson.parseToJsonElement(body).jsonObject
                    val u = FakeUser(
                        "u${users.size + 1}",
                        b["name"]!!.jsonPrimitive.content,
                        b["email"]?.jsonPrimitive?.contentOrNull,
                        admin = b["admin"]?.jsonPrimitive?.booleanOrNull == true,
                        disabled = false,
                        devices = mutableListOf(),
                        joined = false,
                        invite = server.url("/invite/pair-u${users.size + 1}").toString(),
                        invitedBy = me.name,
                    )
                    users += u
                    json("""{"user": ${meJson(u)}, "invite_url": "${u.invite}"}""", 201)
                }
                path.matches(Regex("/api/admin/users/[^/]+/invite")) && request.method == "DELETE" -> {
                    val u = users.first { it.id == path.split("/")[4] }
                    if (u.invite == null || u.joined) {
                        json("""{"error": "not_found", "message": "no pending invite"}""", 404)
                    } else {
                        u.invite = null
                        json("""{"ok": true}""")
                    }
                }
                // A new invite for someone who has not joined, a device link for someone who has.
                path.matches(Regex("/api/admin/users/[^/]+/invite")) -> {
                    val u = users.first { it.id == path.split("/")[4] }
                    val url = server.url("/invite/again-${u.id}").toString()
                    if (!u.joined) {
                        u.invite = url
                        u.invitedBy = me.name
                    }
                    json("""{"invite_url": "$url", "expires_at": ${if (u.joined) "\"2026-12-01T10:00:00Z\"" else "null"}}""")
                }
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
                path == "/api/admin/groups" && request.method == "GET" -> json("[" + groups.joinToString { groupJson(it) } + "]")
                path == "/api/admin/groups" && request.method == "POST" -> {
                    val g = FakeGroup("g${groups.size + 1}", ApiJson.parseToJsonElement(body).jsonObject["name"]!!.jsonPrimitive.content, mutableListOf())
                    groups += g
                    json(groupJson(g), 201)
                }
                path.matches(Regex("/api/admin/groups/[^/]+/users")) && request.method == "POST" -> {
                    val g = groups.first { it.id == path.split("/")[4] }
                    val user = ApiJson.parseToJsonElement(body).jsonObject["user"]!!.jsonPrimitive.content
                    if (user !in g.users) g.users += user
                    json(groupJson(g))
                }
                path.matches(Regex("/api/admin/groups/[^/]+/users/[^/]+")) && request.method == "DELETE" -> {
                    val g = groups.first { it.id == path.split("/")[4] }
                    g.users.remove(path.split("/")[6])
                    json(groupJson(g))
                }
                path.matches(Regex("/api/admin/groups/[^/]+")) && request.method == "POST" -> {
                    val g = groups.first { it.id == path.split("/")[4] }
                    g.name = ApiJson.parseToJsonElement(body).jsonObject["name"]!!.jsonPrimitive.content
                    json(groupJson(g))
                }
                path.matches(Regex("/api/admin/groups/[^/]+")) && request.method == "DELETE" -> {
                    groups.removeAll { it.id == path.split("/")[4] }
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
        // Pages open with a large card now, so a button may sit below the fold: scroll to it first.
        runCatching { compose.onNodeWithTag(tag).performScrollTo() }
        compose.onNodeWithTag(tag).performClick()
        pause()
    }

    private fun waitForCall(prefix: String) = compose.waitUntil(15_000) { calls.any { it.startsWith(prefix) } }

    private val container get() = (InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as SplitIterApp).container()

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

    /** Pairs this phone with the link for [who] ("test" is Stan, the admin). */
    private fun pair(who: String = "test") {
        val link = server.url("/invite/$who-token").toString().replace("localhost", "127.0.0.1")
        compose.waitUntilExactlyOneExists(hasTestTag("pair_link"), 10_000)
        compose.onNodeWithTag("pair_link").performTextInput(link)
        tap("pair_button")
        compose.waitUntilExactlyOneExists(hasTestTag("new_ledger"), 15_000)
        pause()
    }

    private fun back() {
        compose.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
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

        // Her own page: she hasn't joined, so it opens with her invite, the same link again, and
        // has no link for another device. A password reset link still works.
        tap("admin_user_Dana")
        compose.waitUntilExactlyOneExists(hasTestTag("admin_invite_card"), 10_000)
        assertTrue(compose.onAllNodes(hasTestTag("admin_pair_link")).fetchSemanticsNodes().isEmpty())
        tap("admin_invite_show")
        compose.waitUntilExactlyOneExists(hasText(server.url("/invite/pair-u3").toString()), 10_000)
        pause(1_500)
        tap("link_close")
        assertTrue(calls.none { it.startsWith("POST /api/admin/users/u3/invite") })
        tap("admin_reset_link")
        compose.waitUntilExactlyOneExists(hasText(server.url("/reset/reset-u3").toString()), 10_000)
        pause(1_500)
        showShareSheet()
        tap("link_close")

        // Disabling asks first, then tells the server.
        compose.onNodeWithTag("admin_toggle_disabled").performScrollTo()
        tap("admin_toggle_disabled")
        tap("confirm_ok")
        waitForCall("POST /api/admin/users/u3 {\"disabled\":true}")
        compose.waitUntil(10_000) { synchronized(users) { users.first { it.id == "u3" }.disabled } }
        pause(1_500)

        // Bob joined: a link for one more device of his, and revoke one of his devices.
        back()
        tap("admin_user_Bob")
        assertTrue(compose.onAllNodes(hasTestTag("admin_invite_card")).fetchSemanticsNodes().isEmpty())
        tap("admin_pair_link")
        compose.waitUntilExactlyOneExists(hasText(server.url("/invite/again-u2").toString()), 10_000)
        compose.waitUntilExactlyOneExists(hasText("Pairing link for Bob"), 5_000)
        assertTrue(compose.onAllNodes(hasTestTag("link_send")).fetchSemanticsNodes().isEmpty())
        tap("link_close")
        compose.onNodeWithTag("admin_revoke_d2").performScrollTo()
        tap("admin_revoke_d2")
        tap("confirm_ok")
        waitForCall("DELETE /api/admin/devices/d2")
        pause(1_500)
    }

    @Test
    fun anAdminMakesAGroupAndItsPeopleOnlySeeEachOther() {
        synchronized(users) {
            users += FakeUser("u3", "Dana", null, admin = false, disabled = false, devices = mutableListOf())
            users += FakeUser("u4", "Cleo", null, admin = false, disabled = false, devices = mutableListOf())
        }
        pair()
        tap("admin", wait = 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("admin_group_new"), 10_000)
        compose.onNodeWithTag("admin_group_new").performScrollTo()
        pause()

        // A new group shows in the list; on its own page people go in with a tap.
        tap("admin_group_new")
        compose.onNodeWithTag("text_input").performTextInput("Family")
        pause(600)
        tap("text_input_ok")
        waitForCall("POST /api/admin/groups {\"name\":\"Family\"}")
        tap("admin_group_Family")
        tap("group_add_Bob")
        waitForCall("POST /api/admin/groups/g1/users {\"user\":\"u2\"}")
        compose.waitUntilExactlyOneExists(hasTestTag("group_member_Bob"), 10_000)
        tap("group_add_Dana")
        waitForCall("POST /api/admin/groups/g1/users {\"user\":\"u3\"}")
        compose.waitUntilExactlyOneExists(hasTestTag("group_member_Dana"), 10_000)
        pause(1_500)
        back()

        // Each person's groups show as chips on their own page.
        compose.waitUntilExactlyOneExists(hasTestTag("admin_user_Dana"), 10_000)
        tap("admin_user_Dana")
        compose.onNodeWithTag("user_group_Family").performScrollTo()
        pause(1_500)
        back()
        back()

        // Bob's phone: starting a ledger, he only sees Dana, not Cleo.
        runBlocking { container.signOut(revoked = false) }
        pair("bob")
        tap("new_ledger")
        compose.waitUntilAtLeastOneExists(hasText("Dana"), 10_000)
        assertTrue(compose.onAllNodes(hasText("Cleo")).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodes(hasText("Stan")).fetchSemanticsNodes().isEmpty())
        pause(2_000)
        back()

        // Cleo is in no group: the picker says to ask an admin.
        runBlocking { container.signOut(revoked = false) }
        pair("cleo")
        tap("new_ledger")
        compose.waitUntilExactlyOneExists(hasTestTag("pick_nobody"), 10_000)
        pause(2_000)
    }

    @Test
    fun aNewGroupsPageSurvivesTheActivityBeingRecreated() {
        // Opening a new group straight after creating it once left a broken back stack entry,
        // and the app crashed when the activity was destroyed (a rotation, or leaving the app).
        pair()
        tap("admin", wait = 15_000)
        compose.waitUntilExactlyOneExists(hasTestTag("admin_group_new"), 10_000)
        compose.onNodeWithTag("admin_group_new").performScrollTo()
        tap("admin_group_new")
        compose.onNodeWithTag("text_input").performTextInput("Family")
        tap("text_input_ok")
        tap("admin_group_Family")
        compose.waitUntilExactlyOneExists(hasTestTag("group_add_Bob"), 10_000)
        back()
        compose.waitUntilExactlyOneExists(hasTestTag("admin_group_Family"), 10_000)
        compose.activityRule.scenario.recreate()
        compose.waitUntilExactlyOneExists(hasTestTag("admin_group_Family"), 10_000)
    }

    @Test
    fun pickingAnAccentColoursTheAccountAndComesBackToDefault() {
        pair()
        tap("profile")
        compose.onNodeWithTag("accent_1e88e5").performScrollTo()
        pause()

        tap("accent_1e88e5")
        waitForCall("PUT /api/me/accent {\"accent\":\"1e88e5\"}")
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.accent == "1e88e5" } }
        pause(2_000)

        // Any colour: slide the hue around, then type one in.
        tap("accent_custom")
        compose.onNodeWithTag("accent_hue").performTouchInput { swipeRight() }
        pause(800)
        compose.onNodeWithTag("accent_hex").performTextReplacement("ff7043")
        pause(800)
        tap("accent_use")
        waitForCall("PUT /api/me/accent {\"accent\":\"ff7043\"}")
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.accent == "ff7043" } }
        compose.onNodeWithTag("accent_reset").performScrollTo()
        pause(2_000)

        tap("accent_reset")
        waitForCall("PUT /api/me/accent {\"accent\":null}")
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.mode == "default" } }
        pause(1_500)
        assertNull(runBlocking { container.colour.first()?.light })
    }

    @Test
    fun phoneColoursGoUpQuietlyAndEitherSideSwitchesAwayAndBack() {
        assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        pair()
        // Right after pairing the phone sends its wallpaper schemes, every role, light and dark,
        // without asking to use them; an account without a colour of its own takes them.
        waitForCall("PUT /api/me/accent/system ")
        val upload = ApiJson.parseToJsonElement(calls.first { it.startsWith("PUT /api/me/accent/system ") }.substringAfter("system ")).jsonObject
        assertEquals("false", upload["select"]!!.jsonPrimitive.content)
        for (scheme in listOf("light", "dark")) {
            val roles = upload[scheme]!!.jsonObject
            assertEquals(scheme, 36, roles.size)
            assertTrue(roles.toString(), roles.values.all { Regex("^#[0-9a-f]{6}$").matches(it.jsonPrimitive.content) })
        }
        // The palette as uploaded, for the website screenshot.
        Log.i("SplitIterPalette", upload.toString())
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.fromThisPhone == true } }
        tap("profile")
        compose.waitUntilExactlyOneExists(hasTestTag("accent_system_note"), 5_000)
        compose.onNodeWithTag("accent_system_note").performScrollTo()
        compose.waitUntilExactlyOneExists(hasText("Phone colours from the wallpaper of Pixel test."), 5_000)
        pause(2_000)

        // Coming back with the same wallpaper sends nothing new.
        val sent = { calls.count { it.startsWith("PUT /api/me/accent/system") } }
        val before = sent()
        runBlocking { container.keepSystemColours { nl.staninna.splititer.ui.theme.wallpaperColours(compose.activity) } }
        assertEquals(before, sent())

        // A preset shows instead; the phone colours stay, named under the swatches.
        tap("accent_1e88e5")
        waitForCall("PUT /api/me/accent {\"accent\":\"1e88e5\"}")
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.let { it.mode == "seed" && it.phone != null } == true } }
        compose.waitUntilExactlyOneExists(hasText("Phone colours from the wallpaper of Pixel test."), 5_000)
        pause(2_000)
        // The website can switch back too; the app follows on its next look.
        showPhone = true
        runBlocking { container.refreshColour() }
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.system == true } }
        seed = "1e88e5"
        showPhone = false
        runBlocking { container.refreshColour() }
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.mode == "seed" } }

        // Back to them from the app: this phone's colours, sent to be used.
        tap("accent_system")
        compose.waitUntil(15_000) { calls.any { it.startsWith("PUT /api/me/accent/system ") && it.contains("\"select\":true") } }
        compose.waitUntil(10_000) { runBlocking { container.colour.first()?.fromThisPhone == true } }
        pause(2_000)
        runBlocking { container.keepSystemColours { nl.staninna.splititer.ui.theme.wallpaperColours(compose.activity) } }
        assertEquals(before + 1, sent())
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

    /** Anna, invited by Stan and not joined yet; returns her invite's link. */
    private fun addAnna(): String {
        val url = server.url("/invite/anna-invite").toString()
        synchronized(users) {
            users += FakeUser("u3", "Anna", null, admin = false, disabled = false, devices = mutableListOf(), joined = false, invite = url, invitedBy = "Stan")
        }
        return url
    }

    /** A tagged node inside a list row, which merges its children for accessibility. */
    private fun waitForInner(tag: String) =
        compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().size == 1 }

    private fun top(tag: String) = compose.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.top

    @Test
    fun theListShowsEachPersonsStatusInvitedFirst() {
        addAnna()
        synchronized(users) {
            users += FakeUser("u4", "Old", null, admin = false, disabled = true, devices = mutableListOf())
            users += FakeUser("u5", "Cleo", null, admin = false, disabled = false, devices = mutableListOf())
        }
        pair()
        tap("admin", wait = 15_000)
        for (name in listOf("Anna", "Bob", "Cleo", "Stan", "Old")) waitForInner("admin_status_$name")

        fun chip(name: String, text: String, substring: Boolean = false) = assertEquals(
            name,
            1,
            compose.onAllNodes(hasText(text, substring = substring) and hasAnyAncestor(hasTestTag("admin_status_$name")), useUnmergedTree = true)
                .fetchSemanticsNodes().size,
        )
        chip("Anna", "Invited, not joined yet")
        chip("Bob", "Joined · last seen ", substring = true)
        chip("Cleo", "Joined")
        chip("Stan", "Joined · last seen ", substring = true)
        chip("Old", "Disabled")

        // In the order the server sends: invited, joined, disabled.
        val order = listOf("Anna", "Bob", "Cleo", "Stan", "Old").map { top("admin_user_$it") }
        assertEquals(order.sorted(), order)
        pause(1_500)
    }

    @Test
    fun anInvitedPersonsPageShowsTheSameLinkAndCancelsIt() {
        val url = addAnna()
        pair()
        tap("admin", wait = 15_000)
        tap("admin_user_Anna")
        compose.waitUntilExactlyOneExists(hasTestTag("admin_invite_card"), 10_000)
        compose.waitUntilExactlyOneExists(hasText("by Stan", substring = true), 5_000)
        assertTrue(compose.onAllNodes(hasTestTag("admin_pair_link")).fetchSemanticsNodes().isEmpty())
        pause()

        // Show invite: the same link and code as when it was made, without asking for a new one.
        tap("admin_invite_show")
        compose.waitUntilExactlyOneExists(hasText("Invite for Anna"), 10_000)
        compose.waitUntilExactlyOneExists(hasText(url), 5_000)
        pause(1_500)
        tap("link_close")
        assertTrue(calls.none { it.startsWith("POST /api/admin/users/u3/invite") })

        // Cancel invite asks first, then the link ends and the page offers a new one.
        tap("admin_invite_cancel")
        compose.waitUntilExactlyOneExists(hasText("Cancel the invite for Anna?"), 5_000)
        compose.waitUntilExactlyOneExists(hasText("Keep it"), 5_000)
        tap("confirm_ok")
        waitForCall("DELETE /api/admin/users/u3/invite")
        compose.waitUntilAtLeastOneExists(hasText("Invite cancelled"), 10_000)
        tap("admin_invite_make")
        waitForCall("POST /api/admin/users/u3/invite")
        compose.waitUntilExactlyOneExists(hasText(server.url("/invite/again-u3").toString()), 10_000)
        compose.waitUntilExactlyOneExists(hasTestTag("link_send"), 5_000)
        pause(1_500)
    }

    @Test
    fun theSendDialogWritesTheMessageInThePickedLanguage() {
        assumeTrue(java.util.Locale.getDefault().language == "en")
        val url = addAnna()
        pair()
        tap("admin", wait = 15_000)
        tap("admin_user_Anna")

        tap("admin_invite_send")
        compose.waitUntilExactlyOneExists(hasTestTag("invite_send_dialog"), 10_000)
        compose.waitUntilExactlyOneExists(hasText("Hi Anna, Stan invited you to SplitIter to share expenses. Tap to join: $url"), 5_000)
        pause(1_500)
        tap("invite_send_lang_nl")
        compose.waitUntilExactlyOneExists(hasText("Hoi Anna, Stan nodigt je uit voor SplitIter om samen kosten te delen. Tik om mee te doen: $url"), 5_000)
        // Only the message changes language; the app stays in English.
        compose.waitUntilExactlyOneExists(hasText("Language of the message"), 5_000)
        pause(1_500)
        tap("invite_send_lang_en")
        compose.waitUntilExactlyOneExists(hasText("Hi Anna, Stan invited you to SplitIter to share expenses. Tap to join: $url"), 5_000)
        compose.onNode(hasText("Close")).performClick()
        compose.waitUntil(5_000) { compose.onAllNodes(hasTestTag("invite_send_dialog")).fetchSemanticsNodes().isEmpty() }

        // Show invite offers Send invite too.
        tap("admin_invite_show")
        tap("link_send")
        compose.waitUntilExactlyOneExists(hasTestTag("invite_send_dialog"), 10_000)
        pause(1_500)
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
