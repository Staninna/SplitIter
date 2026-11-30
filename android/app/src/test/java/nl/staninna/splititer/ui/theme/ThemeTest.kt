package nl.staninna.splititer.ui.theme

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class ThemeTest {
    @Test
    fun noAccentIsTheGeneratedScheme() {
        assertSame(LightTokens, schemeFrom(null, LightTokens))
        assertSame(DarkMoney, moneyFrom(emptyMap(), DarkMoney))
    }

    @Test
    fun takesEveryRoleTheServerSent() {
        val scheme = schemeFrom(mapOf("primary" to "#0061a4", "surfaceContainerHighest" to "#dfe2eb", "tertiary" to "broken"), LightTokens)
        assertEquals(Color(0xFF0061A4), scheme.primary)
        assertEquals(Color(0xFFDFE2EB), scheme.surfaceContainerHighest)
        // A broken or missing role keeps the generated colour.
        assertEquals(LightTokens.tertiary, scheme.tertiary)
        assertEquals(LightTokens.error, scheme.error)
    }

    @Test
    fun aSchemeGoesUpAsEveryRoleAndComesBackTheSame() {
        val roles = DarkTokens.toRoles()
        // The names in server/src/theme.ts `roles`, all 36 of them.
        assertEquals(36, roles.size)
        assertTrue(roles.values.all { Regex("^#[0-9a-f]{6}$").matches(it) })
        assertEquals(roles, schemeFrom(roles, LightTokens).toRoles())
        assertEquals(DarkTokens.primary, schemeFrom(roles, LightTokens).primary)
    }

    @Test
    fun moneyColoursComeFromTheServerToo() {
        val money = moneyFrom(mapOf("positive" to "#1b6d24"), LightMoney)
        assertEquals(Color(0xFF1B6D24), money.positive)
        assertEquals(LightMoney.onPositive, money.onPositive)
    }
}
