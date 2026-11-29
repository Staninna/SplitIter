package nl.staninna.splititer.ui.profile

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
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
import nl.staninna.splititer.ui.components.LinkDialog
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.userMessage

/** Name, IBAN, language, colour, notifications, password, devices and pairing another device. Needs the server. */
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
            container.online { it.devices() }
                .onSuccess { list ->
                    devices = list
                    // The server holds this phone's accent; follow it when the cached one is stale.
                    list.firstOrNull { it.current }?.let { container.syncAccent(it.accent) }
                }
                .onFailure { say(it.userMessage(context)) }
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

            AccentSection(container, ::say)

            NotificationSection()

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

    inviteUrl?.let { url ->
        LinkDialog(
            title = stringResource(R.string.pair_other_device),
            explain = stringResource(R.string.pair_other_explain),
            url = url,
            onDismiss = { inviteUrl = null },
            onCopied = { say(resources.getString(R.string.link_copied)) },
        )
    }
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
    if (me.email == null) {
        // Signing in with a password needs an email; only an admin can add one.
        Text(
            stringResource(R.string.password_needs_email),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
        return
    }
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

/** Whether Android shows SplitIter's notifications, and a way to the system switch for them. */
@Composable
private fun NotificationSection() {
    val context = LocalContext.current
    var enabled by remember { mutableStateOf(NotificationManagerCompat.from(context).areNotificationsEnabled()) }
    // Back from the system settings: read the switch again.
    LifecycleResumeEffect(Unit) {
        enabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
        onPauseOrDispose {}
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        enabled = granted && NotificationManagerCompat.from(context).areNotificationsEnabled()
        if (!granted) openNotificationSettings(context)
    }
    SectionTitle(stringResource(R.string.notifications))
    ListItem(
        leadingContent = { Icon(if (enabled) Icons.Outlined.Notifications else Icons.Outlined.NotificationsOff, null) },
        headlineContent = { Text(stringResource(R.string.notification_channel)) },
        supportingContent = { Text(stringResource(if (enabled) R.string.notifications_on else R.string.notifications_off)) },
        trailingContent = {
            FilledTonalButton(
                onClick = {
                    val needsAsk = Build.VERSION.SDK_INT >= 33 &&
                        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    if (needsAsk) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else openNotificationSettings(context)
                },
                modifier = Modifier.testTag("notification_settings"),
            ) { Text(stringResource(if (enabled) R.string.notifications_settings else R.string.notifications_turn_on)) }
        },
    )
}

private fun openNotificationSettings(context: android.content.Context) {
    val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
}
