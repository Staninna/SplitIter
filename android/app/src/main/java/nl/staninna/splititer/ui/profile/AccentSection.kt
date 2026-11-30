package nl.staninna.splititer.ui.profile

import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Wallpaper
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.domain.ACCENT_PRESETS
import nl.staninna.splititer.domain.DEFAULT_ACCENT
import nl.staninna.splititer.domain.argbOf
import nl.staninna.splititer.domain.hexToHsv
import nl.staninna.splititer.domain.hsvToHex
import nl.staninna.splititer.domain.normAccent
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.userMessage
import nl.staninna.splititer.ui.theme.wallpaperColours

private val PRESET_LABELS = listOf(
    R.string.colour_default, R.string.colour_teal, R.string.colour_blue, R.string.colour_indigo, R.string.colour_purple,
    R.string.colour_pink, R.string.colour_red, R.string.colour_orange, R.string.colour_brown,
)

private fun colorOf(hex: String) = Color(argbOf(hex) ?: 0xFF1E7A5F.toInt())

/**
 * The account's colour, the same on the website and every device: the nine presets from the
 * website, any colour, or (Android 12 and newer) this phone's wallpaper colours. Needs the server.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AccentSection(container: AppContainer, say: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val colour by container.colour.collectAsStateWithLifecycle(null)
    val system = colour?.system == true
    val here = colour?.fromThisPhone == true
    val current = colour?.accent.takeIf { !system }
    val shown = current ?: DEFAULT_ACCENT
    val canSystem = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    var custom by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }

    fun save(block: suspend () -> Result<Unit>) {
        saving = true
        scope.launch {
            block().onFailure { say(it.userMessage(context)) }
            saving = false
        }
    }

    // A preset or any colour replaces system colours too.
    fun pick(hex: String?) {
        val accent = hex?.takeIf { it != DEFAULT_ACCENT }
        if (!system && accent == current) return
        save { container.setAccent(accent) }
    }

    // This phone becomes the source, also when another phone was.
    fun useWallpaper() {
        if (here) return
        val colours = wallpaperColours(context) ?: return
        save { container.useSystemColours(colours) }
    }

    SectionTitle(stringResource(R.string.colour))
    Column(Modifier.padding(horizontal = 16.dp)) {
        Text(
            stringResource(R.string.colour_help),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        FlowRow(
            Modifier.padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (canSystem) {
                val wallpaper = remember(context) { dynamicLightColorScheme(context).primary }
                Swatch(
                    color = wallpaper,
                    label = stringResource(R.string.colour_system),
                    selected = here,
                    enabled = !saving,
                    tag = "accent_system",
                    icon = if (here) null else Icons.Outlined.Wallpaper,
                    iconTint = Color.White,
                    onClick = ::useWallpaper,
                )
            }
            ACCENT_PRESETS.forEachIndexed { i, hex ->
                Swatch(
                    color = colorOf(hex),
                    label = stringResource(PRESET_LABELS[i]),
                    selected = !system && hex == shown,
                    enabled = !saving,
                    tag = "accent_$hex",
                    onClick = { pick(hex) },
                )
            }
            val isCustom = shown !in ACCENT_PRESETS
            Swatch(
                color = if (isCustom) colorOf(shown) else MaterialTheme.colorScheme.surfaceContainerHighest,
                label = stringResource(R.string.colour_custom),
                selected = !system && isCustom,
                enabled = !saving,
                tag = "accent_custom",
                icon = if (isCustom) null else Icons.Outlined.Palette,
                onClick = { custom = true },
            )
        }
        if (system) {
            // Another phone's wallpaper shows here as it came; below Android 12 too.
            Text(
                if (here) stringResource(R.string.colour_system_help)
                else stringResource(R.string.colour_system_from, colour?.device?.name ?: "?"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("accent_system_note"),
            )
        }
        if (current != null || system) {
            TextButton(onClick = { pick(null) }, enabled = !saving, modifier = Modifier.testTag("accent_reset")) {
                Text(stringResource(R.string.colour_reset))
            }
        }
    }

    if (custom) {
        CustomColourDialog(
            initial = shown,
            onDismiss = { custom = false },
            onPick = {
                custom = false
                pick(it)
            },
        )
    }
}

@Composable
private fun Swatch(
    color: Color,
    label: String,
    selected: Boolean,
    enabled: Boolean,
    tag: String,
    onClick: () -> Unit,
    icon: ImageVector? = null,
    iconTint: Color? = null,
) {
    val onColor = if (color.luminance() > 0.5f) Color.Black else Color.White
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(color)
            .then(if (selected) Modifier.border(3.dp, MaterialTheme.colorScheme.onSurface, CircleShape) else Modifier)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = label }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        when {
            selected -> Icon(Icons.Outlined.Check, null, tint = onColor)
            icon != null -> Icon(icon, null, tint = iconTint ?: MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Hue, saturation and brightness sliders, or six hex digits typed in. */
@Composable
private fun CustomColourDialog(initial: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val start = remember { hexToHsv(initial) ?: floatArrayOf(160f, 0.75f, 0.48f) }
    var hue by remember { mutableFloatStateOf(start[0]) }
    var sat by remember { mutableFloatStateOf(start[1]) }
    var value by remember { mutableFloatStateOf(start[2]) }
    var text by remember { mutableStateOf(initial) }
    val hex = hsvToHex(hue, sat, value)

    fun fromSliders() {
        text = hsvToHex(hue, sat, value)
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.colour_custom)) },
        text = {
            Column(Modifier.fillMaxWidth()) {
                Box(
                    Modifier.fillMaxWidth().height(56.dp).clip(MaterialTheme.shapes.large).background(colorOf(hex)),
                )
                Text(stringResource(R.string.colour_hue), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 12.dp))
                Slider(value = hue, onValueChange = { hue = it; fromSliders() }, valueRange = 0f..359f, modifier = Modifier.testTag("accent_hue"))
                Text(stringResource(R.string.colour_saturation), style = MaterialTheme.typography.labelLarge)
                Slider(value = sat, onValueChange = { sat = it; fromSliders() }, modifier = Modifier.testTag("accent_saturation"))
                Text(stringResource(R.string.colour_brightness), style = MaterialTheme.typography.labelLarge)
                Slider(value = value, onValueChange = { value = it; fromSliders() }, modifier = Modifier.testTag("accent_brightness"))
                OutlinedTextField(
                    value = text,
                    onValueChange = { typed ->
                        text = typed.removePrefix("#").take(6)
                        hexToHsv(text)?.let {
                            hue = it[0]
                            sat = it[1]
                            value = it[2]
                        }
                    },
                    prefix = { Text("#") },
                    label = { Text(stringResource(R.string.colour_hex)) },
                    isError = normAccent(text) == null,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("accent_hex"),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onPick(normAccent(text) ?: hex) }, modifier = Modifier.testTag("accent_use")) {
                Text(stringResource(R.string.colour_use))
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}
