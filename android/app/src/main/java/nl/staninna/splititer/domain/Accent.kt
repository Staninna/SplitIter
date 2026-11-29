package nl.staninna.splititer.domain

import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** The default seed colour; choosing it stores no accent. */
const val DEFAULT_ACCENT = "1e7a5f"

/** The presets on the website's profile page (`ACCENTS` in server/src/web/routes.tsx), default first. */
val ACCENT_PRESETS = listOf("1e7a5f", "00838f", "1e88e5", "3f51b5", "7e57c2", "d81b60", "c62828", "ef6c00", "795548")

/** An accent as the server stores it: six lower-case hex digits, or null when [input] isn't one. */
fun normAccent(input: String?): String? {
    val s = input.orEmpty().trim().removePrefix("#").lowercase(Locale.ROOT)
    return if (Regex("^[0-9a-f]{6}$").matches(s)) s else null
}

/** "#rrggbb" or "rrggbb" as an opaque ARGB int, or null. */
fun argbOf(hex: String?): Int? = normAccent(hex)?.toInt(16)?.or(0xFF shl 24)

/** Hue (0 to 360), saturation and value (0 to 1) as six hex digits. */
fun hsvToHex(hue: Float, saturation: Float, value: Float): String {
    val h = ((hue % 360f) + 360f) % 360f
    val s = saturation.coerceIn(0f, 1f)
    val v = value.coerceIn(0f, 1f)
    val c = v * s
    val x = c * (1 - abs((h / 60f) % 2 - 1))
    val m = v - c
    val (r, g, b) = when {
        h < 60 -> Triple(c, x, 0f)
        h < 120 -> Triple(x, c, 0f)
        h < 180 -> Triple(0f, c, x)
        h < 240 -> Triple(0f, x, c)
        h < 300 -> Triple(x, 0f, c)
        else -> Triple(c, 0f, x)
    }
    fun byte(f: Float) = ((f + m) * 255f).roundToInt().coerceIn(0, 255)
    return "%02x%02x%02x".format(byte(r), byte(g), byte(b))
}

/** Six hex digits as hue, saturation and value; null when it isn't a colour. */
fun hexToHsv(hex: String): FloatArray? {
    val n = normAccent(hex)?.toInt(16) ?: return null
    val r = (n shr 16 and 0xFF) / 255f
    val g = (n shr 8 and 0xFF) / 255f
    val b = (n and 0xFF) / 255f
    val max = maxOf(r, g, b)
    val min = minOf(r, g, b)
    val d = max - min
    val h = when {
        d == 0f -> 0f
        max == r -> 60f * (((g - b) / d) % 6f)
        max == g -> 60f * ((b - r) / d + 2f)
        else -> 60f * ((r - g) / d + 4f)
    }.let { if (it < 0f) it + 360f else it }
    val s = if (max == 0f) 0f else d / max
    return floatArrayOf(h, s, max)
}
