package nl.staninna.splititer.ui.profile

import android.os.Build
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.Wallpaper
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.toShape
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
import androidx.graphics.shapes.Morph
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
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.MorphShape
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.userMessage
import nl.staninna.splititer.ui.theme.wallpaperColours

private val PRESET_LABELS = listOf(
    R.string.colour_default, R.string.colour_teal, R.string.colour_blue, R.string.colour_indigo, R.string.colour_purple,
    R.string.colour_pink, R.string.colour_red, R.string.colour_orange, R.string.colour_brown,
)

private fun colorOf(hex: String) = Color(argbOf(hex) ?: 0xFF1E7A5F.toInt())

/**
 * The account's colour, the same on the website and every device: phone colours (the wallpaper
 * colours a phone sent), the nine presets from the website, or any colour. Switching away keeps the
 * phone colours, so either side can switch back. Needs the server.
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AccentSection(container: AppContainer, say: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val colour by container.colour.collectAsStateWithLifecycle(null)
    val system = colour?.system == true
    val current = colour?.accent.takeIf { !system }
    val shown = current ?: DEFAULT_ACCENT
    // Android 12 and newer reads its own wallpaper; older phones can switch to another phone's.
    val canWallpaper = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val phone = colour?.phone
    var custom by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }

    fun save(block: suspend () -> Result<Unit>) {
        saving = true
        scope.launch {
            block().onFailure { say(it.userMessage(context)) }
            saving = false
        }
    }

    // A preset or any colour shows instead of phone colours; those stay stored.
    fun pick(hex: String?) {
        val accent = hex?.takeIf { it != DEFAULT_ACCENT }
        if (!system && accent == current) return
        save { container.setAccent(accent) }
    }

    // On Android 12 and newer this phone's wallpaper, which makes it the source, also when another
    // phone was; below that, the phone colours another phone sent.
    fun usePhoneColours() {
        if (canWallpaper) {
            if (colour?.fromThisPhone == true) return
            val colours = wallpaperColours(context) ?: return
            save { container.useSystemColours(colours) }
        } else if (!system && phone != null) {
            save { container.selectSystemColours() }
        }
    }

    SectionHeader(stringResource(R.string.colour))
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(
                stringResource(R.string.colour_help),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            FlowRow(
                Modifier.padding(vertical = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                // Phone colours: on their stored primary, or this phone's own before it sent any.
                // Grey and off until a phone sent some, below Android 12.
                val wallpaper = remember(context) { if (canWallpaper) dynamicLightColorScheme(context).primary else null }
                val phoneColour = argbOf(phone?.primary)?.let { Color(it) } ?: wallpaper
                val available = phoneColour != null
                Swatch(
                    color = phoneColour ?: MaterialTheme.colorScheme.surfaceContainerHighest,
                    label = stringResource(R.string.colour_phone),
                    selected = system,
                    enabled = !saving && available,
                    tag = "accent_system",
                    icon = Icons.Outlined.Wallpaper,
                    iconTint = when {
                        phoneColour == null -> MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.38f)
                        phoneColour.luminance() > 0.5f -> Color.Black
                        else -> Color.White
                    },
                    onClick = ::usePhoneColours,
                )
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
            // Always says where phone colours come from, or how to get some.
            Text(
                if (phone != null) stringResource(R.string.colour_phone_from, phone.name) else stringResource(R.string.colour_phone_none),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("accent_system_note"),
            )
            if (current != null || system) {
                OutlinedButton(
                    onClick = { pick(null) },
                    enabled = !saving,
                    shapes = ButtonDefaults.shapes(),
                    modifier = Modifier.padding(top = 8.dp).testTag("accent_reset"),
                ) {
                    Icon(Icons.Outlined.RestartAlt, null, Modifier.size(ButtonDefaults.IconSize))
                    Text(stringResource(R.string.colour_reset), Modifier.padding(start = ButtonDefaults.IconSpacing))
                }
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

/** A colour to pick: a circle that morphs into a cookie shape with a check when it is the one. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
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
    val morph = remember { Morph(MaterialShapes.Circle, MaterialShapes.Cookie9Sided) }
    val progress by animateFloatAsState(if (selected) 1f else 0f, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "swatch")
    Box(
        Modifier
            .size(48.dp)
            .clip(MorphShape(morph, progress))
            .background(color)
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
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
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
        icon = {
            // The colour itself, large, on the shape a picked colour gets.
            Box(Modifier.size(72.dp).clip(MaterialShapes.Cookie9Sided.toShape()).background(colorOf(normAccent(text) ?: hex)))
        },
        title = { Text(stringResource(R.string.colour_custom)) },
        text = {
            Column(Modifier.fillMaxWidth()) {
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
                    shape = MaterialTheme.shapes.large,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("accent_hex"),
                )
            }
        },
        confirmButton = {
            DialogConfirmButton(stringResource(R.string.colour_use), onClick = { onPick(normAccent(text) ?: hex) }, modifier = Modifier.testTag("accent_use"))
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}
