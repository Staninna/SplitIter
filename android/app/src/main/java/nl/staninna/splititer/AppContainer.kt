package nl.staninna.splititer

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import nl.staninna.splititer.data.AccountColour
import nl.staninna.splititer.data.AdminGroup
import nl.staninna.splititer.data.AdminUser
import nl.staninna.splititer.data.Api
import nl.staninna.splititer.data.ApiJson
import nl.staninna.splititer.data.AppDb
import nl.staninna.splititer.data.CacheRow
import nl.staninna.splititer.data.Category
import nl.staninna.splititer.data.Changes
import nl.staninna.splititer.data.ChangesWorker
import nl.staninna.splititer.data.EntryHistory
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.InviteInfo
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.LedgerSummary
import nl.staninna.splititer.data.Me
import nl.staninna.splititer.data.Member
import nl.staninna.splititer.data.PairResponse
import nl.staninna.splititer.data.Person
import nl.staninna.splititer.data.Photos
import nl.staninna.splititer.data.QueuedEvent
import nl.staninna.splititer.data.Session
import nl.staninna.splititer.data.Settings
import nl.staninna.splititer.data.SetupRequest
import nl.staninna.splititer.data.Stats
import nl.staninna.splititer.data.SyncWorker
import nl.staninna.splititer.data.SystemColours
import nl.staninna.splititer.data.Total
import nl.staninna.splititer.data.UserRef
import nl.staninna.splititer.domain.BUILTIN_CATEGORIES
import nl.staninna.splititer.domain.Invite
import nl.staninna.splititer.ui.builtinCategoryName
import nl.staninna.splititer.ui.theme.wallpaperColours
import okhttp3.OkHttpClient
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val COLOUR_KEY = "colour"

/** The server's answer while the account has no password yet (403). */
const val SETUP_REQUIRED = "setup_required"

sealed interface Pairing {
    data object Loading : Pairing
    data object None : Pairing
    data class Paired(val session: Session) : Pairing
}

/**
 * Wires the app by hand: settings, the Room cache and queue, the API. Screens read cached server
 * state as flows and ask for refreshes; every write goes through [enqueue].
 */
class AppContainer(val context: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val db = AppDb.open(context)
    val settings = Settings(context)
    val photos = Photos(context)
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        // The server writes activity lines and category names in this language unless the user
        // picked one in their profile.
        .addInterceptor { chain ->
            chain.proceed(chain.request().newBuilder().header("Accept-Language", Locale.getDefault().toLanguageTag()).build())
        }
        .build()

    val pairing: StateFlow<Pairing> = settings.session
        .map { if (it == null) Pairing.None else Pairing.Paired(it) }
        .stateIn(scope, SharingStarted.Eagerly, Pairing.Loading)

    private val _signedOutNotice = MutableStateFlow(false)

    /** True after the server stopped accepting this device, for the welcome screen to say so. */
    val signedOutNotice: StateFlow<Boolean> = _signedOutNotice.asStateFlow()

    suspend fun session(): Session? = settings.session.first()

    suspend fun api(): Api? = session()?.let { Api(it.baseUrl, it.token, http) }

    // Cache

    private fun <T> cached(key: String, serializer: KSerializer<T>): Flow<T?> =
        db.cache().observe(key).map { row ->
            row?.let { runCatching { ApiJson.decodeFromString(serializer, it.json) }.getOrNull() }
        }

    private suspend fun store(key: String, json: String) {
        db.cache().put(CacheRow(key, json, System.currentTimeMillis()))
    }

    val ledgers: Flow<List<LedgerSummary>?> = cached("ledgers", ListSerializer(LedgerSummary.serializer()))
    val people: Flow<List<Person>?> = cached("people", ListSerializer(Person.serializer()))
    /** My net balance over everyone, per currency, largest first: the server adds it up. */
    val totals: Flow<List<Total>?> = cached("totals", ListSerializer(Total.serializer()))
    val me: Flow<Me?> = cached("me", Me.serializer())
    val users: Flow<List<UserRef>?> = cached("users", ListSerializer(UserRef.serializer()))
    /** Every account, for the admin screen; only an admin's phone ever fills it. */
    val adminUsers: Flow<List<AdminUser>?> = cached("admin:users", ListSerializer(AdminUser.serializer()))

    val adminGroups: Flow<List<AdminGroup>?> = cached("admin:groups", ListSerializer(AdminGroup.serializer()))

    /**
     * The account's colour as the server last sent it, with every role, kept here so the app themes
     * itself offline. Null until the first answer; the website and every device share it.
     */
    val colour: Flow<AccountColour?> = cached(COLOUR_KEY, AccountColour.serializer())
    private fun cachedLedger(id: String): Flow<LedgerState?> = cached("ledger:$id", LedgerState.serializer())

    /**
     * The ledger as the server last showed it. A ledger made offline that the server doesn't have
     * yet is built from its queued `ledger.created`, so entries can be added to it right away.
     */
    fun ledger(id: String): Flow<LedgerState?> = combine(cachedLedger(id), queue) { state, queued ->
        state ?: queued.firstOrNull { it.ledgerId == id && it.type == Events.LEDGER_CREATED }?.let { provisional(it) }
    }

    private suspend fun provisional(event: QueuedEvent): LedgerState? = runCatching {
        val data = ApiJson.parseToJsonElement(event.data).jsonObject
        val userId = session()?.userId
        val members = data["members"]!!.jsonArray.map { m ->
            val o = m.jsonObject
            val user = o["user"]?.jsonPrimitive?.contentOrNull
            Member(o["id"]!!.jsonPrimitive.content, o["name"]!!.jsonPrimitive.content, user, guest = user == null)
        }
        val kind = data["kind"]!!.jsonPrimitive.content
        val rawName = data["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val me = members.firstOrNull { it.user == userId }
        LedgerState(
            id = event.ledgerId,
            kind = kind,
            name = if (kind == "direct") members.firstOrNull { it.id != me?.id }?.name.orEmpty() else rawName,
            rawName = rawName,
            currency = data["currency"]!!.jsonPrimitive.content,
            me = me?.id,
            members = members,
            categories = BUILTIN_CATEGORIES.map { (key, emoji) -> Category(key, builtinCategoryName(context, key), emoji, builtin = true) },
        )
    }.getOrNull()
    fun entryHistory(ledgerId: String, entryId: String): Flow<EntryHistory?> =
        cached("entry:$ledgerId:$entryId", EntryHistory.serializer())
    fun stats(ledgerId: String, range: String): Flow<Stats?> = cached("stats:$ledgerId:$range", Stats.serializer())

    /**
     * Runs [block] against the server. A 401 means this device was revoked: the app signs out. A
     * 403 `setup_required` reloads the account, so the setup screen comes up.
     * Returns the failure for the screen to show; offline is an IOException.
     */
    suspend fun <T> online(block: suspend (Api) -> T): Result<T> {
        val api = api() ?: return Result.failure(IllegalStateException("not paired"))
        return try {
            Result.success(block(api))
        } catch (e: HttpError) {
            if (e.status == 401) signOut(revoked = true)
            if (e.code == SETUP_REQUIRED) runCatching { store("me", api.meRaw()) }
            Result.failure(e)
        } catch (e: java.io.IOException) {
            Result.failure(e)
        } catch (e: kotlinx.serialization.SerializationException) {
            Result.failure(e)
        }
    }

    suspend fun refreshHome(): Result<Unit> = online { api ->
        coroutineScope {
            val ledgers = async { api.ledgersRaw() }
            val people = async { api.peopleRaw() }
            val totals = async { api.peopleTotalsRaw() }
            val me = async { api.meRaw() }
            store("ledgers", ledgers.await())
            store("people", people.await())
            store("totals", totals.await())
            store("me", me.await())
        }
    }

    /** The account as the server has it now; says whether setup is still to do. */
    suspend fun refreshMe(): Result<Unit> = online { store("me", it.meRaw()) }

    /** Saves a sign-in name and a password for an account without one; the setup screen then goes. */
    suspend fun finishSetup(request: SetupRequest): Result<Unit> = online { api ->
        val me = api.setup(request)
        store("me", ApiJson.encodeToString(Me.serializer(), me))
    }

    /**
     * The first-run tour was finished or skipped: it goes at once on this phone, and the server
     * remembers it for the account's other devices and the website.
     */
    suspend fun finishTour(): Result<Unit> {
        me.first()?.let { store("me", ApiJson.encodeToString(Me.serializer(), it.copy(tourSeen = true))) }
        return online { api -> store("me", ApiJson.encodeToString(Me.serializer(), api.patchMe(buildJsonObject { put("tour_seen", true) }))) }
    }

    /** Signs this phone out: the server forgets its token when it can be reached, the phone always. */
    suspend fun logout() {
        online { it.logout() }
        signOut(revoked = false)
    }

    suspend fun refreshUsers(): Result<Unit> = online { store("users", it.usersRaw()) }

    suspend fun refreshAdminUsers(): Result<Unit> = online { store("admin:users", it.adminUsersRaw()) }

    /** Accounts and groups both, since each shows the other's names. */
    suspend fun refreshAdmin(): Result<Unit> = online { api ->
        coroutineScope {
            val users = async { api.adminUsersRaw() }
            val groups = async { api.adminGroupsRaw() }
            store("admin:users", users.await())
            store("admin:groups", groups.await())
        }
    }

    // The account's colour

    private suspend fun keep(colour: AccountColour) = store(COLOUR_KEY, ApiJson.encodeToString(AccountColour.serializer(), colour))

    /** Follows the colour the account has on the server, set from any device or the website. */
    suspend fun refreshColour(): Result<Unit> = online { keep(it.colour()) }

    /** Saves [accent] (six hex digits, null for the default) for the account, then themes the app with it. */
    suspend fun setAccent(accent: String?): Result<Unit> = online { keep(it.setAccent(accent)) }

    /** Shows this phone's wallpaper colours for the account, every role; this phone becomes their source. */
    suspend fun useSystemColours(colours: SystemColours): Result<Unit> = online {
        keep(it.setSystemColours(colours, select = true))
        settings.setPhoneColoursSent(fingerprint(colours))
    }

    /** Shows the phone colours the account keeps, sent by any phone, without a wallpaper at hand. */
    suspend fun selectSystemColours(): Result<Unit> = online { keep(it.selectSystemColours()) }

    private fun fingerprint(colours: SystemColours) = ApiJson.encodeToString(SystemColours.serializer(), colours).hashCode().toString()

    /**
     * Sends this phone's wallpaper colours whenever they change, whatever colour shows: when they
     * differ from what this phone sent last, or the account has none. Sending them doesn't switch
     * the account to them (the server does that only for an account without a colour of its own).
     * 0.2's local "system colours" switch, when it was on, sends them to use them, once.
     * [wallpaper] reads the schemes, or null below Android 12.
     */
    suspend fun keepSystemColours(wallpaper: () -> SystemColours?) {
        if (session() == null) return
        val legacy = settings.legacySystemColors()
        val now = wallpaper()
        if (now == null) {
            if (legacy) settings.clearLegacySystemColors()
            refreshColour()
            return
        }
        if (legacy) {
            if (useSystemColours(now).isSuccess) settings.clearLegacySystemColors()
            return
        }
        if (refreshColour().isFailure) return
        val print = fingerprint(now)
        if (print == settings.phoneColoursSent() && colour.first()?.phone != null) return
        online { keep(it.setSystemColours(now, select = false)) }.onSuccess { settings.setPhoneColoursSent(print) }
    }

    /**
     * Reads the ledger from the server. A 404 for a ledger the server had means it is gone for this
     * account, deleted by everyone or left: its cached state goes, and home is read again. One made
     * offline that is still in the queue stays.
     */
    suspend fun refreshLedger(id: String): Result<Unit> = online { store("ledger:$id", it.ledgerRaw(id)) }.onFailure { e ->
        if (e is HttpError && e.status == 404 && db.queue().observeAll().first().none { it.ledgerId == id && it.type == Events.LEDGER_CREATED }) {
            db.cache().remove("ledger:$id")
            refreshHome()
        }
    }

    /** Renames one of this account's devices. */
    suspend fun renameDevice(id: String, name: String): Result<Unit> = online { it.renameDevice(id, name) }

    suspend fun refreshEntryHistory(ledgerId: String, entryId: String): Result<Unit> =
        online { store("entry:$ledgerId:$entryId", it.entryHistoryRaw(ledgerId, entryId)) }

    suspend fun refreshStats(ledgerId: String, range: String, from: String?, to: String?): Result<Unit> =
        online { store("stats:$ledgerId:$range", it.statsRaw(ledgerId, from, to)) }

    suspend fun changes(since: Long): Result<Changes> = online { it.changes(since) }

    // Queue

    val queue: Flow<List<QueuedEvent>> = db.queue().observeAll()

    /** Puts a new event in the queue and starts the upload. Returns the event's UUID. */
    suspend fun enqueue(ledgerId: String, type: String, data: JsonObject, photo: String? = null): String {
        val id = UUID.randomUUID().toString()
        db.queue().add(
            QueuedEvent(
                ledgerId = ledgerId,
                eventId = id,
                type = type,
                data = ApiJson.encodeToString(JsonObject.serializer(), data),
                photo = photo,
                createdAt = System.currentTimeMillis(),
            ),
        )
        SyncWorker.start(context)
        return id
    }

    /** Drops a failed event (and its photo) for good. */
    suspend fun discard(event: QueuedEvent) {
        db.queue().remove(event.seq)
        event.photo?.let { photos.discard(it) }
    }

    // Pairing

    /** Whose pairing link this is, from the link's own server; uses nothing. */
    suspend fun inviteInfo(invite: Invite): InviteInfo = Api(invite.baseUrl, null, http).inviteInfo(invite.token)

    suspend fun pair(invite: Invite, deviceName: String) {
        start(invite.baseUrl, Api(invite.baseUrl, null, http).pair(invite.token, deviceName))
        settings.setUsedLinkToken(invite.token)
    }

    /** Signs in with an email or alias ([login]) and the password. */
    suspend fun login(baseUrl: String, login: String, password: String, deviceName: String) {
        start(baseUrl, Api(baseUrl, null, http).login(login, password, deviceName))
    }

    /** Redeems a reset link: sets the new password and signs this phone in. */
    suspend fun reset(invite: Invite, password: String, deviceName: String) {
        start(invite.baseUrl, Api(invite.baseUrl, null, http).reset(invite.token, password, deviceName))
        settings.setUsedLinkToken(invite.token)
    }

    private suspend fun start(baseUrl: String, response: PairResponse) {
        db.cache().clear()
        db.queue().clear()
        photos.clear()
        store("me", ApiJson.encodeToString(Me.serializer(), response.user))
        settings.save(Session(baseUrl, response.token, response.user.id, response.user.name))
        _signedOutNotice.value = false
        SyncWorker.start(context)
        ChangesWorker.schedule(context)
        // A new account takes this phone's wallpaper colours when it has none of its own yet.
        scope.launch { keepSystemColours { wallpaperColours(context) } }
    }

    /** Forgets the pairing and everything cached for it. */
    suspend fun signOut(revoked: Boolean) {
        settings.clear()
        db.cache().clear()
        db.queue().clear()
        photos.clear()
        ChangesWorker.cancel(context)
        if (revoked) _signedOutNotice.value = true
    }
}
