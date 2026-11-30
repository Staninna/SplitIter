package nl.staninna.splititer.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

/** This phone's pairing: which server, which device token, which user. */
data class Session(val baseUrl: String, val token: String, val userId: String, val name: String)

private val Context.store by preferencesDataStore("settings")

/**
 * Plain DataStore, no Keystore encryption, on purpose: a Seedvault restore onto a new phone brings
 * the device token back and the app stays paired.
 */
class Settings(private val context: Context) {
    private val baseUrl = stringPreferencesKey("base_url")
    private val token = stringPreferencesKey("token")
    private val userId = stringPreferencesKey("user_id")
    private val userName = stringPreferencesKey("user_name")
    private val changesSeq = longPreferencesKey("changes_seq")

    /** 0.2 kept "system colours" on the phone only; the colour lives on the account now. */
    private val legacySystemColors = booleanPreferencesKey("system_colors")

    /** A fingerprint of the wallpaper colours this phone sent last, to send them again only when they change. */
    private val phoneColoursSent = stringPreferencesKey("phone_colours_sent")

    val session: Flow<Session?> = context.store.data.map { p ->
        val url = p[baseUrl]
        val t = p[token]
        val u = p[userId]
        if (url == null || t == null || u == null) null else Session(url, t, u, p[userName].orEmpty())
    }

    /** The newest change already notified; null until the first poll after pairing. */
    val notifiedSeq: Flow<Long?> = context.store.data.map { it[changesSeq] }

    /**
     * Whether 0.2's local "system colours" switch was on. The first start of 0.3 uploads the
     * palette, then clears the flag with [clearLegacySystemColors].
     */
    suspend fun legacySystemColors(): Boolean = context.store.data.first()[legacySystemColors] ?: false

    suspend fun clearLegacySystemColors() {
        context.store.edit { it.remove(legacySystemColors) }
    }

    /**
     * The token of the link this phone last paired or reset with. Android starts the app again
     * with the link it was first opened from (after a reboot, from recents), and that link is
     * used up by then.
     */
    private val usedLink = stringPreferencesKey("used_link_token")

    suspend fun usedLinkToken(): String? = context.store.data.first()[usedLink]

    suspend fun setUsedLinkToken(token: String) {
        context.store.edit { it[usedLink] = token }
    }

    suspend fun phoneColoursSent(): String? = context.store.data.first()[phoneColoursSent]

    suspend fun setPhoneColoursSent(print: String) {
        context.store.edit { it[phoneColoursSent] = print }
    }

    suspend fun save(session: Session) {
        context.store.edit {
            it[baseUrl] = session.baseUrl
            it[token] = session.token
            it[userId] = session.userId
            it[userName] = session.name
            it.remove(changesSeq)
            // Another account starts without them.
            it.remove(phoneColoursSent)
        }
    }

    suspend fun setName(name: String) {
        context.store.edit { it[userName] = name }
    }

    suspend fun setNotifiedSeq(seq: Long) {
        context.store.edit { it[changesSeq] = seq }
    }

    suspend fun clear() {
        context.store.edit { it.clear() }
    }
}
