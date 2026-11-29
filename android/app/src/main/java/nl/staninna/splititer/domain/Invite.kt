package nl.staninna.splititer.domain

import java.net.URI

/**
 * A pairing link, `https://host[:port]/invite/<token>`, or a password reset link
 * (`/reset/<token>`, [reset] true), split into the server and the token.
 */
data class Invite(val baseUrl: String, val token: String, val reset: Boolean = false)

private val URL_IN_TEXT = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
private val INVITE_PATH = Regex("""^/(invite|reset)/([A-Za-z0-9_\-.~%]+)/?$""")

/**
 * Finds the pairing or reset link in [text], which may be a whole chat message, and reads it. The
 * server is the link's scheme, host and port: the same app works against any SplitIter server.
 */
fun parseInvite(text: String): Invite? {
    val candidate = URL_IN_TEXT.find(text.trim())?.value?.trimEnd('.', ',', ')', '>', '"', '\'') ?: return null
    val uri = runCatching { URI(candidate) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "https" && scheme != "http") return null
    val host = uri.host?.takeIf { it.isNotEmpty() } ?: return null
    val match = INVITE_PATH.find(uri.rawPath ?: return null) ?: return null
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return Invite("$scheme://${host.lowercase()}$port", match.groupValues[2], reset = match.groupValues[1] == "reset")
}

const val DEFAULT_SERVER = "https://splititer.stn.gg"

/**
 * The server for email sign-in, typed by hand: "splititer.stn.gg" becomes
 * "https://splititer.stn.gg". Any path is dropped. Null when it isn't a web address.
 */
fun normalizeServer(text: String): String? {
    val trimmed = text.trim().trimEnd('/')
    if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null
    val withScheme = if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(trimmed)) trimmed else "https://$trimmed"
    val uri = runCatching { URI(withScheme) }.getOrNull() ?: return null
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "https" && scheme != "http") return null
    val host = uri.host?.takeIf { it.isNotEmpty() } ?: return null
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return "$scheme://${host.lowercase()}$port"
}
