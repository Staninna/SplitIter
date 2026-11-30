package nl.staninna.splititer.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class MoneyTest {
    @Test
    fun digitsFollowTheCurrency() {
        assertEquals(2, Money.digits("EUR"))
        assertEquals(0, Money.digits("JPY"))
        assertEquals(3, Money.digits("BHD"))
        assertEquals(2, Money.digits("XYZ"))
    }

    @Test
    fun parsesCommaAndDotDecimals() {
        assertEquals(1250L, Money.parse("12,50", "EUR"))
        assertEquals(1250L, Money.parse("12.50", "EUR"))
        assertEquals(1250L, Money.parse("12,5", "EUR"))
        assertEquals(1200L, Money.parse("12", "EUR"))
        assertEquals(1200L, Money.parse("12,", "EUR"))
        assertEquals(50L, Money.parse(",5", "EUR"))
        assertEquals(5L, Money.parse("0.05", "EUR"))
        assertEquals(1250L, Money.parse(" 12,50 ", "EUR"))
    }

    @Test
    fun readsThousandsSeparators() {
        assertEquals(123456L, Money.parse("1.234,56", "EUR"))
        assertEquals(123456L, Money.parse("1,234.56", "EUR"))
        assertEquals(123400L, Money.parse("1.234", "EUR"))
        assertEquals(123400L, Money.parse("1,234", "EUR"))
        assertEquals(123456700L, Money.parse("1.234.567", "EUR"))
        assertEquals(123456L, Money.parse("1 234,56", "EUR"))
        assertEquals(123456L, Money.parse("1 234,56", "EUR"))
        assertEquals(123456L, Money.parse("1'234.56", "CHF"))
    }

    @Test
    fun threeDigitsAfterALoneSeparatorGroupThousands() {
        assertEquals(1234500L, Money.parse("12,345", "EUR"))
    }

    @Test
    fun aLoneSeparatorBeforeThreeDigitsIsDecimalWhenTheCurrencyHasThree() {
        assertEquals(1234L, Money.parse("1.234", "BHD"))
        assertEquals(1234L, Money.parse("1234", "JPY"))
        assertEquals(1234L, Money.parse("1.234", "JPY"))
    }

    @Test
    fun refusesWhatIsNotAPlainAmount() {
        assertNull(Money.parse("", "EUR"))
        assertNull(Money.parse("abc", "EUR"))
        assertNull(Money.parse("-5", "EUR"))
        assertNull(Money.parse("€5", "EUR"))
        assertNull(Money.parse("1,2,3", "EUR"))
        assertNull(Money.parse("1.2.3,4", "EUR"))
        assertNull(Money.parse("12.345.67", "EUR"))
        assertNull(Money.parse("0,001", "EUR"))
        assertNull(Money.parse("12,5", "JPY"))
        assertNull(Money.parse("1,23,45", "EUR"))
        assertNull(Money.parse("1.234,5,6", "EUR"))
        assertNull(Money.parse(".", "EUR"))
        assertNull(Money.parse("99999999999999", "EUR"))
    }

    @Test
    fun formatsWithTheLocaleAndAlwaysASpaceAfterTheCurrency() {
        val nl = Locale.forLanguageTag("nl-NL")
        val en = Locale.forLanguageTag("en-IE")
        assertEquals("€\u00a012,50", Money.format(1250, "EUR", nl))
        assertEquals("€\u00a012.50", Money.format(1250, "EUR", en))
        assertEquals("€\u00a01.234,56", Money.format(123456, "EUR", nl))
        assertEquals("CHF\u00a096.00", Money.format(9600, "CHF", en))
        assertEquals("¥\u00a01,234", Money.format(1234, "JPY", Locale.forLanguageTag("en-US")).replace("JP¥", "¥"))
        assertEquals("€\u00a00.05", Money.format(5, "EUR", en))
    }

    @Test
    fun negativeAmountsKeepTheirSign() {
        val en = Locale.forLanguageTag("en-IE")
        assertEquals("-€\u00a03.00", Money.format(-300, "EUR", en))
        assertEquals("€\u00a0-3,00", Money.format(-300, "EUR", Locale.forLanguageTag("nl-NL")).replace('\u2212', '-'))
    }

    @Test
    fun spacingLeavesASpaceThatIsThere() {
        assertEquals("CHF 96.00", Money.spaced("CHF 96.00", "CHF"))
        assertEquals("12,50\u00a0€", Money.spaced("12,50€", "€"))
    }

    @Test
    fun toInputRoundTrips() {
        val nl = Locale.forLanguageTag("nl-NL")
        val en = Locale.forLanguageTag("en-IE")
        assertEquals("1234,56", Money.toInput(123456, "EUR", nl))
        assertEquals("1234.56", Money.toInput(123456, "EUR", en))
        assertEquals("1234", Money.toInput(1234, "JPY", en))
        assertEquals("0,05", Money.toInput(5, "EUR", nl))
        for (minor in listOf(1L, 99L, 100L, 123456L, 99_999_999L)) {
            assertEquals(minor, Money.parse(Money.toInput(minor, "EUR", nl), "EUR"))
            assertEquals(minor, Money.parse(Money.toInput(minor, "EUR", en), "EUR"))
        }
    }
}
