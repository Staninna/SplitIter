package nl.staninna.splititer.domain

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccentTest {
    @Test
    fun normalisesLikeTheServer() {
        assertEquals("1e88e5", normAccent("#1E88E5"))
        assertEquals("1e88e5", normAccent(" 1e88e5 "))
        assertNull(normAccent("blue"))
        assertNull(normAccent("#12345"))
        assertNull(normAccent(null))
    }

    @Test
    fun presetsMatchTheWebsite() {
        assertEquals(9, ACCENT_PRESETS.size)
        assertEquals(DEFAULT_ACCENT, ACCENT_PRESETS.first())
        ACCENT_PRESETS.forEach { assertEquals(it, normAccent(it)) }
    }

    @Test
    fun hsvRoundTrips() {
        assertEquals("ff0000", hsvToHex(0f, 1f, 1f))
        assertEquals("00ff00", hsvToHex(120f, 1f, 1f))
        assertEquals("0000ff", hsvToHex(240f, 1f, 1f))
        assertEquals("ffffff", hsvToHex(200f, 0f, 1f))
        assertEquals("000000", hsvToHex(200f, 1f, 0f))
        for (hex in ACCENT_PRESETS) {
            val (h, s, v) = hexToHsv(hex)!!.toList()
            assertEquals(hex, hsvToHex(h, s, v))
        }
        assertArrayEquals(floatArrayOf(0f, 1f, 1f), hexToHsv("ff0000"), 0.001f)
        assertNull(hexToHsv("nope"))
    }

    @Test
    fun argbIsOpaque() {
        assertEquals(0xFF1E88E5.toInt(), argbOf("#1e88e5"))
        assertNull(argbOf("xyz"))
    }
}
