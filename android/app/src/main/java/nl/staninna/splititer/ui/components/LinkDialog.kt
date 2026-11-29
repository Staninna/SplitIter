package nl.staninna.splititer.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R

/** A pairing or reset link to hand on: its QR code, the link, and copy and share buttons. */
@Composable
fun LinkDialog(title: String, explain: String, url: String, onDismiss: () -> Unit, onCopied: () -> Unit) {
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                QrCode(url, 240.dp)
                Text(explain, Modifier.padding(top = 12.dp))
                Text(url, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp).testTag("link_url"))
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        onClick = {
                            scope.launch {
                                clipboard.setClipEntry(clipEntry(url))
                                onCopied()
                            }
                        },
                        modifier = Modifier.testTag("link_copy"),
                    ) {
                        Icon(Icons.Outlined.ContentCopy, null)
                        Text(stringResource(R.string.copy), Modifier.padding(start = 8.dp))
                    }
                    OutlinedButton(onClick = { shareText(context, url) }, modifier = Modifier.testTag("link_share")) {
                        Icon(Icons.Outlined.Share, null)
                        Text(stringResource(R.string.share), Modifier.padding(start = 8.dp))
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss, modifier = Modifier.testTag("link_close")) { Text(stringResource(R.string.close)) } },
    )
}
