package nl.staninna.splititer.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Api
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.userMessage

/**
 * One group of accounts, for admins: its name, who is in it (a chip takes someone out), who can
 * be put in, and deleting it. People only pick accounts that share a group with them.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AdminGroupScreen(container: AppContainer, groupId: String, onBack: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val groups by container.adminGroups.collectAsStateWithLifecycle(null)
    val users by container.adminUsers.collectAsStateWithLifecycle(null)
    val group = groups?.firstOrNull { it.id == groupId }
    var busy by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    /** Runs one admin call, then reloads accounts and groups so the screen shows what the server has. */
    fun act(block: suspend (Api) -> Unit, done: () -> Unit = {}) {
        busy = true
        scope.launch {
            container.online(block)
                .onSuccess {
                    container.refreshAdmin()
                    done()
                }
                .onFailure { snackbar.showSnackbar(it.userMessage(context)) }
            busy = false
        }
    }

    LaunchedEffect(groupId) { container.refreshAdmin() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(group?.name.orEmpty()) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        val g = group ?: run {
            if (groups != null) EmptyState(stringResource(R.string.admin_group_missing), Modifier.padding(padding))
            return@Scaffold
        }
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            SectionTitle(stringResource(R.string.admin_group_name))
            var name by rememberSaveable(g.id, g.name) { mutableStateOf(g.name) }
            Row(
                Modifier.padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(60) },
                    label = { Text(stringResource(R.string.admin_group_name)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.weight(1f).testTag("group_name"),
                )
                FilledTonalButton(
                    onClick = { act({ it.renameGroup(g.id, name.trim()) }) { scope.launch { snackbar.showSnackbar(resources.getString(R.string.saved)) } } },
                    enabled = !busy && name.isNotBlank() && name.trim() != g.name,
                    modifier = Modifier.testTag("group_rename"),
                ) { Text(stringResource(R.string.save)) }
            }

            SectionTitle(stringResource(R.string.admin_group_people))
            Column(Modifier.padding(horizontal = 16.dp)) {
                if (g.users.isEmpty()) {
                    Text(stringResource(R.string.admin_group_empty), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    g.users.forEach { m ->
                        InputChip(
                            selected = true,
                            onClick = { act({ it.removeFromGroup(g.id, m.id) }) },
                            label = { Text(m.name) },
                            trailingIcon = { Icon(Icons.Outlined.Close, stringResource(R.string.admin_group_remove, m.name)) },
                            enabled = !busy,
                            modifier = Modifier.testTag("group_member_${m.name}"),
                        )
                    }
                }
            }

            val outside = users.orEmpty().filter { u -> !u.disabled && g.users.none { it.id == u.id } }
            if (outside.isNotEmpty()) {
                SectionTitle(stringResource(R.string.admin_group_add))
                FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    outside.forEach { u ->
                        AssistChip(
                            onClick = { act({ it.addToGroup(g.id, u.id) }) },
                            label = { Text(u.name) },
                            leadingIcon = { Icon(Icons.Outlined.PersonAdd, null) },
                            enabled = !busy,
                            modifier = Modifier.testTag("group_add_${u.name}"),
                        )
                    }
                }
            }

            OutlinedButton(
                onClick = { deleting = true },
                enabled = !busy,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.padding(16.dp).testTag("group_delete"),
            ) {
                Icon(Icons.Outlined.Delete, null)
                Text(stringResource(R.string.admin_group_delete), Modifier.padding(start = 8.dp))
            }
            Column(Modifier.padding(bottom = 32.dp)) {}
        }
    }

    if (deleting) {
        ConfirmDialog(
            title = stringResource(R.string.admin_group_delete_title, group?.name.orEmpty()),
            text = stringResource(R.string.admin_group_delete_text),
            confirm = stringResource(R.string.admin_group_delete),
            onDismiss = { deleting = false },
            onConfirm = { act({ it.deleteGroup(groupId) }, done = onBack) },
        )
    }
}
