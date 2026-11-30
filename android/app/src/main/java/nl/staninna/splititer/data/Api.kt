package nl.staninna.splititer.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException

/**
 * The server said no. [status] 4xx means retrying can't help; 5xx means it may later.
 * [code] and [message] come from the `{"error", "message"}` body when there is one.
 */
class HttpError(val status: Int, val code: String, message: String) : IOException(message) {
    /** 4xx, except a timeout, "too many requests" and "finish setup first", which pass. */
    val permanent: Boolean get() = status in 400..499 && status != 408 && status != 429 && code != "setup_required"
}

private val JSON = "application/json; charset=utf-8".toMediaType()
private val JPEG = "image/jpeg".toMediaType()

/** The SplitIter JSON API on one server, as one device. Every call blocks on [Dispatchers.IO]. */
class Api(baseUrl: String, private val token: String?, private val http: OkHttpClient) {
    private val base: HttpUrl = baseUrl.toHttpUrl()

    private fun url(vararg segments: String, query: Map<String, String?> = emptyMap()): HttpUrl =
        base.newBuilder().apply {
            addPathSegment("api")
            segments.forEach { addPathSegment(it) }
            query.forEach { (k, v) -> if (v != null) addQueryParameter(k, v) }
        }.build()

    private suspend fun send(request: Request.Builder): ByteArray = withContext(Dispatchers.IO) {
        if (token != null) request.header("Authorization", "Bearer $token")
        http.newCall(request.build()).execute().use { response ->
            val bytes = response.body.bytes()
            if (!response.isSuccessful) {
                val body = runCatching { ApiJson.decodeFromString(ApiErrorBody.serializer(), bytes.decodeToString()) }.getOrNull()
                throw HttpError(response.code, body?.error.orEmpty(), body?.message?.takeIf { it.isNotBlank() } ?: "HTTP ${response.code}")
            }
            bytes
        }
    }

    private suspend fun getText(url: HttpUrl): String = send(Request.Builder().url(url).get()).decodeToString()

    private suspend fun <T> get(url: HttpUrl, serializer: KSerializer<T>): T =
        ApiJson.decodeFromString(serializer, getText(url))

    private fun <T> body(serializer: KSerializer<T>, value: T): RequestBody =
        ApiJson.encodeToString(serializer, value).toRequestBody(JSON)

    /** What the pairing link [token] is, without using it. 404 `invalid_invite` when it can't be used. */
    suspend fun inviteInfo(token: String): InviteInfo = get(url("invite", token), InviteInfo.serializer())

    suspend fun pair(token: String, deviceName: String): PairResponse {
        val bytes = send(Request.Builder().url(url("pair")).post(body(PairRequest.serializer(), PairRequest(token, deviceName))))
        return ApiJson.decodeFromString(PairResponse.serializer(), bytes.decodeToString())
    }

    /** Sign-in with an email or alias and the password; answers like [pair]. 401 `invalid_login`, 429 when rate-limited. */
    suspend fun login(login: String, password: String, deviceName: String): PairResponse {
        val request = LoginRequest(login, login, password, deviceName)
        val bytes = send(Request.Builder().url(url("login")).post(body(LoginRequest.serializer(), request)))
        return ApiJson.decodeFromString(PairResponse.serializer(), bytes.decodeToString())
    }

    /**
     * Finishes setup for an account without a password. 422 `invalid_email`, `invalid_alias`,
     * `name_required` or `invalid_password`; 409 `email_taken`, `alias_taken` or `already_set_up`.
     */
    suspend fun setup(request: SetupRequest): Me {
        val bytes = send(Request.Builder().url(url("me", "setup")).post(body(SetupRequest.serializer(), request)))
        return ApiJson.decodeFromString(Me.serializer(), bytes.decodeToString())
    }

    /** Revokes this device's token on the server. */
    suspend fun logout() {
        send(Request.Builder().url(url("logout")).post(ByteArray(0).toRequestBody(JSON)))
    }

    /** [current] only when the account has a password already. 403 `wrong_password`, 422 too short. */
    suspend fun changePassword(current: String?, new: String) {
        val patch = kotlinx.serialization.json.buildJsonObject {
            if (current != null) put("current", kotlinx.serialization.json.JsonPrimitive(current))
            put("new", kotlinx.serialization.json.JsonPrimitive(new))
        }
        send(Request.Builder().url(url("me", "password")).post(body(JsonObject.serializer(), patch)))
    }

    suspend fun meRaw(): String = getText(url("me"))

    /** Only the fields in [patch] change; a null clears IBAN or language. */
    suspend fun patchMe(patch: JsonObject): Me {
        val bytes = send(Request.Builder().url(url("me")).patch(body(JsonObject.serializer(), patch)))
        return ApiJson.decodeFromString(Me.serializer(), bytes.decodeToString())
    }

    suspend fun devices(): List<Device> = get(url("me", "devices"), ListSerializer(Device.serializer()))

    suspend fun revokeDevice(id: String) {
        send(Request.Builder().url(url("me", "devices", id)).delete())
    }

    /** A name of your own choosing for one of your devices: 1 to 80 characters (422 otherwise). */
    suspend fun renameDevice(id: String, name: String) {
        val payload = buildJsonObject { put("name", JsonPrimitive(name)) }
        send(Request.Builder().url(url("me", "devices", id)).patch(body(JsonObject.serializer(), payload)))
    }

    suspend fun invite(): InviteLink {
        val bytes = send(Request.Builder().url(url("me", "invite")).post(ByteArray(0).toRequestBody(JSON)))
        return ApiJson.decodeFromString(InviteLink.serializer(), bytes.decodeToString())
    }

    /** A reset link's token and the new password; signs this phone in like [pair]. 400 `invalid_reset`. */
    suspend fun reset(token: String, password: String, deviceName: String): PairResponse {
        val bytes = send(Request.Builder().url(url("reset")).post(body(ResetRequest.serializer(), ResetRequest(token, password, deviceName))))
        return ApiJson.decodeFromString(PairResponse.serializer(), bytes.decodeToString())
    }

    /** The account's colour, with every role to render. */
    suspend fun colour(): AccountColour = get(url("me", "accent"), AccountColour.serializer())

    /** Shows a seed for the account (null is the default colour); the phone colours stay stored. */
    suspend fun setAccent(accent: String?): AccountColour {
        val payload = buildJsonObject {
            put("accent", accent?.let { JsonPrimitive(it) } ?: JsonNull)
        }
        val bytes = send(Request.Builder().url(url("me", "accent")).put(body(JsonObject.serializer(), payload)))
        return ApiJson.decodeFromString(AccountColour.serializer(), bytes.decodeToString())
    }

    /**
     * This phone's wallpaper colours for the account, with this phone as their source. [select]
     * true shows them; false only stores them, and the server shows them only when the account has
     * no colour of its own yet. 422 unless every role is there as "#rrggbb".
     */
    suspend fun setSystemColours(colours: SystemColours, select: Boolean): AccountColour {
        val payload = SystemColoursUpload(colours.light, colours.dark, select)
        val bytes = send(Request.Builder().url(url("me", "accent", "system")).put(body(SystemColoursUpload.serializer(), payload)))
        return ApiJson.decodeFromString(AccountColour.serializer(), bytes.decodeToString())
    }

    /** Shows the phone colours the account keeps, without a wallpaper at hand. 409 `no_phone_colours`. */
    suspend fun selectSystemColours(): AccountColour {
        val payload = buildJsonObject { put("mode", JsonPrimitive("system")) }
        val bytes = send(Request.Builder().url(url("me", "accent")).put(body(JsonObject.serializer(), payload)))
        return ApiJson.decodeFromString(AccountColour.serializer(), bytes.decodeToString())
    }

    // Admin

    suspend fun adminUsersRaw(): String = getText(url("admin", "users"))

    suspend fun adminGroupsRaw(): String = getText(url("admin", "groups"))

    suspend fun createGroup(name: String): AdminGroup {
        val payload = buildJsonObject { put("name", JsonPrimitive(name)) }
        val bytes = send(Request.Builder().url(url("admin", "groups")).post(body(JsonObject.serializer(), payload)))
        return ApiJson.decodeFromString(AdminGroup.serializer(), bytes.decodeToString())
    }

    suspend fun renameGroup(id: String, name: String) {
        val payload = buildJsonObject { put("name", JsonPrimitive(name)) }
        send(Request.Builder().url(url("admin", "groups", id)).post(body(JsonObject.serializer(), payload)))
    }

    suspend fun deleteGroup(id: String) {
        send(Request.Builder().url(url("admin", "groups", id)).delete())
    }

    suspend fun addToGroup(id: String, user: String) {
        val payload = buildJsonObject { put("user", JsonPrimitive(user)) }
        send(Request.Builder().url(url("admin", "groups", id, "users")).post(body(JsonObject.serializer(), payload)))
    }

    suspend fun removeFromGroup(id: String, user: String) {
        send(Request.Builder().url(url("admin", "groups", id, "users", user)).delete())
    }

    suspend fun createUser(name: String, email: String?, admin: Boolean): CreatedUser {
        val payload = buildJsonObject {
            put("name", JsonPrimitive(name))
            if (!email.isNullOrBlank()) put("email", JsonPrimitive(email))
            put("admin", JsonPrimitive(admin))
        }
        val bytes = send(Request.Builder().url(url("admin", "users")).post(body(JsonObject.serializer(), payload)))
        return ApiJson.decodeFromString(CreatedUser.serializer(), bytes.decodeToString())
    }

    /** Only the fields in [patch] change: `name`, `email` (null removes it), `admin`, `disabled`. */
    suspend fun updateUser(id: String, patch: JsonObject) {
        send(Request.Builder().url(url("admin", "users", id)).post(body(JsonObject.serializer(), patch)))
    }

    /**
     * A new pairing link for [id]: an invite that ends the old one for someone who has not joined,
     * or a single-use device link, valid for a day, for someone who has.
     */
    suspend fun userInvite(id: String): String {
        val bytes = send(Request.Builder().url(url("admin", "users", id, "invite")).post(ByteArray(0).toRequestBody(JSON)))
        return ApiJson.decodeFromString(AdminLink.serializer(), bytes.decodeToString()).inviteUrl.orEmpty()
    }

    /** Ends [id]'s pending invite, so its link stops working. 404 when there is none. */
    suspend fun cancelUserInvite(id: String) {
        send(Request.Builder().url(url("admin", "users", id, "invite")).delete())
    }

    /** A new single-use password reset link for [id], valid for 48 hours. */
    suspend fun userReset(id: String): String {
        val bytes = send(Request.Builder().url(url("admin", "users", id, "reset")).post(ByteArray(0).toRequestBody(JSON)))
        return ApiJson.decodeFromString(AdminLink.serializer(), bytes.decodeToString()).resetUrl.orEmpty()
    }

    suspend fun adminRevokeDevice(id: String) {
        send(Request.Builder().url(url("admin", "devices", id)).delete())
    }

    suspend fun usersRaw(): String = getText(url("users"))
    suspend fun ledgersRaw(): String = getText(url("ledgers"))
    suspend fun peopleRaw(): String = getText(url("people"))
    suspend fun peopleTotalsRaw(): String = getText(url("people", "totals"))
    suspend fun ledgerRaw(id: String): String = getText(url("ledgers", id))

    suspend fun postEvent(ledgerId: String, event: EventEnvelope): EventResult {
        val bytes = send(Request.Builder().url(url("ledgers", ledgerId, "events")).post(body(EventEnvelope.serializer(), event)))
        return runCatching { ApiJson.decodeFromString(EventResult.serializer(), bytes.decodeToString()) }.getOrDefault(EventResult())
    }

    suspend fun entryHistoryRaw(ledgerId: String, entryId: String): String = getText(url("ledgers", ledgerId, "entries", entryId))

    suspend fun statsRaw(ledgerId: String, from: String?, to: String?): String =
        getText(url("ledgers", ledgerId, "stats", query = mapOf("from" to from, "to" to to)))

    /** `export.csv` or `export.json`. */
    suspend fun export(ledgerId: String, file: String): ByteArray = send(Request.Builder().url(url("ledgers", ledgerId, file)).get())

    suspend fun changes(since: Long): Changes = get(url("changes", query = mapOf("since" to since.toString())), Changes.serializer())

    /** Ledger-currency units per one [from] unit, or null when the server has no rate. */
    suspend fun rate(from: String, to: String, date: String?): RateResponse? = try {
        get(url("rates", query = mapOf("from" to from, "to" to to, "date" to date)), RateResponse.serializer())
    } catch (e: HttpError) {
        if (e.status == 404) null else throw e
    }

    suspend fun putPhoto(uuid: String, ledgerId: String, jpeg: ByteArray) {
        send(Request.Builder().url(url("photos", uuid, query = mapOf("ledger" to ledgerId))).put(jpeg.toRequestBody(JPEG)))
    }

    suspend fun photo(uuid: String): ByteArray = send(Request.Builder().url(url("photos", uuid)).get())
}
