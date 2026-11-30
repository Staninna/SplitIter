package nl.staninna.splititer.data

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/** A member of a ledger about to be created or added: an account. */
data class NewMember(val id: String, val name: String, val user: String)

/** The `data` objects of the ledger events in SPEC.md. */
object Events {
    const val LEDGER_CREATED = "ledger.created"
    const val LEDGER_UPDATED = "ledger.updated"
    const val LEDGER_ARCHIVED = "ledger.archived"
    const val LEDGER_UNARCHIVED = "ledger.unarchived"
    const val LEDGER_DELETE_REQUESTED = "ledger.delete_requested"
    const val LEDGER_DELETE_CONFIRMED = "ledger.delete_confirmed"
    const val LEDGER_DELETE_DECLINED = "ledger.delete_declined"
    const val LEDGER_DELETE_CANCELLED = "ledger.delete_cancelled"
    const val LEDGER_DELETED = "ledger.deleted"
    const val MEMBER_ADDED = "member.added"
    /** Guests are gone; these two stay so an old queued one still gets a label. */
    const val MEMBER_RENAMED = "member.renamed"
    const val MEMBER_LINKED = "member.linked"
    const val MEMBER_LEFT = "member.left"
    const val MEMBER_REJOINED = "member.rejoined"
    const val CATEGORY_ADDED = "category.added"
    const val CATEGORY_UPDATED = "category.updated"
    const val CATEGORY_REMOVED = "category.removed"
    const val ENTRY_CREATED = "entry.created"
    const val ENTRY_REVISED = "entry.revised"
    const val ENTRY_VOIDED = "entry.voided"
    const val ENTRY_RESTORED = "entry.restored"
    const val RULE_CREATED = "rule.created"
    const val RULE_UPDATED = "rule.updated"
    const val RULE_STOPPED = "rule.stopped"
    const val RULE_SKIPPED = "rule.skipped"
    const val PAYMENT_REQUESTED = "payment.requested"
    const val PAYMENT_LINK_SET = "payment.link_set"
    const val PAYMENT_CANCELLED = "payment.cancelled"
    /** From the server only: the one reminder after 3 days. */
    const val PAYMENT_REMINDED = "payment.reminded"
    const val SETTLEMENT_CONFIRMED = "settlement.confirmed"
    const val SETTLEMENT_DISPUTED = "settlement.disputed"

    private fun member(m: NewMember) = buildJsonObject {
        put("id", m.id)
        put("name", m.name)
        put("user", m.user)
    }

    fun ledgerCreated(kind: String, name: String, currency: String, members: List<NewMember>) = buildJsonObject {
        put("kind", kind)
        put("name", if (kind == "direct") "" else name)
        put("currency", currency)
        put("members", buildJsonArray { members.forEach { add(member(it)) } })
    }

    fun ledgerUpdated(name: String) = buildJsonObject { put("name", name) }

    fun empty() = JsonObject(emptyMap())

    fun memberAdded(m: NewMember) = member(m)

    /** `category.added` and `category.updated`. */
    fun categoryAdded(id: String, name: String, emoji: String) = buildJsonObject {
        put("id", id)
        put("name", name)
        put("emoji", emoji)
    }

    /**
     * `member.left`, `member.rejoined`, `entry.voided`, `entry.restored`, `rule.stopped`,
     * `category.removed`, the request to delete a ledger and its answers (the request's ID),
     * `payment.cancelled` (a pay-back request's) and `settlement.confirmed` (a repayment's).
     */
    fun id(id: String) = buildJsonObject { put("id", id) }

    /** `entry.created` and `entry.revised`; [request] names the pay-back request a repayment pays. */
    fun entry(id: String, entry: Entry, request: String? = null) = buildJsonObject {
        put("id", id)
        ApiJson.encodeToJsonElement(Entry.serializer(), entry).jsonObject.forEach { (k, v) -> put(k, v) }
        if (request != null) put("request", request)
    }

    /** A payment of [amount] from [from] to [to] today, in the ledger's currency. */
    fun payment(from: String, to: String, amount: Long, currency: String, date: String) = Entry(
        kind = "payment",
        title = "",
        date = date,
        currency = currency,
        amount = amount,
        payers = listOf(Payer(from, amount)),
        split = Split("exact", listOf(SplitPart(to, amount))),
    )

    /** Asks member [from] to pay back [amount]; [link] is optional. */
    fun paymentRequested(id: String, from: String, amount: Long, link: String?) = buildJsonObject {
        put("id", id)
        put("from", from)
        put("amount", amount)
        if (link == null) put("link", JsonNull) else put("link", link)
    }

    fun linkSet(request: String, link: String) = buildJsonObject {
        put("id", request)
        put("link", link)
    }

    /** Not received, with an optional message. */
    fun disputed(entry: String, message: String?) = buildJsonObject {
        put("id", entry)
        if (message.isNullOrBlank()) put("message", JsonNull) else put("message", message.trim())
    }

    fun rule(id: String, mode: String, every: String, interval: Int, start: String, end: String?, template: Entry) = buildJsonObject {
        put("id", id)
        put("mode", mode)
        put("every", every)
        put("interval", interval)
        put("start", start)
        if (end == null) put("end", JsonNull) else put("end", end)
        put("template", JsonObject(ApiJson.encodeToJsonElement(Entry.serializer(), template).jsonObject - "date"))
    }

    fun ruleSkipped(id: String, occurrence: String) = buildJsonObject {
        put("id", id)
        put("occurrence", occurrence)
    }

    /** The entry inside a queued `entry.created` or `entry.revised`, to show it as not synced yet. */
    fun queuedEntry(event: QueuedEvent): Entry? =
        if (event.type == ENTRY_CREATED || event.type == ENTRY_REVISED) {
            runCatching { ApiJson.decodeFromString(Entry.serializer(), event.data) }.getOrNull()
        } else {
            null
        }
}
