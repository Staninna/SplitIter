package nl.staninna.splititer.ui.admin

import android.content.Context
import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.clipEntry
import nl.staninna.splititer.ui.components.shareText
import java.util.Locale

/**
 * The ready-made invite message for [name] from [admin], in [language] ("en" or "nl") whatever
 * language the app is in: read through a context with that locale.
 */
fun inviteMessage(context: Context, language: String, name: String, admin: String, url: String): String {
    val config = Configuration(context.resources.configuration).apply { setLocale(Locale.forLanguageTag(language)) }
    return context.createConfigurationContext(config).getString(R.string.invite_message, name, admin, url)
}

/**
 * Send an invite: the message for [name] with [admin]'s name and the link, in the language the
 * admin picks (the app's own to start with), to the share sheet or the clipboard.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun InviteSendDialog(name: String, admin: String, url: String, onDismiss: () -> Unit, onCopied: () -> Unit) {
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val appLanguage = LocalResources.current.configuration.locales[0].language
    var language by rememberSaveable { mutableStateOf(if (appLanguage == "nl") "nl" else "en") }
    val message = remember(language, name, admin, url) { inviteMessage(context, language, name, admin, url) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.AutoMirrored.Outlined.Send) },
        title = { Text(stringResource(R.string.invite_send), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    stringResource(R.string.invite_send_language),
                    style = MaterialTheme.typography.titleSmallEmphasized,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                // Language names stay in their own language, as on the profile page.
                ConnectedChoice(
                    options = listOf("en" to "English", "nl" to "Nederlands"),
                    selected = language,
                    onSelect = { language = it },
                    modifier = Modifier.fillMaxWidth(),
                    tagPrefix = "invite_send_lang",
                )
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                    Text(
                        message,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).testTag("invite_send_message"),
                    )
                }
                FilledTonalButton(
                    onClick = {
                        scope.launch {
                            clipboard.setClipEntry(clipEntry(message))
                            onCopied()
                        }
                    },
                    shapes = ButtonDefaults.shapes(),
                    modifier = Modifier.testTag("invite_send_copy"),
                ) {
                    Icon(Icons.Outlined.ContentCopy, null, Modifier.size(ButtonDefaults.IconSize))
                    Text(stringResource(R.string.copy), Modifier.padding(start = ButtonDefaults.IconSpacing))
                }
            }
        },
        confirmButton = {
            Button(onClick = { shareText(context, message) }, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("invite_send_button")) {
                Icon(Icons.AutoMirrored.Outlined.Send, null, Modifier.size(ButtonDefaults.IconSize))
                Text(stringResource(R.string.invite_send_button), Modifier.padding(start = ButtonDefaults.IconSpacing))
            }
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.close), onDismiss) },
        modifier = Modifier.testTag("invite_send_dialog"),
    )
}
