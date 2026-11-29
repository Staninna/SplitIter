package nl.staninna.splititer.ui.admin

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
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
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.LinkDialog
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.formatDateTime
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
    this is HttpError && code == "exists" -> context.getString(R.string.admin_email_taken)
    this is HttpError && status == 422 && message?.contains("email", ignoreCase = true) == true -> context.getString(R.string.admin_email_invalid)
    else -> userMessage(context)
}

/** Every account on the server, for admins: make one, or open one to change it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminScreen(container: AppContainer, onBack: () -> Unit, onOpenUser: (String) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val users by container.adminUsers.collectAsStateWithLifecycle(null)
    var refreshing by remember { mutableStateOf(false) }
    var creating by rememberSaveable { mutableStateOf(false) }
    var link by remember { mutableStateOf<MadeLink?>(null) }

    fun refresh() {
        refreshing = true
        scope.launch {
            container.refreshAdminUsers().onFailure { snackbar.showSnackbar(it.userMessage(context)) }
            refreshing = false
        }
    }
    LaunchedEffect(Unit) { refresh() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.admin_title)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { creating = true },
                icon = { Icon(Icons.Outlined.PersonAdd, null) },
                text = { Text(stringResource(R.string.admin_new)) },
                modifier = Modifier.testTag("admin_new"),
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize()) {
                val list = users
                if (list != null && list.isEmpty()) item { EmptyState(stringResource(R.string.admin_none)) }
                items(list.orEmpty(), key = { it.id }) { u -> UserRow(u, onClick = { onOpenUser(u.id) }) }
                item { Column(Modifier.padding(bottom = 96.dp)) {} }
            }
        }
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
                            container.refreshAdminUsers()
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UserRow(u: AdminUser, onClick: () -> Unit) {
    ListItem(
        leadingContent = { Icon(if (u.admin) Icons.Outlined.AdminPanelSettings else Icons.Outlined.Person, null) },
        headlineContent = { Text(u.name) },
        supportingContent = {
            Column {
                val devices = pluralStringResource(R.plurals.admin_devices, u.devices.size, u.devices.size)
                Text(listOfNotNull(u.email, devices).joinToString(" · "))
                if (u.admin || u.disabled) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (u.admin) AssistChip(onClick = onClick, label = { Text(stringResource(R.string.admin_admin)) })
                        if (u.disabled) {
                            AssistChip(
                                onClick = onClick,
                                label = { Text(stringResource(R.string.admin_disabled)) },
                                leadingIcon = { Icon(Icons.Outlined.Block, null) },
                            )
                        }
                    }
                }
            }
        },
        modifier = Modifier.clickable(onClick = onClick).testTag("admin_user_${u.name}"),
    )
}

@Composable
private fun CreateUserDialog(onDismiss: () -> Unit, onCreate: (String, String?, Boolean, (String) -> Unit) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var admin by rememberSaveable { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.admin_new)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(60) },
                    label = { Text(stringResource(R.string.admin_name)) },
                    singleLine = true,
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
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier.fillMaxWidth().testTag("admin_new_email"),
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.admin_make_admin), Modifier.weight(1f))
                    Switch(checked = admin, onCheckedChange = { admin = it }, modifier = Modifier.testTag("admin_new_admin"))
                }
                Text(stringResource(R.string.admin_new_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    busy = true
                    onCreate(name.trim(), email.ifBlank { null }, admin) {
                        error = it
                        busy = false
                    }
                },
                enabled = name.isNotBlank() && !busy,
                modifier = Modifier.testTag("admin_new_create"),
            ) { Text(stringResource(R.string.create)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

private sealed interface UserDialog {
    data object Disable : UserDialog
    data object Demote : UserDialog
    data class Revoke(val device: Device) : UserDialog
}

/** One account: name, email, admin, disabled, links and devices. Admins never set passwords here. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AdminUserScreen(container: AppContainer, userId: String, myId: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val users by container.adminUsers.collectAsStateWithLifecycle(null)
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
                    container.refreshAdminUsers()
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

    LaunchedEffect(userId) { container.refreshAdminUsers() }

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
            EmptyState(stringResource(R.string.admin_user_missing), Modifier.padding(padding))
            return@Scaffold
        }
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            SectionTitle(stringResource(R.string.admin_account))
            var name by rememberSaveable(u.id, u.name) { mutableStateOf(u.name) }
            var email by rememberSaveable(u.id, u.email) { mutableStateOf(u.email.orEmpty()) }
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(60) },
                        label = { Text(stringResource(R.string.admin_name)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                        modifier = Modifier.weight(1f).testTag("admin_name"),
                    )
                    FilledTonalButton(
                        onClick = { patch({ put("name", JsonPrimitive(name.trim())) }, done = { say(resources.getString(R.string.saved)) }) },
                        enabled = !busy && name.isNotBlank() && name.trim() != u.name,
                        modifier = Modifier.testTag("admin_name_save"),
                    ) { Text(stringResource(R.string.save)) }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it.trim() },
                        label = { Text(stringResource(R.string.login_email)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        modifier = Modifier.weight(1f).testTag("admin_email"),
                    )
                    FilledTonalButton(
                        onClick = {
                            patch({ put("email", if (email.isBlank()) JsonNull else JsonPrimitive(email)) }, done = { say(resources.getString(R.string.saved)) })
                        },
                        enabled = !busy && email != u.email.orEmpty(),
                        modifier = Modifier.testTag("admin_email_save"),
                    ) { Text(stringResource(R.string.save)) }
                }
            }

            if (!self) {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.admin_make_admin)) },
                    supportingContent = { Text(stringResource(R.string.admin_make_admin_help)) },
                    trailingContent = {
                        Switch(
                            checked = u.admin,
                            onCheckedChange = { on -> if (on) patch({ put("admin", JsonPrimitive(true)) }) else dialog = UserDialog.Demote },
                            enabled = !busy,
                            modifier = Modifier.testTag("admin_toggle_admin"),
                        )
                    },
                )
                ListItem(
                    headlineContent = { Text(stringResource(R.string.admin_disabled_switch)) },
                    supportingContent = { Text(stringResource(R.string.admin_disabled_help)) },
                    trailingContent = {
                        Switch(
                            checked = u.disabled,
                            onCheckedChange = { on -> if (on) dialog = UserDialog.Disable else patch({ put("disabled", JsonPrimitive(false)) }) },
                            enabled = !busy,
                            modifier = Modifier.testTag("admin_toggle_disabled"),
                        )
                    },
                )
            }

            SectionTitle(stringResource(R.string.admin_links))
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (u.disabled) {
                    Text(stringResource(R.string.admin_links_disabled), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    Text(stringResource(R.string.admin_links_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
                            modifier = Modifier.testTag("admin_pair_link"),
                        ) {
                            Icon(Icons.Outlined.Link, null)
                            Text(stringResource(R.string.admin_invite), Modifier.padding(start = 8.dp))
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
                            enabled = !busy && u.email != null,
                            modifier = Modifier.testTag("admin_reset_link"),
                        ) {
                            Icon(Icons.Outlined.Key, null)
                            Text(stringResource(R.string.admin_reset), Modifier.padding(start = 8.dp))
                        }
                    }
                    if (u.email == null) {
                        Text(stringResource(R.string.admin_reset_needs_email), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }

            SectionTitle(stringResource(R.string.admin_user_devices))
            if (u.devices.isEmpty()) EmptyState(stringResource(R.string.admin_no_devices))
            u.devices.forEach { d ->
                ListItem(
                    leadingContent = { Icon(Icons.Outlined.Smartphone, null) },
                    headlineContent = { Text(d.name) },
                    supportingContent = { Text(stringResource(R.string.device_seen, formatDateTime(d.lastSeenAt ?: d.createdAt))) },
                    trailingContent = {
                        TextButton(onClick = { dialog = UserDialog.Revoke(d) }, enabled = !busy, modifier = Modifier.testTag("admin_revoke_${d.id}")) {
                            Text(stringResource(R.string.revoke))
                        }
                    },
                )
            }
            Column(Modifier.padding(bottom = 32.dp)) {}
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
        )
        UserDialog.Demote -> ConfirmDialog(
            title = stringResource(R.string.admin_demote_title, u?.name.orEmpty()),
            text = stringResource(R.string.admin_demote_text),
            confirm = stringResource(R.string.admin_demote),
            onDismiss = { dialog = null },
            onConfirm = { patch({ put("admin", JsonPrimitive(false)) }) },
        )
        is UserDialog.Revoke -> ConfirmDialog(
            title = stringResource(R.string.revoke_title, d.device.name),
            text = stringResource(R.string.revoke_text),
            confirm = stringResource(R.string.revoke),
            onDismiss = { dialog = null },
            onConfirm = { act({ it.adminRevokeDevice(d.device.id) }) },
        )
    }
    link?.let { l ->
        MadeLinkDialog(l, onDismiss = { link = null }, onCopied = { say(resources.getString(R.string.link_copied)) })
    }
}
