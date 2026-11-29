package nl.staninna.splititer.ui.profile

import android.app.Activity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.AppLocale
import nl.staninna.splititer.data.Device
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.Me
import nl.staninna.splititer.data.Session
import nl.staninna.splititer.domain.prettyIban
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.QrCode
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.clipEntry
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.shareText
import nl.staninna.splititer.ui.components.userMessage

/** Name, IBAN, language, password, devices and pairing another device. Needs the server. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileScreen(container: AppContainer, session: Session, onBack: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val me by container.me.collectAsStateWithLifecycle(null)
    var devices by remember { mutableStateOf<List<Device>?>(null) }
    var revoking by remember { mutableStateOf<Device?>(null) }
    var inviteUrl by remember { mutableStateOf<String?>(null) }

    fun say(text: String) {
        scope.launch { snackbar.showSnackbar(text) }
    }

    fun loadDevices() {
        scope.launch {
            container.online { it.devices() }.onSuccess { devices = it }.onFailure { say(it.userMessage(context)) }
        }
    }
    LaunchedEffect(Unit) {
        container.refreshHome()
        loadDevices()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.profile)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            me?.let { ProfileForm(container, it, ::say) }

            SectionTitle(stringResource(R.string.language))
            val current = AppLocale.current(context)
            ConnectedChoice(
                options = listOf(
                    "" to stringResource(R.string.language_phone),
                    "en" to "English",
                    "nl" to "Nederlands",
                ),
                selected = current.orEmpty(),
                onSelect = { tag ->
                    val locale = tag.ifEmpty { null }
                    scope.launch {
                        val patch = buildJsonObject { put("locale", locale?.let { JsonPrimitive(it) } ?: JsonNull) }
                        container.online { it.patchMe(patch) }
                            .onSuccess { container.refreshHome() }
                            .onFailure { say(it.userMessage(context)) }
                        AppLocale.set(context as? Activity, context, locale)
                    }
                },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                tagPrefix = "language",
            )

            me?.let { PasswordSection(container, it, ::say) }

            SectionTitle(stringResource(R.string.devices))
            devices?.forEach { d ->
                ListItem(
                    headlineContent = { Text(if (d.current) stringResource(R.string.this_device, d.name) else d.name) },
                    supportingContent = {
                        Text(stringResource(R.string.device_seen, formatDateTime(d.lastSeenAt ?: d.createdAt)))
                    },
                    trailingContent = {
                        TextButton(onClick = { revoking = d }) { Text(stringResource(if (d.current) R.string.sign_out else R.string.revoke)) }
                    },
                )
            }
            FilledTonalButton(
                onClick = {
                    scope.launch {
                        container.online { it.invite() }.onSuccess { inviteUrl = it.url }.onFailure { say(it.userMessage(context)) }
                    }
                },
                modifier = Modifier.padding(16.dp).testTag("pair_other"),
            ) { Text(stringResource(R.string.pair_other_device)) }

            SectionTitle(stringResource(R.string.server))
            Text(session.baseUrl, Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodyMedium)
            Column(Modifier.padding(bottom = 32.dp)) {}
        }
    }

    revoking?.let { d ->
        ConfirmDialog(
            title = stringResource(if (d.current) R.string.sign_out_title else R.string.revoke_title, d.name),
            text = stringResource(if (d.current) R.string.sign_out_text else R.string.revoke_text),
            confirm = stringResource(if (d.current) R.string.sign_out else R.string.revoke),
            onDismiss = { revoking = null },
            onConfirm = {
                scope.launch {
                    val result = container.online { it.revokeDevice(d.id) }
                    if (d.current) {
                        // Signing out works offline too: this phone forgets the token either way.
                        container.signOut(revoked = false)
                    } else {
                        result.onSuccess { loadDevices() }.onFailure { say(it.userMessage(context)) }
                    }
                }
            },
        )
    }

    inviteUrl?.let { url -> InviteDialog(url, onDismiss = { inviteUrl = null }, onCopied = { say(resources.getString(R.string.link_copied)) }) }
}

@Composable
private fun ProfileForm(container: AppContainer, me: Me, say: (String) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    var name by rememberSaveable(me.id) { mutableStateOf(me.name) }
    var iban by rememberSaveable(me.id) { mutableStateOf(me.iban?.let(::prettyIban).orEmpty()) }
    var saving by remember { mutableStateOf(false) }
    var ibanError by remember { mutableStateOf<String?>(null) }
    SectionTitle(stringResource(R.string.you))
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = name,
            onValueChange = { name = it.take(60) },
            label = { Text(stringResource(R.string.your_name)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            modifier = Modifier.fillMaxWidth().testTag("profile_name"),
        )
        OutlinedTextField(
            value = iban,
            onValueChange = {
                iban = it.take(42)
                ibanError = null
            },
            label = { Text(stringResource(R.string.iban)) },
            supportingText = { Text(ibanError ?: stringResource(R.string.iban_hint)) },
            isError = ibanError != null,
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
            modifier = Modifier.fillMaxWidth().testTag("profile_iban"),
        )
        me.email?.let { Text(stringResource(R.string.email_is, it), style = MaterialTheme.typography.bodyMedium) }
        Button(
            onClick = {
                saving = true
                scope.launch {
                    val patch = buildJsonObject {
                        put("name", JsonPrimitive(name.trim()))
                        put("iban", if (iban.isBlank()) JsonNull else JsonPrimitive(iban))
                    }
                    container.online { it.patchMe(patch) }
                        .onSuccess { updated ->
                            container.settings.setName(updated.name)
                            container.refreshHome()
                            iban = updated.iban?.let(::prettyIban).orEmpty()
                            say(resources.getString(R.string.saved))
                        }
                        .onFailure { e ->
                            if (e is HttpError && e.status == 422 && e.message?.contains("IBAN", ignoreCase = true) == true) {
                                ibanError = resources.getString(R.string.iban_invalid)
                            } else {
                                say(e.userMessage(context))
                            }
                        }
                    saving = false
                }
            },
            enabled = name.isNotBlank() && !saving,
            modifier = Modifier.testTag("profile_save"),
        ) { Text(stringResource(R.string.save)) }
    }
}

@Composable
private fun PasswordSection(container: AppContainer, me: Me, say: (String) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    SectionTitle(stringResource(R.string.password))
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            stringResource(if (me.hasPassword) R.string.password_change_explain else R.string.password_set_explain),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (me.hasPassword) {
            OutlinedTextField(
                value = current,
                onValueChange = {
                    current = it
                    error = null
                },
                label = { Text(stringResource(R.string.password_current)) },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        OutlinedTextField(
            value = new,
            onValueChange = {
                new = it
                error = null
            },
            label = { Text(stringResource(R.string.password_new)) },
            supportingText = { Text(error ?: stringResource(R.string.password_rule)) },
            isError = error != null,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedButton(
            onClick = {
                if (new.length < 8) {
                    error = resources.getString(R.string.password_too_short)
                    return@OutlinedButton
                }
                saving = true
                scope.launch {
                    container.online { it.changePassword(if (me.hasPassword) current else null, new) }
                        .onSuccess {
                            current = ""
                            new = ""
                            container.refreshHome()
                            say(resources.getString(R.string.password_saved))
                        }
                        .onFailure { e ->
                            error = when {
                                e is HttpError && e.code == "wrong_password" -> resources.getString(R.string.password_wrong)
                                e is HttpError && e.status == 422 -> resources.getString(R.string.password_too_short)
                                else -> e.userMessage(context)
                            }
                        }
                    saving = false
                }
            },
            enabled = new.isNotEmpty() && (!me.hasPassword || current.isNotEmpty()) && !saving,
        ) { Text(stringResource(if (me.hasPassword) R.string.password_change else R.string.password_set)) }
    }
}

@Composable
private fun InviteDialog(url: String, onDismiss: () -> Unit, onCopied: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.pair_other_device)) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                QrCode(url, 240.dp)
                Text(stringResource(R.string.pair_other_explain), Modifier.padding(top = 12.dp))
                Text(url, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 8.dp))
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        scope.launch {
                            clipboard.setClipEntry(clipEntry(url))
                            onCopied()
                        }
                    }) {
                        Icon(Icons.Outlined.ContentCopy, null)
                        Text(stringResource(R.string.copy), Modifier.padding(start = 8.dp))
                    }
                    OutlinedButton(onClick = { shareText(context, url) }) {
                        Icon(Icons.Outlined.Share, null)
                        Text(stringResource(R.string.share), Modifier.padding(start = 8.dp))
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.close)) } },
    )
}
