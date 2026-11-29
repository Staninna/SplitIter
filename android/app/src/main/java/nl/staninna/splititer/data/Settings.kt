package nl.staninna.splititer.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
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
    private val systemColors = booleanPreferencesKey("system_colors")

    val session: Flow<Session?> = context.store.data.map { p ->
        val url = p[baseUrl]
        val t = p[token]
        val u = p[userId]
        if (url == null || t == null || u == null) null else Session(url, t, u, p[userName].orEmpty())
    }

    /** The newest change already notified; null until the first poll after pairing. */
    val notifiedSeq: Flow<Long?> = context.store.data.map { it[changesSeq] }

    /**
     * Whether the app takes the phone's wallpaper colours (Android 12 and newer) instead of an
     * accent. Only this phone knows: the server and the website can't render wallpaper colours.
     */
    val useSystemColors: Flow<Boolean> = context.store.data.map { it[systemColors] ?: false }

    suspend fun setSystemColors(on: Boolean) {
        context.store.edit { it[systemColors] = on }
    }

    suspend fun save(session: Session) {
        context.store.edit {
            it[baseUrl] = session.baseUrl
            it[token] = session.token
            it[userId] = session.userId
            it[userName] = session.name
            it.remove(changesSeq)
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
