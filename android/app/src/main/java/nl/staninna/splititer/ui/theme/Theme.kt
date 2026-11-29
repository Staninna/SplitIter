package nl.staninna.splititer.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf

/** Colours for money that comes back to you; owing uses the scheme's error colours. */
val LocalMoneyColors = staticCompositionLocalOf { LightMoney }

/**
 * Material 3 Expressive on the generated SplitIter scheme ([LightTokens], [DarkTokens] from
 * tools/gen-tokens.ts), not the wallpaper's colours, so the app matches the website.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SplitIterTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    CompositionLocalProvider(LocalMoneyColors provides if (dark) DarkMoney else LightMoney) {
        MaterialExpressiveTheme(
            colorScheme = if (dark) DarkTokens else LightTokens,
            motionScheme = MotionScheme.expressive(),
            content = content,
        )
    }
}
