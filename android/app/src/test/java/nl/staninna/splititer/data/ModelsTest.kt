package nl.staninna.splititer.data

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The JSON from SPEC.md and from the server's present.ts, read the way the app reads it. */
class ModelsTest {
    @Test
    fun readsTheSpecEntryExample() {
        val json = """
            {"kind": "expense", "title": "Dinner", "date": "2026-11-28", "currency": "EUR", "amount": 4500, "rate": null,
             "payers": [{"member": "m1", "amount": 4500}],
             "split": {"mode": "equal", "parts": [{"member": "m1", "value": 1}, {"member": "m2", "value": 1}]},
             "category": "eating_out", "note": null, "photo": null, "rule": null, "occurrence": null}
        """
        val entry = ApiJson.decodeFromString(Entry.serializer(), json)
        assertEquals("expense", entry.kind)
        assertEquals(4500L, entry.amount)
        assertEquals(listOf(Payer("m1", 4500)), entry.payers)
        assertEquals("equal", entry.split.mode)
        assertEquals(2, entry.split.parts.size)
        assertEquals("eating_out", entry.category)
        assertNull(entry.rate)
    }

    @Test
    fun readsALedgerStateAsTheServerSendsIt() {
        val json = """
            {"id": "l1", "kind": "group", "name": "Ski trip", "raw_name": "Ski trip", "currency": "EUR", "archived": false, "seq": 42,
             "me": "m1",
             "members": [{"id": "m1", "name": "Stan", "user": "u1", "guest": false, "left": false, "balance": 1250, "iban": "NL91ABNA0417164300"},
                         {"id": "m2", "name": "Bob", "user": null, "guest": true, "left": false, "balance": -1250, "iban": null}],
             "entries": [{"id": "e1", "version": 2, "kind": "expense", "title": "Dinner", "raw_title": "Dinner", "date": "2026-11-28",
                          "currency": "EUR", "amount": 4500, "rate": null, "payers": [{"member": "m1", "amount": 4500}],
                          "split": {"mode": "equal", "parts": [{"member": "m1", "value": 1}, {"member": "m2", "value": 1}]},
                          "category": "eating_out", "note": null, "photo": null, "rule": null, "occurrence": null,
                          "converted": 4500, "effects": [{"member": "m1", "amount": 2250}, {"member": "m2", "amount": -2250}],
                          "voided": false, "created_by": "Stan", "created_at": "2026-11-28T18:00:00.000Z",
                          "updated_by": "Anna", "updated_at": "2026-11-28T19:00:00.000Z"}],
             "settle": [{"from": "m2", "to": "m1", "amount": 1250}],
             "rules": [{"id": "r1", "mode": "confirm", "every": "month", "interval": 1, "start": "2026-11-01", "end": null,
                        "template": {"kind": "expense", "title": "Rent", "currency": "EUR", "amount": 120000, "rate": null,
                                     "payers": [{"member": "m1", "amount": 120000}],
                                     "split": {"mode": "equal", "parts": [{"member": "m1", "value": 1}]},
                                     "category": "bills", "note": null, "photo": null},
                        "stopped": false, "next": "2026-12-01"}],
             "due": [{"rule": "r1", "occurrence": "2026-12-01", "title": "Rent", "amount": 120000, "currency": "EUR"}],
             "categories": [{"id": "groceries", "name": "Groceries", "emoji": "🛒", "builtin": true, "removed": false},
                            {"id": "k1", "name": "Taxi", "emoji": "🚕", "builtin": false, "removed": true}],
             "delete_request": {"id": "q1", "by": "m2", "at": "2026-11-28T20:00:00.000Z", "agreed": ["m2"], "waiting": ["m1"]},
             "activity": [{"seq": 42, "at": "2026-11-28T19:00:00.000Z", "author": "Anna", "type": "entry.revised", "text": "Anna changed Dinner"}]}
        """
        val state = ApiJson.decodeFromString(LedgerState.serializer(), json)
        assertEquals("Ski trip", state.name)
        assertEquals("m1", state.me)
        assertEquals(1250L, state.member("m1")?.balance)
        assertTrue(state.member("m2")!!.guest)
        val entry = state.entries.single()
        assertEquals(2, entry.version)
        assertEquals(2250L, entry.effects.first { it.member == "m1" }.amount)
        assertEquals(Settle("m2", "m1", 1250), state.settle.single())
        val rule = state.rules.single()
        assertEquals("", rule.template.date)
        assertEquals("2026-12-01", rule.next)
        assertEquals("EUR", state.due.single().currency)
        assertEquals("🛒", state.category("groceries")?.emoji)
        assertFalse(state.category("groceries")!!.removed)
        // A removed category stays, so entries that have it keep its name.
        assertTrue(state.category("k1")!!.removed)
        assertEquals(DeleteRequest("q1", "m2", "2026-11-28T20:00:00.000Z", listOf("m2"), listOf("m1")), state.deleteRequest)
        assertEquals("Anna changed Dinner", state.activity.single().text)
    }

    @Test
    fun aLedgerWithoutARequestOrOlderServerReadsNone() {
        val state = ApiJson.decodeFromString(LedgerState.serializer(), """{"id": "l1", "categories": [{"id": "x", "name": "X", "emoji": "x"}]}""")
        assertNull(state.deleteRequest)
        assertFalse(state.categories.single().removed)
    }

    @Test
    fun theLedgerListCountsMembers() {
        val json = """[{"id": "l1", "kind": "direct", "name": "Bob", "currency": "EUR", "archived": false, "balance": -300,
                        "seq": 7, "members": 2, "updated_at": "2026-11-28T19:00:00.000Z"}]"""
        val list = ApiJson.decodeFromString(ListSerializer(LedgerSummary.serializer()), json)
        assertEquals(2, list.single().members)
        assertEquals(-300L, list.single().balance)
    }

    @Test
    fun readsPeopleChangesStatsAndHistory() {
        val people = ApiJson.decodeFromString(
            ListSerializer(Person.serializer()),
            """[{"key": "u:u2", "name": "Bob", "user": "u2", "totals": [{"currency": "EUR", "amount": 1200}]}]""",
        )
        assertEquals(1200L, people.single().totals.single().amount)

        val changes = ApiJson.decodeFromString(
            Changes.serializer(),
            """{"seq": 50, "items": [{"seq": 49, "ledger": "l1", "ledger_name": "Ski trip", "type": "entry.created",
                "author": "Anna", "title": "Dinner", "amount": 4500, "currency": "EUR"},
                {"seq": 50, "ledger": "l1", "ledger_name": "Ski trip", "type": "member.added", "author": "Anna",
                "title": null, "amount": null, "currency": null}]}""",
        )
        assertEquals(50L, changes.seq)
        assertNull(changes.items[1].amount)

        val stats = ApiJson.decodeFromString(
            Stats.serializer(),
            """{"currency": "EUR", "total": 4500, "by_category": [{"category": "eating_out", "name": "Eating out", "emoji": "🍽️", "amount": 4500}],
                "by_member": [{"member": "m1", "name": "Stan", "paid": 4500, "share": 2250}], "by_month": [{"month": "2026-11", "amount": 4500}]}""",
        )
        assertEquals(2250L, stats.byMember.single().share)
        assertEquals("2026-11", stats.byMonth.single().month)

        val history = ApiJson.decodeFromString(
            EntryHistory.serializer(),
            """{"id": "e1", "voided": false, "versions": [{"kind": "expense", "title": "Dinner", "date": "2026-11-28", "currency": "EUR",
                "amount": 4500, "rate": null, "payers": [], "split": {"mode": "equal", "parts": []}, "category": null, "note": null,
                "photo": null, "rule": null, "occurrence": null, "version": 1, "by": "Stan", "at": "2026-11-28T18:00:00.000Z",
                "converted": 4500}]}""",
        )
        assertEquals("Stan", history.versions.single().by)
    }

    @Test
    fun readsARateWithOrWithoutQuotes() {
        assertEquals("0.92131", ApiJson.decodeFromString(RateResponse.serializer(), """{"rate": "0.92131", "date": "2026-11-27", "source": "ECB"}""").rate)
        assertEquals("1.08", ApiJson.decodeFromString(RateResponse.serializer(), """{"rate": 1.08}""").rate)
    }

    @Test
    fun skipsFieldsItDoesNotKnow() {
        val me = ApiJson.decodeFromString(Me.serializer(), """{"id": "u1", "name": "Stan", "iban": null, "locale": "nl", "admin": true,
            "email": "stan@example.org", "has_password": true, "new_field": [1, 2]}""")
        assertEquals("nl", me.locale)
        assertTrue(me.hasPassword)
    }

    @Test
    fun writesAnEntryEventWithItsIdAndExplicitNulls() {
        val entry = Entry(
            kind = "payment", title = "", date = "2026-11-29", currency = "EUR", amount = 1250,
            payers = listOf(Payer("m2", 1250)), split = Split("exact", listOf(SplitPart("m1", 1250))),
        )
        val data = Events.entry("e9", entry)
        assertEquals("e9", data["id"]!!.jsonPrimitive.content)
        assertEquals(1250L, data["amount"]!!.jsonPrimitive.long)
        assertEquals(JsonNull, data["rate"])
        assertEquals(JsonNull, data["category"])
        assertEquals("exact", data["split"]!!.jsonObject["mode"]!!.jsonPrimitive.content)
        assertEquals(1250, data["split"]!!.jsonObject["parts"]!!.jsonArray[0].jsonObject["value"]!!.jsonPrimitive.int)
        // And the queue can read it back to show it as not synced yet.
        val queued = QueuedEvent(ledgerId = "l1", eventId = "x", type = Events.ENTRY_CREATED, data = data.toString(), createdAt = 0)
        assertEquals(entry, Events.queuedEntry(queued))
    }

    @Test
    fun aRuleTemplateHasNoDate() {
        val data = Events.rule("r1", "auto", "month", 1, "2026-12-01", null, Entry(title = "Rent", date = "2026-12-01", amount = 100))
        assertFalse("date" in data["template"]!!.jsonObject)
        assertEquals("2026-12-01", data["start"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, data["end"])
    }

    @Test
    fun theNewEventsCarryWhatTheServerAsks() {
        assertEquals("""{"id":"k1","name":"Cabs","emoji":"🚖"}""", Events.categoryAdded("k1", "Cabs", "🚖").toString())
        assertEquals("""{"id":"q1"}""", Events.id("q1").toString())
        assertEquals("category.updated", Events.CATEGORY_UPDATED)
        assertEquals("category.removed", Events.CATEGORY_REMOVED)
        assertEquals(
            listOf("ledger.delete_requested", "ledger.delete_confirmed", "ledger.delete_declined", "ledger.delete_cancelled"),
            listOf(Events.LEDGER_DELETE_REQUESTED, Events.LEDGER_DELETE_CONFIRMED, Events.LEDGER_DELETE_DECLINED, Events.LEDGER_DELETE_CANCELLED),
        )
    }

    @Test
    fun aDirectLedgerHasNoName() {
        val data = Events.ledgerCreated("direct", "ignored", "EUR", listOf(NewMember("a", "Stan", "u1"), NewMember("b", "Bob", "u2")))
        assertEquals("", data["name"]!!.jsonPrimitive.content)
        // Every member is an account.
        assertEquals("u2", data["members"]!!.jsonArray[1].jsonObject["user"]!!.jsonPrimitive.content)
    }
}
