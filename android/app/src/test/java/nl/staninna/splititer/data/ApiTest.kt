package nl.staninna.splititer.data

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class ApiTest {
    private val server = MockWebServer()
    private lateinit var api: Api

    @Before
    fun start() {
        server.start()
        api = Api(server.url("/").toString(), "device-token", OkHttpClient())
    }

    @After
    fun stop() {
        server.close()
    }

    @Test
    fun postsEventsWithTheDeviceToken() = runTest {
        server.enqueue(MockResponse.Builder().code(201).body("""{"seq": 12, "duplicate": false}""").build())
        val result = api.postEvent("l1", EventEnvelope("e1", Events.LEDGER_ARCHIVED, JsonObject(emptyMap())))
        assertEquals(12L, result.seq)
        val request = server.takeRequest()
        assertEquals("/api/ledgers/l1/events", request.url.encodedPath)
        assertEquals("Bearer device-token", request.headers["Authorization"])
        assertEquals("""{"id":"e1","type":"ledger.archived","data":{}}""", request.body?.utf8())
    }

    @Test
    fun aRefusalCarriesTheServerMessage() = runTest {
        server.enqueue(MockResponse.Builder().code(422).body("""{"error": "balance", "message": "settle the balance to zero before leaving"}""").build())
        try {
            api.postEvent("l1", EventEnvelope("e1", Events.MEMBER_LEFT, Events.id("m1")))
            fail()
        } catch (e: HttpError) {
            assertEquals(422, e.status)
            assertEquals("balance", e.code)
            assertEquals("settle the balance to zero before leaving", e.message)
            assertTrue(e.permanent)
        }
    }

    @Test
    fun serverErrorsAndRateLimitsAreNotPermanent() = runTest {
        server.enqueue(MockResponse.Builder().code(500).body("""{"error": "server", "message": "something went wrong"}""").build())
        server.enqueue(MockResponse.Builder().code(429).body("""{"error": "rate_limited", "message": "too many tries"}""").build())
        for (expected in listOf(500, 429)) {
            try {
                api.ledgersRaw()
                fail()
            } catch (e: HttpError) {
                assertEquals(expected, e.status)
                assertFalse(e.permanent)
            }
        }
    }

    @Test
    fun noRateIsNull() = runTest {
        server.enqueue(MockResponse.Builder().code(404).body("""{"error": "not_found", "message": "no ECB rate for that pair"}""").build())
        assertNull(api.rate("XAU", "EUR", "2026-11-28"))
        val request = server.takeRequest()
        assertEquals("/api/rates", request.url.encodedPath)
        assertEquals("from=XAU&to=EUR&date=2026-11-28", request.url.encodedQuery)
    }

    @Test
    fun pairsAndSignsIn() = runTest {
        val body = """{"token": "t1", "user": {"id": "u1", "name": "Emulator test", "iban": null, "locale": null, "admin": false}}"""
        server.enqueue(MockResponse.Builder().code(200).body(body).build())
        server.enqueue(MockResponse.Builder().code(200).body(body).build())
        val anonymous = Api(server.url("/").toString(), null, OkHttpClient())
        assertEquals("t1", anonymous.pair("invite", "Pixel").token)
        assertEquals("""{"token":"invite","device_name":"Pixel"}""", server.takeRequest().body?.utf8())
        assertEquals("u1", anonymous.login("a@b.c", "secret12", "Pixel").user.id)
        val login = server.takeRequest()
        assertEquals("/api/login", login.url.encodedPath)
        assertNull(login.headers["Authorization"])
        // An alias or an email goes as `login`, and as `email` for servers before 0.5.
        assertEquals("""{"login":"a@b.c","email":"a@b.c","password":"secret12","device_name":"Pixel"}""", login.body?.utf8())
    }

    @Test
    fun setupSendsTheNamesAndPasswordAndReadsTheAccountBack() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200)
                .body("""{"id": "u1", "name": "Anna", "email": null, "alias": "anna", "has_password": true, "setup_required": false}""").build(),
        )
        val me = api.setup(SetupRequest(email = null, alias = "anna", password = "secret12"))
        assertEquals("anna", me.alias)
        assertFalse(me.setupRequired)
        val request = server.takeRequest()
        assertEquals("/api/me/setup", request.url.encodedPath)
        assertEquals("""{"email":null,"alias":"anna","password":"secret12"}""", request.body?.utf8())
    }

    @Test
    fun setupRequiredIsReadAndNotPermanent() = runTest {
        // From a 0.5 server: setup still to do. Older servers leave the field out, which means none.
        assertTrue(ApiJson.decodeFromString(Me.serializer(), """{"id": "u1", "has_password": false, "setup_required": true}""").setupRequired)
        assertFalse(ApiJson.decodeFromString(Me.serializer(), """{"id": "u1", "has_password": false}""").setupRequired)
        server.enqueue(MockResponse.Builder().code(403).body("""{"error": "setup_required", "message": "Finish setting up your account first"}""").build())
        try {
            api.ledgersRaw()
            fail()
        } catch (e: HttpError) {
            assertEquals("setup_required", e.code)
            // Queued events wait for setup instead of failing for good.
            assertFalse(e.permanent)
        }
    }

    @Test
    fun theAccountColourInEachState() = runTest {
        server.enqueue(
            MockResponse.Builder().code(200)
                .body("""{"mode": "seed", "accent": "1e88e5", "light": {"primary": "#0061a4"}, "dark": {"primary": "#9ecaff"}, "device": null, "extra": 1}""").build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("""{"mode": "default", "accent": null, "light": null, "dark": null, "device": null}""").build())
        server.enqueue(
            MockResponse.Builder().code(200)
                .body("""{"mode": "system", "accent": null, "light": {"primary": "#445566"}, "dark": {"primary": "#aabbcc"}, "device": {"id": "d1", "name": "Pixel 9", "current": true}}""").build(),
        )
        server.enqueue(
            MockResponse.Builder().code(200)
                .body("""{"mode": "system", "light": {"primary": "#445566"}, "dark": {"primary": "#aabbcc"}, "device": {"id": "d1", "name": "Pixel 9", "current": false}}""").build(),
        )

        val seed = api.setAccent("1e88e5")
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("/api/me/accent", put.url.encodedPath)
        assertEquals("""{"accent":"1e88e5"}""", put.body?.utf8())
        assertEquals("#0061a4", seed.light?.get("primary"))
        assertFalse(seed.system)

        val default = api.setAccent(null)
        assertEquals("""{"accent":null}""", server.takeRequest().body?.utf8())
        assertNull(default.light)

        val mine = api.setSystemColours(SystemColours(mapOf("primary" to "#445566"), mapOf("primary" to "#aabbcc")), select = true)
        val system = server.takeRequest()
        assertEquals("/api/me/accent/system", system.url.encodedPath)
        assertEquals("""{"light":{"primary":"#445566"},"dark":{"primary":"#aabbcc"},"select":true}""", system.body?.utf8())
        assertTrue(mine.fromThisPhone)

        // Another phone's system colours render here as they came.
        val theirs = api.colour()
        assertEquals("/api/me/accent", server.takeRequest().url.encodedPath)
        assertTrue(theirs.system)
        assertFalse(theirs.fromThisPhone)
        assertEquals("#aabbcc", theirs.dark?.get("primary"))
    }

    @Test
    fun phoneColoursAreSentQuietlyAndPickedAgainWithoutAWallpaper() = runTest {
        val seedShows = """{"mode": "seed", "accent": "d81b60", "light": {"primary": "#8f0045"}, "dark": {"primary": "#ffb0c8"},
            "device": null, "seed": "d81b60", "phone": {"id": "d1", "name": "Pixel 9", "current": true, "primary": "#445566"}}"""
        server.enqueue(MockResponse.Builder().code(200).body(seedShows).build())
        server.enqueue(
            MockResponse.Builder().code(200)
                .body("""{"mode": "system", "light": {"primary": "#445566"}, "dark": {"primary": "#aabbcc"}, "device": {"id": "d1", "name": "Pixel 9", "current": false}, "seed": "d81b60", "phone": {"id": "d1", "name": "Pixel 9", "current": false, "primary": "#445566"}}""")
                .build(),
        )
        server.enqueue(MockResponse.Builder().code(409).body("""{"error": "no_phone_colours", "message": "No phone has sent its colours yet."}""").build())

        val quiet = api.setSystemColours(SystemColours(mapOf("primary" to "#445566"), mapOf("primary" to "#aabbcc")), select = false)
        assertEquals("""{"light":{"primary":"#445566"},"dark":{"primary":"#aabbcc"},"select":false}""", server.takeRequest().body?.utf8())
        assertFalse(quiet.system)
        assertEquals("d81b60", quiet.seed)
        assertEquals(ColourSource("d1", "Pixel 9", current = true, primary = "#445566"), quiet.phone)

        val back = api.selectSystemColours()
        val put = server.takeRequest()
        assertEquals("PUT", put.method)
        assertEquals("/api/me/accent", put.url.encodedPath)
        assertEquals("""{"mode":"system"}""", put.body?.utf8())
        assertTrue(back.system)
        assertFalse(back.fromThisPhone)

        try {
            api.selectSystemColours()
            fail()
        } catch (e: HttpError) {
            assertEquals("no_phone_colours", e.code)
        }
    }

    @Test
    fun renamesADevice() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"id": "d1", "name": "Kitchen tablet", "current": false}""").build())
        api.renameDevice("d1", "Kitchen tablet")
        val request = server.takeRequest()
        assertEquals("PATCH", request.method)
        assertEquals("/api/me/devices/d1", request.url.encodedPath)
        assertEquals("""{"name":"Kitchen tablet"}""", request.body?.utf8())
    }

    @Test
    fun groupCalls() = runTest {
        server.enqueue(MockResponse.Builder().code(201).body("""{"id": "g1", "name": "Family", "users": []}""").build())
        repeat(4) { server.enqueue(MockResponse.Builder().code(200).body("""{"ok": true}""").build()) }
        assertEquals("g1", api.createGroup("Family").id)
        assertEquals("""{"name":"Family"}""", server.takeRequest().body?.utf8())
        api.renameGroup("g1", "Kin")
        assertEquals("/api/admin/groups/g1", server.takeRequest().url.encodedPath)
        api.addToGroup("g1", "u2")
        val add = server.takeRequest()
        assertEquals("/api/admin/groups/g1/users", add.url.encodedPath)
        assertEquals("""{"user":"u2"}""", add.body?.utf8())
        api.removeFromGroup("g1", "u2")
        val remove = server.takeRequest()
        assertEquals("DELETE", remove.method)
        assertEquals("/api/admin/groups/g1/users/u2", remove.url.encodedPath)
        api.deleteGroup("g1")
        assertEquals("DELETE", server.takeRequest().method)
    }

    @Test
    fun adminCalls() = runTest {
        server.enqueue(
            MockResponse.Builder().code(201)
                .body("""{"user": {"id": "u9", "name": "Dana", "admin": false}, "invite_url": "https://s.test/invite/abc"}""").build(),
        )
        server.enqueue(MockResponse.Builder().code(200).body("""{"reset_url": "https://s.test/reset/xyz"}""").build())
        server.enqueue(MockResponse.Builder().code(200).body("""{"invite_url": "https://s.test/invite/def"}""").build())
        server.enqueue(MockResponse.Builder().code(200).body("""{"id": "u9"}""").build())
        server.enqueue(MockResponse.Builder().code(200).body("""{"ok": true}""").build())

        val made = api.createUser("Dana", null, admin = false)
        assertEquals("https://s.test/invite/abc", made.inviteUrl)
        // No email field at all when there is none.
        assertEquals("""{"name":"Dana","admin":false}""", server.takeRequest().body?.utf8())
        assertEquals("https://s.test/reset/xyz", api.userReset("u9"))
        assertEquals("/api/admin/users/u9/reset", server.takeRequest().url.encodedPath)
        assertEquals("https://s.test/invite/def", api.userInvite("u9"))
        assertEquals("/api/admin/users/u9/invite", server.takeRequest().url.encodedPath)
        api.updateUser("u9", buildJsonObject { put("disabled", JsonPrimitive(true)) })
        val update = server.takeRequest()
        assertEquals("POST", update.method)
        assertEquals("""{"disabled":true}""", update.body?.utf8())
        api.adminRevokeDevice("d1")
        val revoke = server.takeRequest()
        assertEquals("DELETE", revoke.method)
        assertEquals("/api/admin/devices/d1", revoke.url.encodedPath)
    }

    @Test
    fun readsWhoseLinkItIsWithoutUsingIt() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"name": "Anna", "invited_by": "Stan", "joined": false}""").build())
        server.enqueue(MockResponse.Builder().code(200).body("""{"name": "Anna", "invited_by": null, "joined": true}""").build())
        server.enqueue(MockResponse.Builder().code(404).body("""{"error": "invalid_invite", "message": "this pairing link was used or has expired"}""").build())
        val anonymous = Api(server.url("/").toString(), null, OkHttpClient())

        assertEquals(InviteInfo("Anna", "Stan", joined = false), anonymous.inviteInfo("tok-1"))
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("/api/invite/tok-1", request.url.encodedPath)
        assertNull(request.headers["Authorization"])

        // A device link: nobody invited them, they joined already.
        val device = anonymous.inviteInfo("tok-2")
        assertTrue(device.joined)
        assertNull(device.invitedBy)
        server.takeRequest()

        try {
            anonymous.inviteInfo("gone")
            fail()
        } catch (e: HttpError) {
            assertEquals(404, e.status)
            assertEquals("invalid_invite", e.code)
        }
    }

    @Test
    fun cancelsAnInvite() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"ok": true}""").build())
        api.cancelUserInvite("u9")
        val request = server.takeRequest()
        assertEquals("DELETE", request.method)
        assertEquals("/api/admin/users/u9/invite", request.url.encodedPath)
        assertEquals("Bearer device-token", request.headers["Authorization"])
    }

    @Test
    fun readsEachAccountsStatusAndPendingInvite() {
        val json = """[
            {"id": "u2", "name": "Anna", "has_password": false, "disabled": false, "status": "invited", "last_seen_at": null,
             "invite": {"url": "https://s.test/invite/abc", "created_at": "2026-11-28T09:00:00.000Z", "invited_by": "Stan"}, "devices": [], "groups": []},
            {"id": "u3", "name": "Cleo", "has_password": false, "status": "invited", "invite": {"url": "https://s.test/invite/cli", "created_at": "2026-11-20T09:00:00.000Z", "invited_by": null}},
            {"id": "u1", "name": "Stan", "has_password": true, "status": "joined", "last_seen_at": "2026-11-29T10:00:00.000Z", "invite": null},
            {"id": "u4", "name": "Old", "status": "disabled", "disabled": true}
        ]"""
        val users = ApiJson.decodeFromString(ListSerializer(AdminUser.serializer()), json)
        assertEquals(listOf("invited", "invited", "joined", "disabled"), users.map { it.status })
        assertEquals(PendingInvite("https://s.test/invite/abc", "2026-11-28T09:00:00.000Z", "Stan"), users[0].invite)
        assertNull(users[1].invite?.invitedBy)
        assertNull(users[0].lastSeenAt)
        assertEquals("2026-11-29T10:00:00.000Z", users[2].lastSeenAt)
        assertNull(users[2].invite)
        assertTrue(users[3].disabled)
    }

    @Test
    fun readsTheAdminUserList() {
        val json = """[{"id": "u1", "name": "Stan", "email": "s@x.nl", "admin": true, "disabled": false,
            "devices": [{"id": "d1", "user_id": "u1", "name": "Pixel", "created_at": "2026-11-01T10:00:00Z", "accent": "1e88e5"}],
            "groups": [{"id": "g1", "name": "Family"}]}]"""
        val users = ApiJson.decodeFromString(ListSerializer(AdminUser.serializer()), json)
        assertEquals("Pixel", users.single().devices.single().name)
        assertEquals(listOf(GroupRef("g1", "Family")), users.single().groups)
        assertTrue(users.single().admin)
    }

    @Test
    fun redeemsAResetLink() = runTest {
        server.enqueue(MockResponse.Builder().code(200).body("""{"token": "t2", "user": {"id": "u1", "name": "Pia"}}""").build())
        val anonymous = Api(server.url("/").toString(), null, OkHttpClient())
        assertEquals("t2", anonymous.reset("tok", "new-password", "Pixel").token)
        val request = server.takeRequest()
        assertEquals("/api/reset", request.url.encodedPath)
        assertEquals("""{"token":"tok","password":"new-password","device_name":"Pixel"}""", request.body?.utf8())
    }
}
