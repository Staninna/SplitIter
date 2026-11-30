package nl.staninna.splititer.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import nl.staninna.splititer.R

/** The icon at the top of a dialog: on a Material shape, in the error colours for a destructive one. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DialogIcon(icon: ImageVector, destructive: Boolean = false) {
    val c = MaterialTheme.colorScheme
    ShapedBadge(
        MaterialShapes.Cookie9Sided.toShape(),
        if (destructive) c.errorContainer else c.secondaryContainer,
        size = 56.dp,
    ) {
        androidx.compose.material3.Icon(icon, null, tint = if (destructive) c.onErrorContainer else c.onSecondaryContainer)
    }
}

/** The confirming button of a dialog: filled, in the error colour when it deletes or takes away. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DialogConfirmButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, destructive: Boolean = false) {
    Button(
        onClick = onClick,
        enabled = enabled,
        shapes = ButtonDefaults.shapes(),
        colors = if (destructive) {
            ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError)
        } else {
            ButtonDefaults.buttonColors()
        },
        modifier = modifier,
    ) { Text(text) }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DialogDismissButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    TextButton(onClick = onClick, shapes = ButtonDefaults.shapes(), modifier = modifier) { Text(text) }
}

/** Asks for one line of text, like a new name. */
@Composable
fun TextInputDialog(
    title: String,
    label: String,
    initial: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
    maxLength: Int = 60,
    icon: ImageVector = Icons.Outlined.Edit,
    error: String? = null,
    supporting: String? = null,
    keyboard: KeyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    allowBlank: Boolean = false,
) {
    // The current text starts selected, so typing replaces it.
    var text by remember { mutableStateOf(TextFieldValue(initial, TextRange(0, initial.length))) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(icon) },
        title = { Text(title, textAlign = TextAlign.Center) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = if (it.text.length <= maxLength) it else it.copy(text = it.text.take(maxLength)) },
                label = { Text(label) },
                singleLine = true,
                isError = error != null,
                supportingText = (error ?: supporting)?.let { { Text(it) } },
                keyboardOptions = keyboard,
                shape = MaterialTheme.shapes.large,
                modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("text_input"),
            )
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.ok),
                onClick = { onConfirm(text.text.trim()) },
                enabled = allowBlank || text.text.isNotBlank(),
                modifier = Modifier.testTag("text_input_ok"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

/** "Are you sure?" with the action named on the button, and [dismiss] on the other one. */
@Composable
fun ConfirmDialog(
    title: String,
    text: String?,
    confirm: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    icon: ImageVector? = null,
    destructive: Boolean = false,
    dismiss: String = stringResource(R.string.cancel),
    /** More under the text, such as a warning. */
    extra: (@Composable () -> Unit)? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = icon?.let { { DialogIcon(it, destructive) } },
        title = { Text(title, textAlign = if (icon != null) TextAlign.Center else TextAlign.Start) },
        text = if (text == null && extra == null) null else {
            {
                Column {
                    text?.let { Text(it) }
                    extra?.invoke()
                }
            }
        },
        confirmButton = {
            DialogConfirmButton(
                confirm,
                onClick = {
                    onConfirm()
                    onDismiss()
                },
                destructive = destructive,
                modifier = Modifier.testTag("confirm_ok"),
            )
        },
        dismissButton = { DialogDismissButton(dismiss, onDismiss, Modifier.testTag("confirm_dismiss")) },
    )
}

/**
 * The (i) next to a tricky part: tapping it explains that part in one sentence, in a dialog.
 * [key] names it for tests and for the website's `dialog=hint&h=` address.
 */
@Composable
fun InfoHint(
    key: String,
    title: String,
    text: String,
    modifier: Modifier = Modifier,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    /** Takes 24 dp in a line of text; the 40 dp touch target overhangs it. */
    compact: Boolean = false,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    val button = @Composable { m: Modifier ->
        IconButton(onClick = { open = true }, modifier = m.size(40.dp).testTag("hint_$key")) {
            Icon(Icons.Outlined.Info, stringResource(R.string.hint_more), Modifier.size(20.dp), tint = tint)
        }
    }
    if (compact) {
        Box(modifier.size(24.dp), contentAlignment = Alignment.Center) { button(Modifier.requiredSize(40.dp)) }
    } else {
        button(modifier)
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            icon = { DialogIcon(Icons.Outlined.Info) },
            title = { Text(title, textAlign = TextAlign.Center) },
            text = { Text(text, Modifier.testTag("hint_text")) },
            confirmButton = { DialogConfirmButton(stringResource(R.string.ok), onClick = { open = false }, modifier = Modifier.testTag("hint_ok")) },
        )
    }
}

/** A bottom sheet with a title and its content in a column, kept clear of the navigation bar. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun Sheet(title: String, onDismiss: () -> Unit, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = state,
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = modifier,
    ) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.headlineSmallEmphasized,
                modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 8.dp),
            )
            content()
        }
    }
}
