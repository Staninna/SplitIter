package nl.staninna.splititer.data

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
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
    }
}
