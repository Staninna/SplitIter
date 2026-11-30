package nl.staninna.splititer.data

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import nl.staninna.splititer.ui.ledger.PayCard
import nl.staninna.splititer.ui.ledger.payCards
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Paying back as the server sends it (present.ts) and the events the app posts for it. */
class PayBackTest {
    private val json = """
        {"id": "l1", "kind": "group", "name": "Trip", "currency": "EUR", "me": "m1",
         "members": [{"id": "m1", "name": "Stan"}, {"id": "m2", "name": "Bob"}, {"id": "m3", "name": "Cleo"}, {"id": "m4", "name": "Dee"}],
         "entries": [
           {"id": "p1", "kind": "payment", "amount": 500, "payers": [{"member": "m2", "amount": 500}],
            "split": {"mode": "exact", "parts": [{"member": "m1", "value": 500}]}, "waiting": true, "waiting_since": "2026-11-28T10:00:00Z", "request": null, "not_received": null},
           {"id": "p2", "kind": "payment", "amount": 700, "payers": [{"member": "m3", "amount": 700}],
            "split": {"mode": "exact", "parts": [{"member": "m4", "value": 700}]}, "waiting": true},
           {"id": "p3", "kind": "payment", "amount": 900, "payers": [{"member": "m1", "amount": 900}],
            "split": {"mode": "exact", "parts": [{"member": "m4", "value": 900}]}, "voided": true, "not_received": {"at": "2026-11-28T11:00:00Z", "message": "Not yet"}}
         ],
         "settle": [{"from": "m2", "to": "m1", "amount": 1250, "requested": 1500}],
         "requests": [
           {"id": "r1", "from": "m2", "to": "m1", "amount": 1500, "at": "2026-11-27T09:00:00Z", "status": "open",
            "link": "https://tikkie.me/pay/x", "link_at": "2026-11-27T09:00:00Z", "link_site": {"key": "tikkie", "name": "Tikkie"},
            "payment": null, "not_received": {"at": "2026-11-28T11:00:00Z", "message": "Nothing yet"}},
           {"id": "r2", "from": "m3", "to": "m4", "amount": 100, "status": "open"},
           {"id": "r3", "from": "m1", "to": "m4", "amount": 200, "status": "waiting", "payment": "p9"}
         ]}
    """

    @Test
    fun readsRequestsAndWaitingRepayments() {
        val state = ApiJson.decodeFromString(LedgerState.serializer(), json)
        val r = state.requests.first()
        assertEquals(PaySite("tikkie", "Tikkie"), r.linkSite)
        assertEquals("Nothing yet", r.notReceived?.message)
        assertEquals(1500L, state.settle.single().requested)
        assertTrue(state.entries[0].waiting)
        assertEquals("Not yet", state.entries[2].notReceived?.message)
        // A server from before 0.5 sends none of it.
        val old = ApiJson.decodeFromString(LedgerState.serializer(), """{"id": "l1", "settle": [{"from": "a", "to": "b", "amount": 5}]}""")
        assertTrue(old.requests.isEmpty())
        assertEquals(0L, old.settle.single().requested)
    }

    @Test
    fun theCardsAreOnlyThoseOfTheReader() {
        val state = ApiJson.decodeFromString(LedgerState.serializer(), json)
        // r1: I asked Bob; r2 is between others; r3 waits, so its repayment's card would show
        // instead; p1 waits for me; p2 is between others; p3 is gone.
        assertEquals(listOf("req:r1", "wait:p1"), payCards(state).map { it.key })
        assertTrue(payCards(state)[0] is PayCard.Open)
        assertTrue(payCards(state.copy(me = null)).isEmpty())
    }

    @Test
    fun theEventsCarryWhatTheServerAsks() {
        val ask = Events.paymentRequested("r1", "m2", 1500, null)
        assertEquals("m2", ask["from"]!!.jsonPrimitive.content)
        assertEquals(1500L, ask["amount"]!!.jsonPrimitive.long)
        assertEquals(JsonNull, ask["link"])
        assertEquals("https://bunq.me/x", Events.paymentRequested("r1", "m2", 1, "https://bunq.me/x")["link"]!!.jsonPrimitive.content)
        assertEquals("""{"id":"r1","link":"https://tikkie.me/y"}""", Events.linkSet("r1", "https://tikkie.me/y").toString())
        assertEquals(JsonNull, Events.disputed("p1", "  ")["message"])
        assertEquals("Not here", Events.disputed("p1", " Not here ")["message"]!!.jsonPrimitive.content)
        // Paying a request names it; an ordinary repayment doesn't.
        val payment = Events.payment("m2", "m1", 1500, "EUR", "2026-11-28")
        assertEquals("r1", Events.entry("e1", payment, request = "r1")["request"]!!.jsonPrimitive.content)
        assertFalse("request" in Events.entry("e1", payment))
        assertEquals("payment", payment.kind)
        assertEquals(listOf(SplitPart("m1", 1500)), payment.split.parts)
        assertNull(payment.rate)
    }
}
