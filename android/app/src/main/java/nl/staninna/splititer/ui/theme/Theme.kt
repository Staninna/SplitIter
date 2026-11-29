package nl.staninna.splititer.ui.theme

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
import nl.staninna.splititer.data.AccentTheme
import nl.staninna.splititer.domain.argbOf

/** Colours for money that comes back to you; owing uses the scheme's error colours. */
val LocalMoneyColors = staticCompositionLocalOf { LightMoney }

/**
 * Material 3 Expressive on the generated SplitIter scheme ([LightTokens], [DarkTokens] from
 * tools/gen-tokens.ts) by default, so the app matches the website. With an
 * [accent], the colour roles come from the scheme the server made for it. With [system] on
 * Android 12 and newer, they come from the wallpaper instead; money keeps its default greens.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SplitIterTheme(accent: AccentTheme? = null, system: Boolean = false, content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val context = LocalContext.current
    val dynamic = system && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val roles = if (dynamic) null else if (dark) accent?.dark else accent?.light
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
