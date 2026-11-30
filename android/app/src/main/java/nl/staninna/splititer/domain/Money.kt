package nl.staninna.splititer.domain

import java.math.BigDecimal
import java.math.BigInteger
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/**
 * Amounts are integer minor units of their currency. The app only formats and parses them; the
 * server does every sum and split.
 */
object Money {
    /** Anything above this is a typo, and stays far from Long overflow on the server. */
    const val MAX_MINOR = 1_000_000_000_000L

    /** Minor-unit digits of a currency: 2 for EUR, 0 for JPY, 3 for BHD. Unknown codes get 2. */
    fun digits(currency: String): Int =
        runCatching { Currency.getInstance(currency.uppercase(Locale.ROOT)).defaultFractionDigits }
            .getOrNull()?.takeIf { it >= 0 } ?: 2

    /**
     * "€ 12,50" in Dutch, "€ 12.50" and "CHF 96.00" in English: always a no-break space between
     * the currency and the number, as the website writes amounts. Negative amounts keep their sign
     * ("-€ 3.00").
     */
    fun format(minor: Long, currency: String, locale: Locale = Locale.getDefault()): String {
        val d = digits(currency)
        val nf = NumberFormat.getCurrencyInstance(locale)
        runCatching { nf.currency = Currency.getInstance(currency.uppercase(Locale.ROOT)) }
        nf.minimumFractionDigits = d
        nf.maximumFractionDigits = d
        val text = nf.format(BigDecimal.valueOf(minor, d))
        val symbol = (nf as? DecimalFormat)?.decimalFormatSymbols?.currencySymbol ?: return text
        return spaced(text, symbol)
    }

    private fun Char.isSpace() = isWhitespace() || this == '\u00a0' || this == '\u202f'

    /** Puts a no-break space where [symbol] touches a digit or the minus sign after it, or a digit before it. */
    internal fun spaced(text: String, symbol: String): String {
        val at = text.indexOf(symbol)
        if (at < 0 || symbol.isEmpty()) return text
        val end = at + symbol.length
        val after = text.getOrNull(end)
        if (after != null && !after.isSpace() && (after.isDigit() || after == '-' || after == '\u2212')) {
            return text.substring(0, end) + '\u00a0' + text.substring(end)
        }
        val before = text.getOrNull(at - 1)
        if (before != null && before.isDigit()) return text.substring(0, at) + '\u00a0' + text.substring(at)
        return text
    }

    /** The amount as the user would type it: "12,50" in Dutch, "12.50" in English, no grouping. */
    fun toInput(minor: Long, currency: String, locale: Locale = Locale.getDefault()): String {
        val d = digits(currency)
        val symbols = DecimalFormatSymbols.getInstance(locale)
        val format = DecimalFormat(if (d == 0) "0" else "0." + "0".repeat(d), symbols)
        format.isGroupingUsed = false
        return format.format(BigDecimal.valueOf(minor, d))
    }

    /**
     * Reads a typed amount into minor units, or null when it isn't a plain positive amount.
     *
     * Both comma and dot work as the decimal separator. With both present, the last one is the
     * decimal separator and the other groups thousands ("1.234,56", "1,234.56"). A lone separator
     * followed by exactly three digits groups thousands when the currency has fewer decimals
     * ("1.234" is 1234 euro), otherwise it is the decimal separator. More decimals than the
     * currency has is an error, not a rounding.
     */
    fun parse(text: String, currency: String): Long? {
        val d = digits(currency)
        val s = text.filterNot { it.isWhitespace() || it == ' ' || it == ' ' || it == '\'' }
        if (s.isEmpty() || s.any { !(it.isAsciiDigit() || it == ',' || it == '.') }) return null

        val lastComma = s.lastIndexOf(',')
        val lastDot = s.lastIndexOf('.')
        val decimalAt: Int
        val grouping: Char?
        when {
            lastComma >= 0 && lastDot >= 0 -> {
                decimalAt = maxOf(lastComma, lastDot)
                val decimalChar = s[decimalAt]
                if (s.count { it == decimalChar } > 1) return null
                grouping = if (decimalChar == ',') '.' else ','
            }
            lastComma >= 0 || lastDot >= 0 -> {
                val sep = if (lastComma >= 0) ',' else '.'
                val at = maxOf(lastComma, lastDot)
                val count = s.count { it == sep }
                val after = s.length - at - 1
                val before = s.substring(0, s.indexOf(sep))
                val looksGrouped = after == 3 && before.length in 1..3 && before[0] != '0'
                if (count > 1 || (looksGrouped && d < 3)) {
                    decimalAt = -1
                    grouping = sep
                } else {
                    decimalAt = at
                    grouping = null
                }
            }
            else -> {
                decimalAt = -1
                grouping = null
            }
        }

        val intText = if (decimalAt >= 0) s.substring(0, decimalAt) else s
        val fracText = if (decimalAt >= 0) s.substring(decimalAt + 1) else ""
        if (fracText.any { !it.isAsciiDigit() }) return null
        if (fracText.length > d) return null

        val intDigits = if (grouping != null && intText.contains(grouping)) {
            val groups = intText.split(grouping)
            if (groups.first().length !in 1..3 || groups.drop(1).any { it.length != 3 }) return null
            groups.joinToString("")
        } else {
            intText
        }
        if (intDigits.any { !it.isAsciiDigit() }) return null
        if (intDigits.isEmpty() && fracText.isEmpty()) return null

        val whole = if (intDigits.isEmpty()) BigInteger.ZERO else BigInteger(intDigits)
        val frac = if (d == 0) BigInteger.ZERO else BigInteger(fracText.padEnd(d, '0'))
        val minor = whole.multiply(BigInteger.TEN.pow(d)).add(frac)
        if (minor > BigInteger.valueOf(MAX_MINOR)) return null
        return minor.toLong()
    }

    private fun Char.isAsciiDigit() = this in '0'..'9'
}
