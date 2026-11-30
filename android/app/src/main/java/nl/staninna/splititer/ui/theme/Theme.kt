package nl.staninna.splititer.ui.theme

import android.content.Context
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.ui.platform.LocalContext
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import nl.staninna.splititer.data.AccountColour
import nl.staninna.splititer.data.SystemColours
import nl.staninna.splititer.domain.argbOf

/** Colours for money that comes back to you; owing uses the scheme's error colours. */
val LocalMoneyColors = staticCompositionLocalOf { LightMoney }

/**
 * Material 3 Expressive on the generated SplitIter scheme ([LightTokens], [DarkTokens] from
 * tools/gen-tokens.ts) by default, so the app matches the website. With an account [colour], the
 * roles are the ones the server sent, as-is: a seed's scheme, or system colours another phone read
 * from its wallpaper. On the phone that sent system colours (Android 12 and newer) they come
 * straight from the wallpaper, so a new wallpaper shows before the upload. Money keeps its greens.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SplitIterTheme(colour: AccountColour? = null, content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val context = LocalContext.current
    val dynamic = colour?.fromThisPhone == true && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val roles = if (dynamic) null else if (dark) colour?.dark else colour?.light
    val scheme = remember(roles, dark, dynamic) {
        when {
            dynamic && dark -> dynamicDarkColorScheme(context)
            dynamic -> dynamicLightColorScheme(context)
            else -> schemeFrom(roles, if (dark) DarkTokens else LightTokens)
        }
    }
    val money = remember(roles, dark) { moneyFrom(roles, if (dark) DarkMoney else LightMoney) }
    CompositionLocalProvider(LocalMoneyColors provides money) {
        MaterialExpressiveTheme(
            colorScheme = scheme,
            motionScheme = MotionScheme.expressive(),
            content = content,
        )
    }
}

private fun Map<String, String>.color(name: String, fallback: Color): Color = argbOf(this[name])?.let { Color(it) } ?: fallback

/** [base] with every role the server sent replaced; a missing or broken role keeps the base colour. */
fun schemeFrom(roles: Map<String, String>?, base: ColorScheme): ColorScheme {
    if (roles.isNullOrEmpty()) return base
    val r = roles
    return base.copy(
        primary = r.color("primary", base.primary),
        onPrimary = r.color("onPrimary", base.onPrimary),
        primaryContainer = r.color("primaryContainer", base.primaryContainer),
        onPrimaryContainer = r.color("onPrimaryContainer", base.onPrimaryContainer),
        inversePrimary = r.color("inversePrimary", base.inversePrimary),
        secondary = r.color("secondary", base.secondary),
        onSecondary = r.color("onSecondary", base.onSecondary),
        secondaryContainer = r.color("secondaryContainer", base.secondaryContainer),
        onSecondaryContainer = r.color("onSecondaryContainer", base.onSecondaryContainer),
        tertiary = r.color("tertiary", base.tertiary),
        onTertiary = r.color("onTertiary", base.onTertiary),
        tertiaryContainer = r.color("tertiaryContainer", base.tertiaryContainer),
        onTertiaryContainer = r.color("onTertiaryContainer", base.onTertiaryContainer),
        background = r.color("background", base.background),
        onBackground = r.color("onBackground", base.onBackground),
        surface = r.color("surface", base.surface),
        onSurface = r.color("onSurface", base.onSurface),
        surfaceVariant = r.color("surfaceVariant", base.surfaceVariant),
        onSurfaceVariant = r.color("onSurfaceVariant", base.onSurfaceVariant),
        surfaceTint = r.color("surfaceTint", base.surfaceTint),
        inverseSurface = r.color("inverseSurface", base.inverseSurface),
        inverseOnSurface = r.color("inverseOnSurface", base.inverseOnSurface),
        error = r.color("error", base.error),
        onError = r.color("onError", base.onError),
        errorContainer = r.color("errorContainer", base.errorContainer),
        onErrorContainer = r.color("onErrorContainer", base.onErrorContainer),
        outline = r.color("outline", base.outline),
        outlineVariant = r.color("outlineVariant", base.outlineVariant),
        scrim = r.color("scrim", base.scrim),
        surfaceBright = r.color("surfaceBright", base.surfaceBright),
        surfaceContainer = r.color("surfaceContainer", base.surfaceContainer),
        surfaceContainerHigh = r.color("surfaceContainerHigh", base.surfaceContainerHigh),
        surfaceContainerHighest = r.color("surfaceContainerHighest", base.surfaceContainerHighest),
        surfaceContainerLow = r.color("surfaceContainerLow", base.surfaceContainerLow),
        surfaceContainerLowest = r.color("surfaceContainerLowest", base.surfaceContainerLowest),
        surfaceDim = r.color("surfaceDim", base.surfaceDim),
    )
}

/**
 * Every colour role of this scheme by its name in server/src/theme.ts `roles`, as "#rrggbb": what
 * a phone uploads for system colours. [schemeFrom] reads the same names back.
 */
fun ColorScheme.toRoles(): Map<String, String> {
    fun hex(c: Color) = String.format(java.util.Locale.ROOT, "#%06x", c.toArgb() and 0xFFFFFF)
    return mapOf(
        "primary" to hex(primary),
        "onPrimary" to hex(onPrimary),
        "primaryContainer" to hex(primaryContainer),
        "onPrimaryContainer" to hex(onPrimaryContainer),
        "inversePrimary" to hex(inversePrimary),
        "secondary" to hex(secondary),
        "onSecondary" to hex(onSecondary),
        "secondaryContainer" to hex(secondaryContainer),
        "onSecondaryContainer" to hex(onSecondaryContainer),
        "tertiary" to hex(tertiary),
        "onTertiary" to hex(onTertiary),
        "tertiaryContainer" to hex(tertiaryContainer),
        "onTertiaryContainer" to hex(onTertiaryContainer),
        "background" to hex(background),
        "onBackground" to hex(onBackground),
        "surface" to hex(surface),
        "onSurface" to hex(onSurface),
        "surfaceVariant" to hex(surfaceVariant),
        "onSurfaceVariant" to hex(onSurfaceVariant),
        "surfaceTint" to hex(surfaceTint),
        "inverseSurface" to hex(inverseSurface),
        "inverseOnSurface" to hex(inverseOnSurface),
        "error" to hex(error),
        "onError" to hex(onError),
        "errorContainer" to hex(errorContainer),
        "onErrorContainer" to hex(onErrorContainer),
        "outline" to hex(outline),
        "outlineVariant" to hex(outlineVariant),
        "scrim" to hex(scrim),
        "surfaceBright" to hex(surfaceBright),
        "surfaceContainer" to hex(surfaceContainer),
        "surfaceContainerHigh" to hex(surfaceContainerHigh),
        "surfaceContainerHighest" to hex(surfaceContainerHighest),
        "surfaceContainerLow" to hex(surfaceContainerLow),
        "surfaceContainerLowest" to hex(surfaceContainerLowest),
        "surfaceDim" to hex(surfaceDim),
    )
}

/** This phone's wallpaper schemes, light and dark, every role; null below Android 12. */
fun wallpaperColours(context: Context): SystemColours? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
    return SystemColours(dynamicLightColorScheme(context).toRoles(), dynamicDarkColorScheme(context).toRoles())
}

/** The money colours stay green whatever the accent; the server sends them all the same. */
fun moneyFrom(roles: Map<String, String>?, base: MoneyColors): MoneyColors {
    if (roles.isNullOrEmpty()) return base
    return MoneyColors(
        positive = roles.color("positive", base.positive),
        onPositive = roles.color("onPositive", base.onPositive),
        positiveContainer = roles.color("positiveContainer", base.positiveContainer),
        onPositiveContainer = roles.color("onPositiveContainer", base.onPositiveContainer),
    )
}
