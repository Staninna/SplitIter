package nl.staninna.splititer.domain

import nl.staninna.splititer.data.Entry
import nl.staninna.splititer.data.Payer
import nl.staninna.splititer.data.Split
import nl.staninna.splititer.data.SplitPart

/** Why an entry form can't be saved yet. */
enum class FormError {
    TITLE, AMOUNT, RATE, PAYERS, PAYER_AMOUNTS, PAYER_SUM, FROM_TO, SAME_FROM_TO, PARTICIPANTS, SHARES, EXACT_AMOUNTS, EXACT_SUM,
}

/**
 * The entry editor's fields as typed. [build] turns them into the [Entry] the server expects, or
 * says what is missing. It only checks that the typed parts add up; the server splits the money.
 */
data class EntryForm(
    val kind: String = "expense",
    val title: String = "",
    val amount: String = "",
    val currency: String = "EUR",
    val rate: String = "",
    val date: String = "",
    /** Expense payers or income receivers, in member order. */
    val payers: List<String> = emptyList(),
    /** What each payer paid, typed, when there is more than one. */
    val payerAmounts: Map<String, String> = emptyMap(),
    /** Transfer and payment: who gave and who got it. */
    val from: String? = null,
    val to: String? = null,
    val splitMode: String = "equal",
    val participants: List<String> = emptyList(),
    val shares: Map<String, String> = emptyMap(),
    val exact: Map<String, String> = emptyMap(),
    val category: String? = null,
    val note: String = "",
    val photo: String? = null,
) {
    val isTransfer: Boolean get() = kind == "transfer" || kind == "payment"

    fun amountMinor(): Long? = Money.parse(amount, currency)?.takeIf { it > 0 }

    /** "0.9213" from "0,9213"; null when it isn't a positive decimal the server takes. */
    fun rateValue(): String? {
        val r = rate.trim().replace(',', '.')
        if (!Regex("""^\d{1,12}(\.\d{1,12})?$""").matches(r)) return null
        if (r.toBigDecimalOrNull()?.signum() != 1) return null
        return r
    }

    /** Amount still to assign over the payers, for the hint under the fields. */
    fun payerRemaining(): Long? {
        val total = amountMinor() ?: return null
        return total - payers.sumOf { Money.parse(payerAmounts[it].orEmpty(), currency) ?: 0 }
    }

    fun exactRemaining(): Long? {
        val total = amountMinor() ?: return null
        return total - participants.sumOf { Money.parse(exact[it].orEmpty(), currency) ?: 0 }
    }

    fun build(ledgerCurrency: String): Pair<Entry?, List<FormError>> {
        val errors = mutableListOf<FormError>()
        if (!isTransfer && title.isBlank()) errors += FormError.TITLE
        val total = amountMinor()
        if (total == null) errors += FormError.AMOUNT
        val rateText = if (currency != ledgerCurrency) rateValue().also { if (it == null) errors += FormError.RATE } else null

        var payerList = emptyList<Payer>()
        var split = Split()
        if (isTransfer) {
            when {
                from == null || to == null -> errors += FormError.FROM_TO
                from == to -> errors += FormError.SAME_FROM_TO
                total != null -> {
                    payerList = listOf(Payer(from, total))
                    split = Split("exact", listOf(SplitPart(to, total)))
                }
            }
        } else {
            when {
                payers.isEmpty() -> errors += FormError.PAYERS
                payers.size == 1 -> if (total != null) payerList = listOf(Payer(payers[0], total))
                else -> {
                    val amounts = payers.map { it to Money.parse(payerAmounts[it].orEmpty(), currency) }
                    if (amounts.any { (_, a) -> a == null || a <= 0 }) errors += FormError.PAYER_AMOUNTS
                    else if (total != null && amounts.sumOf { it.second!! } != total) errors += FormError.PAYER_SUM
                    else payerList = amounts.map { (m, a) -> Payer(m, a!!) }
                }
            }
            if (participants.isEmpty()) {
                errors += FormError.PARTICIPANTS
            } else {
                when (splitMode) {
                    "shares" -> {
                        // A participant without a typed weight has one share, as the field shows.
                        val weights = participants.map { it to (shares[it] ?: "1").trim().toLongOrNull() }
                        if (weights.any { (_, w) -> w == null || w !in 1..1_000_000 }) errors += FormError.SHARES
                        else split = Split("shares", weights.map { (m, w) -> SplitPart(m, w!!) })
                    }
                    "exact" -> {
                        val amounts = participants.map { it to Money.parse(exact[it].orEmpty(), currency) }
                        if (amounts.any { (_, a) -> a == null }) errors += FormError.EXACT_AMOUNTS
                        else if (total != null && amounts.sumOf { it.second!! } != total) errors += FormError.EXACT_SUM
                        else split = Split("exact", amounts.map { (m, a) -> SplitPart(m, a!!) })
                    }
                    else -> split = Split("equal", participants.map { SplitPart(it, 1) })
                }
            }
        }
        if (errors.isNotEmpty() || total == null) return null to errors
        return Entry(
            kind = kind,
            title = title.trim(),
            date = date,
            currency = currency,
            amount = total,
            rate = rateText,
            payers = payerList,
            split = split,
            category = if (isTransfer) null else category,
            note = note.trim().ifBlank { null },
            photo = photo,
        ) to emptyList()
    }

    companion object {
        /** The form for an existing entry or rule template, amounts as this phone types them. */
        fun of(entry: Entry, locale: java.util.Locale = java.util.Locale.getDefault()): EntryForm {
            val transfer = entry.kind == "transfer" || entry.kind == "payment"
            val input = { minor: Long -> Money.toInput(minor, entry.currency, locale) }
            return EntryForm(
                kind = entry.kind,
                title = entry.title,
                amount = input(entry.amount),
                currency = entry.currency,
                rate = entry.rate.orEmpty(),
                date = entry.date,
                payers = if (transfer) emptyList() else entry.payers.map { it.member },
                payerAmounts = if (entry.payers.size > 1) entry.payers.associate { it.member to input(it.amount) } else emptyMap(),
                from = if (transfer) entry.payers.firstOrNull()?.member else null,
                to = if (transfer) entry.split.parts.firstOrNull()?.member else null,
                splitMode = if (transfer) "equal" else entry.split.mode,
                participants = if (transfer) emptyList() else entry.split.parts.map { it.member },
                shares = if (entry.split.mode == "shares") entry.split.parts.associate { it.member to it.value.toString() } else emptyMap(),
                exact = if (entry.split.mode == "exact" && !transfer) entry.split.parts.associate { it.member to input(it.value) } else emptyMap(),
                category = entry.category,
                note = entry.note.orEmpty(),
                photo = entry.photo,
            )
        }
    }
}
