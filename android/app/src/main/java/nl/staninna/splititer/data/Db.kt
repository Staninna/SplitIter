package nl.staninna.splititer.data

import android.content.Context
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

/** The last server response for a key ("ledgers", "ledger:<id>", ...), shown while offline. */
@Entity(tableName = "cache")
data class CacheRow(
    @PrimaryKey @ColumnInfo(name = "cache_key") val key: String,
    val json: String,
    @ColumnInfo(name = "saved_at") val savedAt: Long,
)

/**
 * An event made on this phone that the server doesn't have yet. [seq] is the upload order.
 * A failed event stays until the user drops it; it never uploads again by itself.
 */
@Entity(tableName = "queue", indices = [Index("ledger_id")])
data class QueuedEvent(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    @ColumnInfo(name = "ledger_id") val ledgerId: String,
    @ColumnInfo(name = "event_id") val eventId: String,
    val type: String,
    /** The event's `data` object as JSON. */
    val data: String,
    /** UUID of a photo in the outbox, uploaded before the event. */
    val photo: String? = null,
    val failed: Boolean = false,
    val error: String? = null,
    @ColumnInfo(name = "created_at") val createdAt: Long,
)

@Dao
interface CacheDao {
    @Query("SELECT * FROM cache WHERE cache_key = :key")
    fun observe(key: String): Flow<CacheRow?>

    @Query("SELECT * FROM cache WHERE cache_key = :key")
    suspend fun get(key: String): CacheRow?

    @Upsert
    suspend fun put(row: CacheRow)

    @Query("DELETE FROM cache WHERE cache_key = :key")
    suspend fun remove(key: String)

    @Query("DELETE FROM cache")
    suspend fun clear()
}

@Dao
interface QueueDao {
    @Insert
    suspend fun add(event: QueuedEvent): Long

    @Query("SELECT * FROM queue ORDER BY seq")
    fun observeAll(): Flow<List<QueuedEvent>>

    @Query("SELECT * FROM queue WHERE failed = 0 ORDER BY seq")
    suspend fun pending(): List<QueuedEvent>

    @Query("SELECT * FROM queue WHERE seq = :seq")
    suspend fun get(seq: Long): QueuedEvent?

    @Query("UPDATE queue SET failed = 1, error = :message WHERE seq = :seq")
    suspend fun markFailed(seq: Long, message: String)

    @Query("DELETE FROM queue WHERE seq = :seq")
    suspend fun remove(seq: Long)

    @Query("DELETE FROM queue")
    suspend fun clear()
}

@Database(entities = [CacheRow::class, QueuedEvent::class], version = 1, exportSchema = true)
abstract class AppDb : RoomDatabase() {
    abstract fun cache(): CacheDao
    abstract fun queue(): QueueDao

    companion object {
        fun open(context: Context): AppDb =
            Room.databaseBuilder(context, AppDb::class.java, "splititer.db").build()
    }
}
