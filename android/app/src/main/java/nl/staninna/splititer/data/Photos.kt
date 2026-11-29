package nl.staninna.splititer.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.math.max

/**
 * Receipt photos. A new photo goes to `files/outbox/` until it is uploaded (it is the user's data,
 * so it is in the backup), then to `files/photo-cache/` with the downloaded ones. The photo cache is
 * the one thing the backup rules leave out: the server has every photo.
 */
class Photos(private val context: Context) {
    private val outbox get() = File(context.filesDir, "outbox").apply { mkdirs() }
    private val cache get() = File(context.filesDir, PHOTO_CACHE).apply { mkdirs() }

    fun outboxFile(uuid: String) = File(outbox, "$uuid.jpg")
    private fun cacheFile(uuid: String) = File(cache, "$uuid.jpg")

    /**
     * Reads the picked or taken image, turns it upright, scales it to at most 1600 px on the long
     * side and re-encodes it as JPEG at 80 %. Re-encoding drops EXIF, GPS included. Returns the new
     * photo's UUID, its file in the outbox.
     */
    suspend fun import(uri: Uri): String = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "not an image" }
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
        val decoded = resolver.openInputStream(uri).use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: error("not an image")
        val rotation = runCatching {
            resolver.openInputStream(uri).use { input ->
                when (ExifInterface(input!!).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            }
        }.getOrDefault(0f)
        val longSide = max(decoded.width, decoded.height)
        val scale = if (longSide > MAX_SIDE) MAX_SIDE.toFloat() / longSide else 1f
        val matrix = Matrix().apply {
            postScale(scale, scale)
            postRotate(rotation)
        }
        val upright = if (scale == 1f && rotation == 0f) decoded
        else Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
        val bytes = ByteArrayOutputStream().use { out ->
            upright.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)
            out.toByteArray()
        }
        val uuid = UUID.randomUUID().toString()
        outboxFile(uuid).writeBytes(bytes)
        if (upright !== decoded) upright.recycle()
        decoded.recycle()
        uuid
    }

    /** After upload the photo moves to the cache, so it shows without downloading it again. */
    fun uploaded(uuid: String) {
        val from = outboxFile(uuid)
        if (from.exists() && !from.renameTo(cacheFile(uuid))) from.delete()
    }

    fun discard(uuid: String) {
        outboxFile(uuid).delete()
    }

    /** The photo's bytes: from the outbox, the cache, or the server (then cached). */
    suspend fun load(uuid: String, api: Api?): ByteArray? = withContext(Dispatchers.IO) {
        outboxFile(uuid).takeIf { it.exists() }?.let { return@withContext it.readBytes() }
        cacheFile(uuid).takeIf { it.exists() }?.let {
            it.setLastModified(System.currentTimeMillis())
            return@withContext it.readBytes()
        }
        val bytes = api?.photo(uuid) ?: return@withContext null
        cacheFile(uuid).writeBytes(bytes)
        bytes
    }

    /** Cached photos not looked at for a month go; they download again when needed. */
    fun trimCache() {
        val cutoff = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(30)
        cache.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.delete() }
    }

    fun clear() {
        outbox.deleteRecursively()
        cache.deleteRecursively()
    }

    companion object {
        const val PHOTO_CACHE = "photo-cache"
        const val MAX_SIDE = 1600
        const val QUALITY = 80
    }
}
