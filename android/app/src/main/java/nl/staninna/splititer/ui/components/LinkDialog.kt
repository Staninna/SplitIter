package nl.staninna.splititer.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Share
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R

/** A QR code on a white rounded card with a little margin, readable in dark mode too. */
@Composable
fun QrCard(text: String, size: androidx.compose.ui.unit.Dp = 220.dp) {
    Surface(shape = MaterialTheme.shapes.extraLarge, color = androidx.compose.ui.graphics.Color.White) {
        QrCode(text, size, Modifier.padding(12.dp))
    }
}

/**
 * A pairing or reset link to hand on: its QR code, the link, and copy and share buttons. With
 * [onSend], an invite: a Send invite button leads on to a ready-made message.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun LinkDialog(title: String, explain: String, url: String, onDismiss: () -> Unit, onCopied: () -> Unit, onSend: (() -> Unit)? = null) {
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) },
        text = {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                QrCard(url)
                Text(explain, textAlign = TextAlign.Center)
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                    Text(
                        url,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp).testTag("link_url"),
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton(
                        onClick = {
                            scope.launch {
                                clipboard.setClipEntry(clipEntry(url))
                                onCopied()
                            }
                        },
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("link_copy"),
                    ) {
                        Icon(Icons.Outlined.ContentCopy, null, Modifier.size(ButtonDefaults.IconSize))
                        Text(stringResource(R.string.copy), Modifier.padding(start = ButtonDefaults.IconSpacing))
                    }
                    FilledTonalButton(onClick = { shareText(context, url) }, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("link_share")) {
                        Icon(Icons.Outlined.Share, null, Modifier.size(ButtonDefaults.IconSize))
                        Text(stringResource(R.string.share), Modifier.padding(start = ButtonDefaults.IconSpacing))
                    }
                }
                if (onSend != null) {
                    Button(onClick = onSend, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("link_send")) {
                        Icon(Icons.AutoMirrored.Outlined.Send, null, Modifier.size(ButtonDefaults.IconSize))
                        Text(stringResource(R.string.invite_send), Modifier.padding(start = ButtonDefaults.IconSpacing))
                    }
                }
            }
        },
        confirmButton = { DialogConfirmButton(stringResource(R.string.close), onDismiss, Modifier.testTag("link_close")) },
    )
}
