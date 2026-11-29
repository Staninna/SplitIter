package nl.staninna.splititer.domain

import java.math.BigDecimal
import java.util.Locale

/** IBAN without spaces, upper case. */
fun compactIban(iban: String): String = iban.filterNot { it.isWhitespace() }.uppercase(Locale.ROOT)

/** "NL91 ABNA 0417 1643 00": groups of four, the way people read them out. */
fun prettyIban(iban: String): String = compactIban(iban).chunked(4).joinToString(" ")

/**
 * The payload of an EPC QR code ("Girocode", SEPA credit transfer), version 002 without BIC, which
 * Dutch and most European banking apps scan. The amount is in euro cents, at most 999 999 999.99.
 */
fun epcPayload(name: String, iban: String, cents: Long, remittance: String): String? {
    if (cents !in 1..99_999_999_999L) return null
    val account = compactIban(iban)
    if (account.length !in 15..34) return null
    val lines = listOf(
        "BCD", "002", "1", "SCT",
        "",
        name.trim().take(70),
        account,
        "EUR" + BigDecimal.valueOf(cents, 2).toPlainString(),
        "",
        "",
        remittance.trim().take(140),
    )
    return lines.joinToString("\n").trimEnd('\n')
}
