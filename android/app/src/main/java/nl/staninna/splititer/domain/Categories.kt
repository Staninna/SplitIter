package nl.staninna.splititer.domain

/**
 * The built-in categories as the server knows them. The server sends them with every ledger; the
 * app needs its own copy only for a ledger made offline that the server hasn't seen yet.
 */
val BUILTIN_CATEGORIES: List<Pair<String, String>> = listOf(
    "groceries" to "🛒",
    "eating_out" to "🍽️",
    "transport" to "🚆",
    "stay" to "🏨",
    "activities" to "🎟️",
    "household" to "🏠",
    "bills" to "🧾",
    "gifts" to "🎁",
    "other" to "📦",
)
