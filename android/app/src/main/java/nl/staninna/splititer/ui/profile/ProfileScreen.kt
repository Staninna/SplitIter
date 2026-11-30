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
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Mail
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.QrCode2
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import nl.staninna.splititer.ui.components.ActionRow
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.LinkDialog
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.userMessage

private enum class Editing { NAME, IBAN, ALIAS, PASSWORD }

/** Name, IBAN, username, password, colour, language, notifications, devices and pairing another device. Needs the server. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ProfileScreen(container: AppContainer, session: Session, onBack: () -> Unit, onTour: () -> Unit = {}) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val me by container.me.collectAsStateWithLifecycle(null)
    var devices by remember { mutableStateOf<List<Device>?>(null) }
    var revoking by remember { mutableStateOf<Device?>(null) }
    var renaming by remember { mutableStateOf<Device?>(null) }
    var inviteUrl by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<Editing?>(null) }
    var ibanError by remember { mutableStateOf<String?>(null) }
    var aliasError by remember { mutableStateOf<String?>(null) }

    fun say(text: String) {
        scope.launch { snackbar.showSnackbar(text) }
    }

    fun loadDevices() {
        scope.launch {
            container.online { it.devices() }
                .onSuccess { devices = it }
                .onFailure { say(it.userMessage(context)) }
        }
    }
    LaunchedEffect(Unit) {
        container.refreshHome()
        loadDevices()
        // The colour may have changed on another device or the website.
        container.refreshColour()
    }

    /** Sends one change to the account; [onError] may keep a dialog open with what went wrong. */
    fun patch(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit, onError: (Throwable) -> Boolean = { false }) {
        scope.launch {
            container.online { it.patchMe(buildJsonObject(build)) }
                .onSuccess { updated ->
                    container.settings.setName(updated.name)
                    container.refreshHome()
                    editing = null
                    say(resources.getString(R.string.saved))
                }
                .onFailure { e -> if (!onError(e)) say(e.userMessage(context)) }
        }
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
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState())) {
            ProfileHero(me, session)

            me?.let { m ->
                SectionHeader(stringResource(R.string.you))
                val rows = if (m.email != null) 5 else 4
                SettingRow(0, rows, Icons.Outlined.Badge, stringResource(R.string.your_name), m.name, Modifier.testTag("profile_name")) { editing = Editing.NAME }
                SettingRow(
                    1,
                    rows,
                    Icons.Outlined.AccountBalance,
                    stringResource(R.string.iban),
                    m.iban?.let(::prettyIban) ?: stringResource(R.string.iban_hint),
                    Modifier.testTag("profile_iban"),
                ) {
                    ibanError = null
                    editing = Editing.IBAN
                }
                if (m.email != null) SettingRow(2, rows, Icons.Outlined.Mail, stringResource(R.string.login_email), m.email)
                SettingRow(
                    rows - 2,
                    rows,
                    Icons.Outlined.AlternateEmail,
                    stringResource(R.string.alias),
                    m.alias ?: stringResource(R.string.alias_none),
                    Modifier.testTag("profile_alias"),
                ) {
                    aliasError = null
                    editing = Editing.ALIAS
                }
                val canSignIn = m.email != null || m.alias != null
                SettingRow(
                    rows - 1,
                    rows,
                    Icons.Outlined.Key,
                    stringResource(if (m.hasPassword) R.string.password_change else R.string.password_set),
                    stringResource(
                        when {
                            !canSignIn -> R.string.password_needs_email
                            m.hasPassword -> R.string.password_change_explain
                            else -> R.string.password_set_explain
                        },
                    ),
                    Modifier.testTag("profile_password"),
                    onClick = if (canSignIn) ({ editing = Editing.PASSWORD }) else null,
                )
            }

            AccentSection(container, ::say)

            SectionHeader(stringResource(R.string.language))
            val current = AppLocale.current(context).orEmpty()
            val languages = listOf("" to stringResource(R.string.language_phone), "en" to "English", "nl" to "Nederlands")
            languages.forEachIndexed { i, (tag, label) ->
                SegmentedRow(
                    index = i,
                    count = languages.size,
                    onClick = {
                        if (tag == current) return@SegmentedRow
                        val locale = tag.ifEmpty { null }
                        scope.launch {
                            val body = buildJsonObject { put("locale", locale?.let { JsonPrimitive(it) } ?: JsonNull) }
                            container.online { it.patchMe(body) }
                                .onSuccess { container.refreshHome() }
                                .onFailure { say(it.userMessage(context)) }
                            AppLocale.set(context as? Activity, context, locale)
                        }
                    },
                    leading = {
                        if (tag.isEmpty()) IconBadge(Icons.Outlined.PhoneAndroid)
                        else IconBadge(Icons.Outlined.Translate, polygon = if (tag == "en") MaterialShapes.Cookie6Sided else MaterialShapes.Cookie9Sided)
                    },
                    trailing = { RadioButton(selected = tag == current, onClick = null) },
                    modifier = Modifier.testTag("language_$tag"),
                ) { Text(label, style = MaterialTheme.typography.titleMedium) }
            }

            NotificationSection()

            SectionHeader(stringResource(R.string.devices))
            val list = devices.orEmpty()
            list.forEachIndexed { i, d ->
                val c = MaterialTheme.colorScheme
                // A tap on the row names the device; the button signs it out.
                SegmentedRow(
                    index = i,
                    count = list.size,
                    onClick = { renaming = d },
                    modifier = Modifier.testTag("device_${d.id}"),
                    leading = {
                        IconBadge(
                            Icons.Outlined.Smartphone,
                            tone = if (d.current) Tone(c.primaryContainer, c.onPrimaryContainer) else Tone(c.secondaryContainer, c.onSecondaryContainer),
                        )
                    },
                    supporting = { Text(stringResource(R.string.device_seen, formatDateTime(d.lastSeenAt ?: d.createdAt))) },
                    trailing = {
                        TextButton(
                            onClick = { revoking = d },
                            shapes = ButtonDefaults.shapes(),
                            colors = ButtonDefaults.textButtonColors(contentColor = c.error),
                            modifier = Modifier.testTag("device_revoke_${d.id}"),
                        ) { Text(stringResource(if (d.current) R.string.sign_out else R.string.revoke)) }
                    },
                ) {
                    Text(
                        if (d.current) stringResource(R.string.this_device, d.name) else d.name,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            ActionRow(
                stringResource(R.string.pair_other_device),
                Icons.Outlined.QrCode2,
                onClick = {
                    scope.launch {
                        container.online { it.invite() }.onSuccess { inviteUrl = it.url }.onFailure { say(it.userMessage(context)) }
                    }
                },
                modifier = Modifier.padding(top = 12.dp).testTag("pair_other"),
            )

            SectionHeader(stringResource(R.string.help))
            SettingRow(
                0,
                1,
                Icons.AutoMirrored.Outlined.HelpOutline,
                stringResource(R.string.tour_replay),
                stringResource(R.string.tour_replay_help),
                Modifier.testTag("profile_tour"),
                onClick = onTour,
            )

            SectionHeader(stringResource(R.string.server))
            SettingRow(0, 1, Icons.Outlined.Dns, session.baseUrl.substringAfter("://").trimEnd('/'), session.baseUrl)
            Spacer(Modifier.height(48.dp))
        }
    }

    val m = me
    when (editing) {
        Editing.NAME -> if (m != null) {
            TextInputDialog(
                title = stringResource(R.string.your_name),
                label = stringResource(R.string.your_name),
                initial = m.name,
                icon = Icons.Outlined.Badge,
                keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                onDismiss = { editing = null },
                onConfirm = { name -> patch({ put("name", JsonPrimitive(name)) }) },
            )
        }
        Editing.IBAN -> if (m != null) {
            TextInputDialog(
                title = stringResource(R.string.iban),
                label = stringResource(R.string.iban),
                initial = m.iban?.let(::prettyIban).orEmpty(),
                icon = Icons.Outlined.AccountBalance,
                maxLength = 42,
                error = ibanError,
                supporting = stringResource(R.string.iban_hint),
                allowBlank = true,
                keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                onDismiss = { editing = null },
                onConfirm = { iban ->
                    ibanError = null
                    patch({ put("iban", if (iban.isBlank()) JsonNull else JsonPrimitive(iban)) }) { e ->
                        val invalid = e is HttpError && e.status == 422 && e.message?.contains("IBAN", ignoreCase = true) == true
                        if (invalid) ibanError = resources.getString(R.string.iban_invalid)
                        invalid
                    }
                },
            )
        }
        Editing.ALIAS -> if (m != null) {
            TextInputDialog(
                title = stringResource(R.string.alias),
                label = stringResource(R.string.alias),
                initial = m.alias.orEmpty(),
                icon = Icons.Outlined.AlternateEmail,
                maxLength = 32,
                error = aliasError,
                supporting = stringResource(R.string.alias_rule),
                allowBlank = true,
                keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
                onDismiss = { editing = null },
                onConfirm = { alias ->
                    aliasError = null
                    patch({ put("alias", if (alias.isBlank()) JsonNull else JsonPrimitive(alias)) }) { e ->
                        aliasError = when ((e as? HttpError)?.code) {
                            "invalid_alias" -> resources.getString(R.string.alias_invalid)
                            "alias_taken" -> resources.getString(R.string.alias_taken)
                            "name_required" -> resources.getString(R.string.alias_required)
                            else -> null
                        }
                        aliasError != null
                    }
                },
            )
        }
        Editing.PASSWORD -> if (m != null) PasswordDialog(container, m, onDismiss = { editing = null }, onSaved = {
            editing = null
            say(resources.getString(R.string.password_saved))
        })
        null -> Unit
    }

    renaming?.let { d ->
        TextInputDialog(
            title = stringResource(R.string.device_rename),
            label = stringResource(R.string.device_name),
            initial = d.name,
            icon = Icons.Outlined.Smartphone,
            maxLength = 80,
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            onDismiss = { renaming = null },
            onConfirm = { name ->
                renaming = null
                scope.launch { container.renameDevice(d.id, name).onSuccess { loadDevices() }.onFailure { say(it.userMessage(context)) } }
            },
        )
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
            icon = if (d.current) Icons.AutoMirrored.Outlined.Logout else Icons.Outlined.Smartphone,
            destructive = true,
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

/** You at the top: your avatar large, your name, your email, the server you use. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
private fun ProfileHero(me: Me?, session: Session) {
    val c = MaterialTheme.colorScheme
    val name = me?.name ?: session.name
    HeroCard(Tone(c.primaryContainer, c.onPrimaryContainer), Modifier.padding(top = 4.dp).testTag("profile_hero"), decoration = MaterialShapes.Cookie12Sided) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ShapedAvatar(name, size = 80.dp, tone = Tone(c.primary, c.onPrimary))
            Column(Modifier.padding(start = 20.dp).weight(1f)) {
                Text(name, style = MaterialTheme.typography.headlineMediumEmphasized, maxLines = 2, overflow = TextOverflow.Ellipsis)
                me?.email?.let { Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
        }
        FlowRow(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HeroChip(session.baseUrl.substringAfter("://").trimEnd('/'), icon = Icons.Outlined.Dns)
            if (me?.admin == true) HeroChip(stringResource(R.string.admin_admin), icon = Icons.Outlined.AdminPanelSettings)
        }
    }
}

/** One setting: an icon on a shape, what it is, its value under it; tapping opens its editor. */
@Composable
private fun SettingRow(
    index: Int,
    count: Int,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
) {
    SegmentedRow(
        index = index,
        count = count,
        onClick = onClick,
        leading = { IconBadge(icon) },
        supporting = { Text(value, maxLines = 3, overflow = TextOverflow.Ellipsis) },
        modifier = modifier,
    ) { Text(title, style = MaterialTheme.typography.titleMedium) }
}

/** Set a password, or change it with the current one. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PasswordDialog(container: AppContainer, me: Me, onDismiss: () -> Unit, onSaved: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.Key) },
        title = { Text(stringResource(if (me.hasPassword) R.string.password_change else R.string.password_set), textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(if (me.hasPassword) R.string.password_change_explain else R.string.password_set_explain))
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
                        shape = MaterialTheme.shapes.large,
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
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier.fillMaxWidth().testTag("password_new"),
                )
            }
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.save),
                onClick = {
                    if (new.length < 8) {
                        error = resources.getString(R.string.password_too_short)
                        return@DialogConfirmButton
                    }
                    saving = true
                    scope.launch {
                        container.online { it.changePassword(if (me.hasPassword) current else null, new) }
                            .onSuccess {
                                container.refreshHome()
                                onSaved()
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
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

/** Whether Android shows SplitIter's notifications, and a way to the system switch for them. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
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
    val c = MaterialTheme.colorScheme
    SectionHeader(stringResource(R.string.notifications))
    SegmentedRow(
        index = 0,
        count = 1,
        leading = {
            IconBadge(
                if (enabled) Icons.Outlined.Notifications else Icons.Outlined.NotificationsOff,
                tone = if (enabled) Tone(c.tertiaryContainer, c.onTertiaryContainer) else Tone(c.surfaceContainerHighest, c.onSurfaceVariant),
                polygon = MaterialShapes.Sunny,
            )
        },
        supporting = { Text(stringResource(if (enabled) R.string.notifications_on else R.string.notifications_off)) },
        trailing = {
            FilledTonalButton(
                onClick = {
                    val needsAsk = Build.VERSION.SDK_INT >= 33 &&
                        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    if (needsAsk) ask.launch(Manifest.permission.POST_NOTIFICATIONS) else openNotificationSettings(context)
                },
                shapes = ButtonDefaults.shapes(),
                modifier = Modifier.testTag("notification_settings"),
            ) { Text(stringResource(if (enabled) R.string.notifications_settings else R.string.notifications_turn_on)) }
        },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.notification_channel), style = MaterialTheme.typography.titleMedium)
        }
    }
}

private fun openNotificationSettings(context: android.content.Context) {
    val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
}
