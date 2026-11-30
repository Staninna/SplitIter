package nl.staninna.splititer.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/**
 * The JSON API from SPEC.md. Reading is lenient: unknown fields are skipped and missing ones get
 * defaults, so a newer server doesn't break an older app. Writing sends every field, nulls included.
 */
val ApiJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = true
    explicitNulls = true
    isLenient = true
}

@Serializable
data class PairRequest(val token: String, @SerialName("device_name") val deviceName: String)

@Serializable
data class PairResponse(val token: String, val user: Me)

@Serializable
data class Me(
    val id: String,
    val name: String = "",
    val iban: String? = null,
    val locale: String? = null,
    val admin: Boolean = false,
    val email: String? = null,
    /** A sign-in name next to or instead of the email; never holds an `@`. */
    val alias: String? = null,
    @SerialName("has_password") val hasPassword: Boolean = false,
    /** No password yet: the app shows only the setup screen. Servers before 0.5 leave it out. */
    @SerialName("setup_required") val setupRequired: Boolean = false,
    /** Saw or skipped the first-run tour, on any device or the website. Servers before 0.5 leave it out: no tour. */
    @SerialName("tour_seen") val tourSeen: Boolean = true,
)

/**
 * [login] is an email or an alias. Servers before 0.5 read only [email], so it carries the same
 * text; newer ones read [login] first.
 */
@Serializable
data class LoginRequest(
    val login: String,
    val email: String,
    val password: String,
    @SerialName("device_name") val deviceName: String,
)

/** Finishes setup: [email] counts only while the account has none; an empty [alias] removes it. */
@Serializable
data class SetupRequest(val email: String?, val alias: String?, val password: String)

@Serializable
data class Device(
    val id: String,
    val name: String = "",
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("last_seen_at") val lastSeenAt: String? = null,
    val current: Boolean = false,
)

@Serializable
data class InviteLink(val url: String)

@Serializable
data class ResetRequest(val token: String, val password: String, @SerialName("device_name") val deviceName: String)

/** A user as `GET /api/admin/users` shows them to an admin. */
@Serializable
data class AdminUser(
    val id: String,
    val name: String = "",
    val email: String? = null,
    val alias: String? = null,
    @SerialName("has_password") val hasPassword: Boolean = false,
    val admin: Boolean = false,
    val disabled: Boolean = false,
    /** "invited" (no password yet), "joined" or "disabled"; the list comes in that order. */
    val status: String = "joined",
    /** The newest use of any of their devices, or null. */
    @SerialName("last_seen_at") val lastSeenAt: String? = null,
    /** The invite they can still use, shown again to admins; null once they joined or it ended. */
    val invite: PendingInvite? = null,
    val devices: List<Device> = emptyList(),
    val groups: List<GroupRef> = emptyList(),
)

/** An invite that is still open: the same link as when it was made, and who made it when. */
@Serializable
data class PendingInvite(
    val url: String,
    @SerialName("created_at") val createdAt: String? = null,
    /** The admin's name; null when it came from the command line. */
    @SerialName("invited_by") val invitedBy: String? = null,
)

/**
 * What a pairing link is, before it is used: whose account, the admin who invited them, and
 * whether they joined already, which makes it a link for one more device.
 */
@Serializable
data class InviteInfo(
    val name: String = "",
    @SerialName("invited_by") val invitedBy: String? = null,
    val joined: Boolean = false,
)

@Serializable
data class GroupRef(val id: String, val name: String = "")

/** A group of accounts (`GET /api/admin/groups`). People only pick accounts that share a group with them. */
@Serializable
data class AdminGroup(val id: String, val name: String = "", val users: List<UserRef> = emptyList())

@Serializable
data class CreatedUser(val user: Me, @SerialName("invite_url") val inviteUrl: String)

@Serializable
data class AdminLink(@SerialName("invite_url") val inviteUrl: String? = null, @SerialName("reset_url") val resetUrl: String? = null)

/**
 * The account's colour (`GET /api/me/accent`), the same on the website and every device. [mode] is
 * what shows: "default", "seed" or "system" (phone colours). [light] and [dark] hold every Material
 * colour role by name, as "#rrggbb", money colours included, ready to render; both are null for
 * the default theme. [device] is the phone whose colours show in "system" mode. [seed] and [phone]
 * are what the account keeps whatever shows: its seed, and the phone colours with the phone that
 * sent them and their light primary, null when no phone sent any. Servers before 0.5 leave both out.
 */
@Serializable
data class AccountColour(
    val mode: String = "default",
    val accent: String? = null,
    val light: Map<String, String>? = null,
    val dark: Map<String, String>? = null,
    val device: ColourSource? = null,
    val seed: String? = null,
    val phone: ColourSource? = null,
) {
    val system: Boolean get() = mode == "system"

    /** True when this phone sent the phone colours in use, so it renders them from its wallpaper. */
    val fromThisPhone: Boolean get() = system && device?.current == true
}

/** A phone that sent wallpaper colours; [primary] is their light primary, for a swatch. */
@Serializable
data class ColourSource(val id: String, val name: String = "", val current: Boolean = false, val primary: String? = null)

/** What `PUT /api/me/accent/system` takes: every colour role of the wallpaper schemes. */
@Serializable
data class SystemColours(val light: Map<String, String>, val dark: Map<String, String>)

/** [SystemColours] with `select`: false only stores them, true shows them too. */
@Serializable
data class SystemColoursUpload(val light: Map<String, String>, val dark: Map<String, String>, val select: Boolean)

@Serializable
data class UserRef(val id: String, val name: String = "")

@Serializable
data class LedgerSummary(
    val id: String,
    val kind: String = "group",
    val name: String = "",
    val currency: String = "EUR",
    val archived: Boolean = false,
    val balance: Long = 0,
    val seq: Long = 0,
    /** The server sends the number of active members here, not the list (SPEC.md drifts). */
    val members: Int = 0,
    @SerialName("updated_at") val updatedAt: String? = null,
)

@Serializable
data class Member(
    val id: String,
    val name: String = "",
    val user: String? = null,
    val guest: Boolean = false,
    val left: Boolean = false,
    val balance: Long = 0,
    val iban: String? = null,
)

@Serializable
data class Payer(val member: String, val amount: Long)

@Serializable
data class SplitPart(val member: String, val value: Long)

@Serializable
data class Split(val mode: String = "equal", val parts: List<SplitPart> = emptyList())

/** An entry as the client writes it (`entry.created`, `entry.revised`, a rule template). */
@Serializable
data class Entry(
    val kind: String = "expense",
    val title: String = "",
    val date: String = "",
    val currency: String = "EUR",
    val amount: Long = 0,
    val rate: String? = null,
    val payers: List<Payer> = emptyList(),
    val split: Split = Split(),
    val category: String? = null,
    val note: String? = null,
    val photo: String? = null,
    val rule: String? = null,
    val occurrence: String? = null,
)

@Serializable
data class Effect(val member: String, val amount: Long)

/** An entry as the server shows it: the latest version plus what it did to balances. */
@Serializable
data class EntryView(
    /** Absent in history versions; the history carries it once, outside. */
    val id: String = "",
    val version: Int = 1,
    val kind: String = "expense",
    /** Shown title; transfers and payments without one get "Anna to Bob". */
    val title: String = "",
    /** The title as typed, empty for an untitled transfer. Absent in history versions. */
    @SerialName("raw_title") val rawTitle: String? = null,
    val date: String = "",
    val currency: String = "EUR",
    val amount: Long = 0,
    val rate: String? = null,
    val payers: List<Payer> = emptyList(),
    val split: Split = Split(),
    val category: String? = null,
    val note: String? = null,
    val photo: String? = null,
    val rule: String? = null,
    val occurrence: String? = null,
    val converted: Long? = null,
    val effects: List<Effect> = emptyList(),
    val voided: Boolean = false,
    /** A repayment that waits for its receiver's Received (or 7 days); it counts in no balance yet. */
    val waiting: Boolean = false,
    @SerialName("waiting_since") val waitingSince: String? = null,
    /** The pay-back request this repayment pays, if any. */
    val request: String? = null,
    /** Its receiver said Not received, so it was deleted. */
    @SerialName("not_received") val notReceived: NotReceived? = null,
    @SerialName("created_by") val createdBy: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("updated_by") val updatedBy: String? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
    /** History versions carry their own author's name and time. */
    val by: String? = null,
    val at: String? = null,
) {
    fun toEntry() = Entry(kind, rawTitle ?: title, date, currency, amount, rate, payers, split, category, note, photo, rule, occurrence)
}

/** A settle-up payment; [requested] is what open pay-back requests from [from] to [to] ask for together. */
@Serializable
data class Settle(val from: String, val to: String, val amount: Long, val requested: Long = 0)

/** "Not received": when, and the receiver's message. */
@Serializable
data class NotReceived(val at: String? = null, val message: String? = null)

/** A known payment site, by the link's host: [key] picks its badge, [name] is shown. */
@Serializable
data class PaySite(val key: String, val name: String = "")

/**
 * A pay-back request still going: [to] asks [from] to pay back [amount]. [status] is "open", or
 * "waiting" while its repayment ([payment], an entry ID) waits for [to]. [link] is optional;
 * [linkSite] is null for a site SplitIter doesn't know. [notReceived] is the last Not received.
 */
@Serializable
data class PayRequest(
    val id: String,
    val from: String,
    val to: String,
    val amount: Long = 0,
    val at: String? = null,
    val status: String = "open",
    val link: String? = null,
    @SerialName("link_at") val linkAt: String? = null,
    @SerialName("link_site") val linkSite: PaySite? = null,
    val payment: String? = null,
    @SerialName("not_received") val notReceived: NotReceived? = null,
)

@Serializable
data class Rule(
    val id: String,
    val mode: String = "confirm",
    val every: String = "month",
    val interval: Int = 1,
    val start: String = "",
    val end: String? = null,
    val template: Entry = Entry(),
    val stopped: Boolean = false,
    val next: String? = null,
)

@Serializable
data class Due(val rule: String, val occurrence: String, val title: String = "", val amount: Long = 0, val currency: String? = null)

/** A category; a [removed] one can't be picked any more, and entries that have it keep it. */
@Serializable
data class Category(val id: String, val name: String = "", val emoji: String = "", val builtin: Boolean = false, val removed: Boolean = false)

/**
 * The open request to delete a ledger: who asked ([by], a member ID) and when, who [agreed] and
 * who is still [waiting], as member IDs. Everyone with an account must agree.
 */
@Serializable
data class DeleteRequest(
    val id: String,
    val by: String? = null,
    val at: String? = null,
    val agreed: List<String> = emptyList(),
    val waiting: List<String> = emptyList(),
)

@Serializable
data class Activity(
    val seq: Long = 0,
    val at: String? = null,
    val author: String? = null,
    val type: String = "",
    val text: String = "",
)

@Serializable
data class LedgerState(
    val id: String,
    val kind: String = "group",
    /** The shown name: a direct ledger is named after the other person. */
    val name: String = "",
    /** The group's own name, empty for a direct ledger. */
    @SerialName("raw_name") val rawName: String = "",
    val currency: String = "EUR",
    val archived: Boolean = false,
    val seq: Long = 0,
    val me: String? = null,
    val members: List<Member> = emptyList(),
    val entries: List<EntryView> = emptyList(),
    val settle: List<Settle> = emptyList(),
    val rules: List<Rule> = emptyList(),
    val due: List<Due> = emptyList(),
    val categories: List<Category> = emptyList(),
    val activity: List<Activity> = emptyList(),
    @SerialName("delete_request") val deleteRequest: DeleteRequest? = null,
    /** Pay-back requests still going; servers before 0.5 send none. */
    val requests: List<PayRequest> = emptyList(),
) {
    fun member(id: String?): Member? = members.firstOrNull { it.id == id }
    fun memberName(id: String?): String = member(id)?.name ?: "?"
    fun category(id: String?): Category? = categories.firstOrNull { it.id == id }
}

@Serializable
data class EventEnvelope(val id: String, val type: String, val data: JsonObject)

@Serializable
data class EventResult(val seq: Long = 0, val duplicate: Boolean = false)

@Serializable
data class EntryHistory(val id: String = "", val versions: List<EntryView> = emptyList(), val voided: Boolean = false)

@Serializable
data class CategoryStat(val category: String, val name: String = "", val emoji: String = "", val amount: Long = 0)

@Serializable
data class MemberStat(val member: String, val name: String = "", val paid: Long = 0, val share: Long = 0)

@Serializable
data class MonthStat(val month: String, val amount: Long = 0)

@Serializable
data class Stats(
    val currency: String = "EUR",
    val total: Long = 0,
    @SerialName("by_category") val byCategory: List<CategoryStat> = emptyList(),
    @SerialName("by_member") val byMember: List<MemberStat> = emptyList(),
    @SerialName("by_month") val byMonth: List<MonthStat> = emptyList(),
)

@Serializable
data class Total(val currency: String, val amount: Long)

@Serializable
data class Person(val key: String, val name: String = "", val user: String? = null, val totals: List<Total> = emptyList())

@Serializable
data class Change(
    val seq: Long = 0,
    val ledger: String,
    @SerialName("ledger_name") val ledgerName: String = "",
    val type: String = "",
    val author: String? = null,
    val title: String? = null,
    val amount: Long? = null,
    val currency: String? = null,
    /** Who asked, for a pay-back request; who paid, for a repayment. */
    val name: String? = null,
    /** The repayment's entry ID while it waits for me to say Received or Not received. */
    val confirm: String? = null,
    /** The notification line in my language, from the server. */
    val text: String? = null,
)

@Serializable
data class Changes(val seq: Long = 0, val items: List<Change> = emptyList())

@Serializable
data class RateResponse(val rate: String, val date: String? = null, val source: String? = null)

@Serializable
data class ApiErrorBody(val error: String = "", val message: String = "")
