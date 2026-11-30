package nl.staninna.splititer.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.GroupAdd
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MediumExtendedFloatingActionButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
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
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.AdminUser
import nl.staninna.splititer.data.Device
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.ui.components.ActionRow
import nl.staninna.splititer.ui.components.AvatarStack
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.LinkDialog
import nl.staninna.splititer.ui.components.RefreshBox
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.TagPill
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.rememberFabExpansion
import nl.staninna.splititer.ui.components.userMessage

/** A pairing or reset link the admin just made, to hand on outside SplitIter. */
private data class MadeLink(val url: String, val name: String, val reset: Boolean)

@Composable
private fun MadeLinkDialog(link: MadeLink, onDismiss: () -> Unit, onCopied: () -> Unit) {
    LinkDialog(
        title = stringResource(if (link.reset) R.string.admin_reset_for else R.string.admin_link_for, link.name),
        explain = stringResource(if (link.reset) R.string.admin_reset_help else R.string.admin_link_help, link.name),
        url = link.url,
        onDismiss = onDismiss,
        onCopied = onCopied,
    )
}

/** What an HTTP failure means here, in words for the admin. */
private fun Throwable.adminMessage(context: android.content.Context): String = when {
    this is HttpError && code == "alias_taken" -> context.getString(R.string.alias_taken)
    this is HttpError && code == "invalid_alias" -> context.getString(R.string.alias_invalid)
    this is HttpError && code == "exists" -> context.getString(R.string.admin_email_taken)
    this is HttpError && status == 422 && message?.contains("email", ignoreCase = true) == true -> context.getString(R.string.admin_email_invalid)
    else -> userMessage(context)
}

/** Every account and group on the server, for admins: make one, or open one to change it. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
fun AdminScreen(container: AppContainer, onBack: () -> Unit, onOpenUser: (String) -> Unit, onOpenGroup: (String) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val users by container.adminUsers.collectAsStateWithLifecycle(null)
    val groups by container.adminGroups.collectAsStateWithLifecycle(null)
    var refreshing by remember { mutableStateOf(false) }
    var creating by rememberSaveable { mutableStateOf(false) }
    var creatingGroup by rememberSaveable { mutableStateOf(false) }
    var link by remember { mutableStateOf<MadeLink?>(null) }
    val fab = rememberFabExpansion()

    fun refresh() {
        refreshing = true
        scope.launch {
            container.refreshAdmin().onFailure { snackbar.showSnackbar(it.userMessage(context)) }
            refreshing = false
        }
    }
    LaunchedEffect(Unit) { refresh() }

    Scaffold(
        modifier = Modifier.nestedScroll(fab.connection),
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.admin_title)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
            )
        },
        floatingActionButton = {
            MediumExtendedFloatingActionButton(
                onClick = { creating = true },
                expanded = fab.expanded,
                icon = { Icon(Icons.Outlined.PersonAdd, null) },
                text = { Text(stringResource(R.string.admin_new)) },
                modifier = Modifier.testTag("admin_new"),
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        RefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            // A plain scrolling column: a server has a handful of accounts, and every row stays reachable.
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                val list = users
                val gs = groups
                val c = MaterialTheme.colorScheme
                HeroCard(Tone(c.secondaryContainer, c.onSecondaryContainer), Modifier.padding(top = 4.dp, bottom = 4.dp).testTag("admin_hero"), decoration = MaterialShapes.Clover8Leaf) {
                    val accounts = list?.size ?: 0
                    Text(pluralStringResource(R.plurals.admin_accounts, accounts, accounts), style = MaterialTheme.typography.headlineMediumEmphasized)
                    FlowRow(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        val admins = list.orEmpty().count { it.admin }
                        val disabled = list.orEmpty().count { it.disabled }
                        val groupCount = gs?.size ?: 0
                        HeroChip(pluralStringResource(R.plurals.admin_groups_count, groupCount, groupCount), icon = Icons.Outlined.Groups)
                        if (admins > 0) HeroChip("${stringResource(R.string.admin_admin)}: $admins", icon = Icons.Outlined.AdminPanelSettings)
                        if (disabled > 0) HeroChip("${stringResource(R.string.admin_disabled)}: $disabled", icon = Icons.Outlined.Block)
                    }
                }
                SectionHeader(stringResource(R.string.admin_title))
                if (list != null && list.isEmpty()) EmptyState(stringResource(R.string.admin_none), icon = Icons.Outlined.Person)
                list.orEmpty().forEachIndexed { i, u -> UserRow(u, i, list.orEmpty().size, onClick = { onOpenUser(u.id) }) }

                // Groups decide who sees whom when people start a ledger or add someone.
                SectionHeader(stringResource(R.string.admin_groups))
                Text(
                    stringResource(R.string.admin_groups_help),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 12.dp),
                )
                // First, not last: at the end of a short page the floating button would cover it.
                ActionRow(
                    stringResource(R.string.admin_group_new),
                    Icons.Outlined.GroupAdd,
                    onClick = { creatingGroup = true },
                    modifier = Modifier.padding(bottom = 12.dp).testTag("admin_group_new"),
                )
                if (gs != null && gs.isEmpty()) EmptyState(stringResource(R.string.admin_groups_none), icon = Icons.Outlined.Groups)
                gs.orEmpty().forEachIndexed { i, g ->
                    SegmentedRow(
                        index = i,
                        count = gs.orEmpty().size,
                        onClick = { onOpenGroup(g.id) },
                        leading = { ShapedAvatar(g.name, key = g.id, letters = 2, size = 44.dp) },
                        supporting = { Text(pluralStringResource(R.plurals.members_count, g.users.size, g.users.size)) },
                        trailing = { AvatarStack(g.users.map { it.id to it.name }, size = 30.dp, max = 3) },
                        modifier = Modifier.testTag("admin_group_${g.name}"),
                    ) { Text(g.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
                Spacer(Modifier.height(136.dp))
            }
        }
    }

    if (creatingGroup) {
        TextInputDialog(
            title = stringResource(R.string.admin_group_new),
            label = stringResource(R.string.admin_group_name),
            initial = "",
            icon = Icons.Outlined.GroupAdd,
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            onDismiss = { creatingGroup = false },
            onConfirm = { name ->
                creatingGroup = false
                // The new group shows in the list. Opening it from here, after the call, left a
                // back stack entry that crashed the activity when it was destroyed later.
                scope.launch {
                    container.online { it.createGroup(name) }
                        .onSuccess { container.refreshAdmin() }
                        .onFailure { snackbar.showSnackbar(it.userMessage(context)) }
                }
            },
        )
    }

    if (creating) {
        CreateUserDialog(
            onDismiss = { creating = false },
            onCreate = { name, email, admin, onError ->
                scope.launch {
                    container.online { it.createUser(name, email, admin) }
                        .onSuccess { made ->
                            creating = false
                            link = MadeLink(made.inviteUrl, made.user.name, reset = false)
                            container.refreshAdmin()
                        }
                        .onFailure { onError(it.adminMessage(context)) }
                }
            },
        )
    }
    link?.let { l ->
        MadeLinkDialog(l, onDismiss = { link = null }, onCopied = { scope.launch { snackbar.showSnackbar(resources.getString(R.string.link_copied)) } })
    }
}

/** An account: avatar, name with admin or disabled pills, email and devices, its groups as pills. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun UserRow(u: AdminUser, index: Int, count: Int, onClick: () -> Unit) {
    val c = MaterialTheme.colorScheme
    SegmentedRow(
        index = index,
        count = count,
        onClick = onClick,
        leading = {
            if (u.disabled) ShapedAvatar(u.name, key = u.id, size = 44.dp, tone = Tone(c.surfaceContainerHighest, c.onSurfaceVariant))
            else ShapedAvatar(u.name, key = u.id, size = 44.dp)
        },
        supporting = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val devices = pluralStringResource(R.plurals.admin_devices, u.devices.size, u.devices.size)
                Text(listOfNotNull(u.email, u.alias, devices).joinToString(" · "), maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (u.groups.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        u.groups.forEach { g -> TagPill(g.name, tone = Tone(c.surfaceContainerHighest, c.onSurfaceVariant)) }
                    }
                }
            }
        },
        modifier = Modifier.testTag("admin_user_${u.name}"),
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(u.name, style = MaterialTheme.typography.titleMedium, color = if (u.disabled) c.onSurfaceVariant else c.onSurface)
            if (u.admin) TagPill(stringResource(R.string.admin_admin), tone = Tone(c.primaryContainer, c.onPrimaryContainer))
            if (u.disabled) TagPill(stringResource(R.string.admin_disabled), tone = Tone(c.errorContainer, c.onErrorContainer))
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CreateUserDialog(onDismiss: () -> Unit, onCreate: (String, String?, Boolean, (String) -> Unit) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var admin by rememberSaveable { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.PersonAdd) },
        title = { Text(stringResource(R.string.admin_new)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(60) },
                    label = { Text(stringResource(R.string.admin_name)) },
                    singleLine = true,
                    shape = MaterialTheme.shapes.large,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth().testTag("admin_new_name"),
                )
                OutlinedTextField(
                    value = email,
                    onValueChange = {
                        email = it.trim()
                        error = null
                    },
                    label = { Text(stringResource(R.string.admin_email_optional)) },
                    singleLine = true,
                    isError = error != null,
                    supportingText = error?.let { { Text(it) } },
                    shape = MaterialTheme.shapes.large,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier.fillMaxWidth().testTag("admin_new_email"),
                )
                Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                    Row(Modifier.padding(start = 16.dp, end = 12.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.AdminPanelSettings, null)
                        Text(stringResource(R.string.admin_make_admin), Modifier.weight(1f).padding(start = 12.dp))
                        Switch(checked = admin, onCheckedChange = { admin = it }, modifier = Modifier.testTag("admin_new_admin"))
                    }
                }
                Text(stringResource(R.string.admin_new_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.create),
                onClick = {
                    busy = true
                    onCreate(name.trim(), email.ifBlank { null }, admin) {
                        error = it
                        busy = false
                    }
                },
                enabled = name.isNotBlank() && !busy,
                modifier = Modifier.testTag("admin_new_create"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

private sealed interface UserDialog {
    data object Disable : UserDialog
    data object Demote : UserDialog
    data class Revoke(val device: Device) : UserDialog
}

/** One account: name, email, admin, disabled, groups, links and devices. Admins never set passwords here. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AdminUserScreen(container: AppContainer, userId: String, myId: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val users by container.adminUsers.collectAsStateWithLifecycle(null)
    val groups by container.adminGroups.collectAsStateWithLifecycle(null)
    val user = users?.firstOrNull { it.id == userId }
    var busy by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf<MadeLink?>(null) }
    var dialog by remember { mutableStateOf<UserDialog?>(null) }
    val self = userId == myId

    fun say(text: String) {
        scope.launch { snackbar.showSnackbar(text) }
    }

    /** Runs one admin call, then reloads the list so the screen shows what the server has. */
    fun act(block: suspend (nl.staninna.splititer.data.Api) -> Unit, done: () -> Unit = {}) {
        busy = true
        scope.launch {
            container.online(block)
                .onSuccess {
                    container.refreshAdmin()
                    done()
                }
                .onFailure { say(it.adminMessage(context)) }
            busy = false
        }
    }

    fun patch(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit, done: () -> Unit = {}) {
        val body: JsonObject = buildJsonObject(build)
        act({ it.updateUser(userId, body) }, done)
    }

    LaunchedEffect(userId) { container.refreshAdmin() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(user?.name.orEmpty()) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        val u = user ?: run {
            EmptyState(stringResource(R.string.admin_user_missing), Modifier.padding(padding), icon = Icons.Outlined.Person)
            return@Scaffold
        }
        val c = MaterialTheme.colorScheme
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            HeroCard(
                if (u.disabled) Tone(c.surfaceContainerHighest, c.onSurface) else Tone(c.primaryContainer, c.onPrimaryContainer),
                Modifier.padding(top = 4.dp).testTag("admin_user_hero"),
                decoration = MaterialShapes.Cookie12Sided,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ShapedAvatar(u.name, key = u.id, size = 72.dp, tone = if (u.disabled) Tone(c.surfaceContainer, c.onSurfaceVariant) else Tone(c.primary, c.onPrimary))
                    Column(Modifier.padding(start = 20.dp).weight(1f)) {
                        Text(u.name, style = MaterialTheme.typography.headlineMediumEmphasized, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        u.email?.let { Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                }
                FlowRow(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    HeroChip(pluralStringResource(R.plurals.admin_devices, u.devices.size, u.devices.size), icon = Icons.Outlined.Smartphone)
                    if (u.admin) HeroChip(stringResource(R.string.admin_admin), icon = Icons.Outlined.AdminPanelSettings)
                    if (u.disabled) HeroChip(stringResource(R.string.admin_disabled), icon = Icons.Outlined.Block)
                }
            }

            SectionHeader(stringResource(R.string.admin_account))
            var name by rememberSaveable(u.id, u.name) { mutableStateOf(u.name) }
            var email by rememberSaveable(u.id, u.email) { mutableStateOf(u.email.orEmpty()) }
            var alias by rememberSaveable(u.id, u.alias) { mutableStateOf(u.alias.orEmpty()) }
            FormCard(Modifier.padding(horizontal = 16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(60) },
                        label = { Text(stringResource(R.string.admin_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                        modifier = Modifier.weight(1f).testTag("admin_name"),
                    )
                    FilledTonalButton(
                        onClick = { patch({ put("name", JsonPrimitive(name.trim())) }, done = { say(resources.getString(R.string.saved)) }) },
                        enabled = !busy && name.isNotBlank() && name.trim() != u.name,
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("admin_name_save"),
                    ) { Text(stringResource(R.string.save)) }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it.trim() },
                        label = { Text(stringResource(R.string.login_email)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.weight(1f).testTag("admin_email"),
                    )
                    FilledTonalButton(
                        onClick = {
                            patch({ put("email", if (email.isBlank()) JsonNull else JsonPrimitive(email)) }, done = { say(resources.getString(R.string.saved)) })
                        },
                        enabled = !busy && email != u.email.orEmpty(),
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("admin_email_save"),
                    ) { Text(stringResource(R.string.save)) }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = alias,
                        onValueChange = { alias = it.trim().take(32) },
                        label = { Text(stringResource(R.string.alias)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii),
                        modifier = Modifier.weight(1f).testTag("admin_alias"),
                    )
                    FilledTonalButton(
                        onClick = {
                            patch({ put("alias", if (alias.isBlank()) JsonNull else JsonPrimitive(alias)) }, done = { say(resources.getString(R.string.saved)) })
                        },
                        enabled = !busy && alias != u.alias.orEmpty(),
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("admin_alias_save"),
                    ) { Text(stringResource(R.string.save)) }
                }
            }

            if (!self) {
                Spacer(Modifier.height(12.dp))
                SegmentedRow(
                    index = 0,
                    count = 2,
                    leading = { IconBadge(Icons.Outlined.AdminPanelSettings, tone = Tone(c.primaryContainer, c.onPrimaryContainer)) },
                    supporting = { Text(stringResource(R.string.admin_make_admin_help)) },
                    trailing = {
                        Switch(
                            checked = u.admin,
                            onCheckedChange = { on -> if (on) patch({ put("admin", JsonPrimitive(true)) }) else dialog = UserDialog.Demote },
                            enabled = !busy,
                            modifier = Modifier.testTag("admin_toggle_admin"),
                        )
                    },
                ) { Text(stringResource(R.string.admin_make_admin), style = MaterialTheme.typography.titleMedium) }
                SegmentedRow(
                    index = 1,
                    count = 2,
                    leading = { IconBadge(Icons.Outlined.Block, tone = Tone(c.errorContainer, c.onErrorContainer)) },
                    supporting = { Text(stringResource(R.string.admin_disabled_help)) },
                    trailing = {
                        Switch(
                            checked = u.disabled,
                            onCheckedChange = { on -> if (on) dialog = UserDialog.Disable else patch({ put("disabled", JsonPrimitive(false)) }) },
                            enabled = !busy,
                            modifier = Modifier.testTag("admin_toggle_disabled"),
                        )
                    },
                ) { Text(stringResource(R.string.admin_disabled_switch), style = MaterialTheme.typography.titleMedium) }
            }

            // The groups decide whom this person can pick; a chip takes them out of one.
            SectionHeader(stringResource(R.string.admin_user_groups))
            FormCard(Modifier.padding(horizontal = 16.dp)) {
                if (u.groups.isEmpty()) {
                    Text(stringResource(R.string.admin_user_nogroups), style = MaterialTheme.typography.bodyMedium, color = c.onSurfaceVariant)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    u.groups.forEach { g ->
                        InputChip(
                            selected = true,
                            onClick = { act({ it.removeFromGroup(g.id, u.id) }) },
                            label = { Text(g.name) },
                            avatar = { ShapedAvatar(g.name, key = g.id, size = 24.dp) },
                            trailingIcon = { Icon(Icons.Outlined.Close, stringResource(R.string.remove), Modifier.size(18.dp)) },
                            enabled = !busy,
                            shape = CircleShape,
                            modifier = Modifier.testTag("user_group_${g.name}"),
                        )
                    }
                }
                val others = groups.orEmpty().filter { g -> u.groups.none { it.id == g.id } }
                if (others.isNotEmpty()) {
                    Text(
                        stringResource(R.string.admin_user_addgroup),
                        style = MaterialTheme.typography.titleSmallEmphasized,
                        color = c.onSurfaceVariant,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        others.forEach { g ->
                            AssistChip(
                                onClick = { act({ it.addToGroup(g.id, u.id) }) },
                                label = { Text(g.name) },
                                leadingIcon = { Icon(Icons.Outlined.Add, null) },
                                enabled = !busy,
                                shape = CircleShape,
                                modifier = Modifier.testTag("user_addgroup_${g.name}"),
                            )
                        }
                    }
                }
            }

            SectionHeader(stringResource(R.string.admin_links))
            FormCard(Modifier.padding(horizontal = 16.dp)) {
                if (u.disabled) {
                    Text(stringResource(R.string.admin_links_disabled), style = MaterialTheme.typography.bodyMedium, color = c.onSurfaceVariant)
                } else {
                    Text(stringResource(R.string.admin_links_help), style = MaterialTheme.typography.bodyMedium, color = c.onSurfaceVariant)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                busy = true
                                scope.launch {
                                    container.online { it.userInvite(u.id) }
                                        .onSuccess { link = MadeLink(it, u.name, reset = false) }
                                        .onFailure { say(it.userMessage(context)) }
                                    busy = false
                                }
                            },
                            enabled = !busy,
                            shapes = ButtonDefaults.shapes(),
                            modifier = Modifier.testTag("admin_pair_link"),
                        ) {
                            Icon(Icons.Outlined.Link, null, Modifier.size(ButtonDefaults.IconSize))
                            Text(stringResource(R.string.admin_invite), Modifier.padding(start = ButtonDefaults.IconSpacing))
                        }
                        FilledTonalButton(
                            onClick = {
                                busy = true
                                scope.launch {
                                    container.online { it.userReset(u.id) }
                                        .onSuccess { link = MadeLink(it, u.name, reset = true) }
                                        .onFailure { say(it.userMessage(context)) }
                                    busy = false
                                }
                            },
                            enabled = !busy && (u.email != null || u.alias != null),
                            shapes = ButtonDefaults.shapes(),
                            modifier = Modifier.testTag("admin_reset_link"),
                        ) {
                            Icon(Icons.Outlined.Key, null, Modifier.size(ButtonDefaults.IconSize))
                            Text(stringResource(R.string.admin_reset), Modifier.padding(start = ButtonDefaults.IconSpacing))
                        }
                    }
                    if (u.email == null && u.alias == null) {
                        Text(stringResource(R.string.admin_reset_needs_email), style = MaterialTheme.typography.bodySmall, color = c.onSurfaceVariant)
                    }
                }
            }

            SectionHeader(stringResource(R.string.admin_user_devices))
            if (u.devices.isEmpty()) EmptyState(stringResource(R.string.admin_no_devices), icon = Icons.Outlined.Smartphone)
            u.devices.forEachIndexed { i, d ->
                SegmentedRow(
                    index = i,
                    count = u.devices.size,
                    leading = { IconBadge(Icons.Outlined.Smartphone) },
                    supporting = { Text(stringResource(R.string.device_seen, formatDateTime(d.lastSeenAt ?: d.createdAt))) },
                    trailing = {
                        TextButton(
                            onClick = { dialog = UserDialog.Revoke(d) },
                            enabled = !busy,
                            shapes = ButtonDefaults.shapes(),
                            colors = ButtonDefaults.textButtonColors(contentColor = c.error),
                            modifier = Modifier.testTag("admin_revoke_${d.id}"),
                        ) { Text(stringResource(R.string.revoke)) }
                    },
                ) { Text(d.name, style = MaterialTheme.typography.titleMedium) }
            }
            Spacer(Modifier.height(48.dp))
        }
    }

    val u = user
    when (val d = dialog) {
        null -> Unit
        UserDialog.Disable -> ConfirmDialog(
            title = stringResource(R.string.admin_disable_title, u?.name.orEmpty()),
            text = stringResource(R.string.admin_disable_text),
            confirm = stringResource(R.string.admin_disable),
            onDismiss = { dialog = null },
            onConfirm = { patch({ put("disabled", JsonPrimitive(true)) }) },
            icon = Icons.Outlined.Block,
            destructive = true,
        )
        UserDialog.Demote -> ConfirmDialog(
            title = stringResource(R.string.admin_demote_title, u?.name.orEmpty()),
            text = stringResource(R.string.admin_demote_text),
            confirm = stringResource(R.string.admin_demote),
            onDismiss = { dialog = null },
            onConfirm = { patch({ put("admin", JsonPrimitive(false)) }) },
            icon = Icons.Outlined.AdminPanelSettings,
        )
        is UserDialog.Revoke -> ConfirmDialog(
            title = stringResource(R.string.revoke_title, d.device.name),
            text = stringResource(R.string.revoke_text),
            confirm = stringResource(R.string.revoke),
            onDismiss = { dialog = null },
            onConfirm = { act({ it.adminRevokeDevice(d.device.id) }) },
            icon = Icons.Outlined.Smartphone,
            destructive = true,
        )
    }
    link?.let { l ->
        MadeLinkDialog(l, onDismiss = { link = null }, onCopied = { say(resources.getString(R.string.link_copied)) })
    }
}
