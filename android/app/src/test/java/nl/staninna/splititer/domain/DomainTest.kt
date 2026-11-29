package nl.staninna.splititer.domain

import nl.staninna.splititer.data.Entry
import nl.staninna.splititer.data.Payer
import nl.staninna.splititer.data.Split
import nl.staninna.splititer.data.SplitPart
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class InviteTest {
    @Test
    fun readsThePairingLink() {
        assertEquals(Invite("https://splititer.stn.gg", "abc_DEF-123"), parseInvite("https://splititer.stn.gg/invite/abc_DEF-123"))
        assertEquals(Invite("http://10.0.2.2:8787", "tok"), parseInvite("http://10.0.2.2:8787/invite/tok/"))
    }

    @Test
    fun findsTheLinkInAChatMessage() {
        assertEquals(
            Invite("https://splititer.stn.gg", "tok"),
            parseInvite("Hoi! Hier is je link: https://SplitIter.stn.gg/invite/tok. Tot zo"),
        )
    }

    @Test
    fun readsAResetLink() {
        assertEquals(Invite("https://splititer.stn.gg", "r3set", reset = true), parseInvite("Here: https://splititer.stn.gg/reset/r3set"))
        assertEquals(false, parseInvite("https://splititer.stn.gg/invite/tok")?.reset)
        assertNull(parseInvite("https://splititer.stn.gg/reset/"))
    }

    @Test
    fun refusesOtherLinks() {
        assertNull(parseInvite(""))
        assertNull(parseInvite("splititer.stn.gg/invite/tok"))
        assertNull(parseInvite("https://splititer.stn.gg/ledger/tok"))
        assertNull(parseInvite("https://splititer.stn.gg/invite/"))
        assertNull(parseInvite("ftp://splititer.stn.gg/invite/tok"))
    }

    @Test
    fun normalisesATypedServer() {
        assertEquals("https://splititer.stn.gg", normalizeServer("splititer.stn.gg"))
        assertEquals("https://splititer.stn.gg", normalizeServer(" https://SplitIter.stn.gg/ "))
        assertEquals("https://splititer.stn.gg", normalizeServer("https://splititer.stn.gg/some/page"))
        assertEquals("http://10.0.2.2:8787", normalizeServer("http://10.0.2.2:8787"))
        assertNull(normalizeServer(""))
        assertNull(normalizeServer("not a server"))
        assertNull(normalizeServer("ftp://example.org"))
    }
}

class EpcTest {
    @Test
    fun buildsTheGirocodePayload() {
        assertEquals(
            "BCD\n002\n1\nSCT\n\nBob de Vries\nNL91ABNA0417164300\nEUR12.50\n\n\nSplitIter: Ski trip",
            epcPayload("Bob de Vries", "NL91 ABNA 0417 1643 00", 1250, "SplitIter: Ski trip"),
        )
    }

    @Test
    fun refusesWhatABankCannotPay() {
        assertNull(epcPayload("Bob", "NL91ABNA0417164300", 0, ""))
        assertNull(epcPayload("Bob", "NL91", 100, ""))
        assertNull(epcPayload("Bob", "NL91ABNA0417164300", 100_000_000_000, ""))
    }

    @Test
    fun printsIbansInGroupsOfFour() {
        assertEquals("NL91 ABNA 0417 1643 00", prettyIban("nl91abna0417164300"))
    }
}

class EntryFormTest {
    private val base = EntryForm(title = "Dinner", amount = "45,00", currency = "EUR", date = "2026-11-28", payers = listOf("m1"), participants = listOf("m1", "m2"))

    @Test
    fun anEqualSplitWithOnePayer() {
        val (entry, errors) = base.build("EUR")
        assertTrue(errors.isEmpty())
        assertEquals(4500L, entry!!.amount)
        assertEquals(listOf(Payer("m1", 4500)), entry.payers)
        assertEquals(Split("equal", listOf(SplitPart("m1", 1), SplitPart("m2", 1))), entry.split)
        assertNull(entry.rate)
    }

    @Test
    fun sharesDefaultToOne() {
        val (entry, _) = base.copy(splitMode = "shares", shares = mapOf("m1" to "2")).build("EUR")
        assertEquals(Split("shares", listOf(SplitPart("m1", 2), SplitPart("m2", 1))), entry!!.split)
    }

    @Test
    fun exactAmountsMustAddUp() {
        val wrong = base.copy(splitMode = "exact", exact = mapOf("m1" to "40", "m2" to "4"))
        assertEquals(listOf(FormError.EXACT_SUM), wrong.build("EUR").second)
        assertEquals(100L, wrong.exactRemaining())
        val right = wrong.copy(exact = mapOf("m1" to "40", "m2" to "5"))
        assertEquals(Split("exact", listOf(SplitPart("m1", 4000), SplitPart("m2", 500))), right.build("EUR").first!!.split)
    }

    @Test
    fun severalPayersMustAddUp() {
        val form = base.copy(payers = listOf("m1", "m2"), payerAmounts = mapOf("m1" to "30", "m2" to "10"))
        assertEquals(listOf(FormError.PAYER_SUM), form.build("EUR").second)
        val ok = form.copy(payerAmounts = mapOf("m1" to "30", "m2" to "15")).build("EUR").first!!
        assertEquals(listOf(Payer("m1", 3000), Payer("m2", 1500)), ok.payers)
    }

    @Test
    fun anotherCurrencyNeedsARate() {
        val usd = base.copy(currency = "USD", amount = "10")
        assertEquals(listOf(FormError.RATE), usd.build("EUR").second)
        assertEquals("0.92", usd.copy(rate = "0,92").build("EUR").first!!.rate)
        assertEquals(listOf(FormError.RATE), usd.copy(rate = "0").build("EUR").second)
    }

    @Test
    fun aTransferHasOneGiverAndOneReceiverOfTheFullAmount() {
        val form = EntryForm(kind = "transfer", amount = "20", currency = "EUR", date = "2026-11-28", from = "m1", to = "m2")
        val entry = form.build("EUR").first!!
        assertEquals(listOf(Payer("m1", 2000)), entry.payers)
        assertEquals(Split("exact", listOf(SplitPart("m2", 2000))), entry.split)
        assertNull(entry.category)
        assertEquals(listOf(FormError.SAME_FROM_TO), form.copy(to = "m1").build("EUR").second)
    }

    @Test
    fun saysWhatIsMissing() {
        val errors = EntryForm(date = "2026-11-28").build("EUR").second
        assertTrue(FormError.TITLE in errors)
        assertTrue(FormError.AMOUNT in errors)
        assertTrue(FormError.PAYERS in errors)
        assertTrue(FormError.PARTICIPANTS in errors)
    }

    @Test
    fun anExistingEntryComesBackAsTheSameForm() {
        val entry = Entry(
            kind = "expense", title = "Hotel", date = "2026-11-20", currency = "EUR", amount = 12345,
            payers = listOf(Payer("m1", 10000), Payer("m2", 2345)),
            split = Split("shares", listOf(SplitPart("m1", 2), SplitPart("m2", 1))), category = "stay",
        )
        val form = EntryForm.of(entry, Locale.forLanguageTag("nl-NL"))
        assertEquals("123,45", form.amount)
        assertEquals("23,45", form.payerAmounts["m2"])
        assertEquals(entry, form.build("EUR").first)
    }
}
