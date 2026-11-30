package nl.staninna.splititer.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Api
import nl.staninna.splititer.ui.components.AvatarStack
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.userMessage

/**
 * One group of accounts, for admins: its name, who is in it (a chip takes someone out), who can
 * be put in, and deleting it. People only pick accounts that share a group with them.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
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
            if (groups != null) EmptyState(stringResource(R.string.admin_group_missing), Modifier.padding(padding), icon = Icons.Outlined.Groups)
            return@Scaffold
        }
        val c = MaterialTheme.colorScheme
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            HeroCard(Tone(c.secondaryContainer, c.onSecondaryContainer), Modifier.padding(top = 4.dp).testTag("group_hero"), decoration = MaterialShapes.Clover8Leaf) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ShapedAvatar(g.name, key = g.id, letters = 2, size = 72.dp, tone = Tone(c.secondary, c.onSecondary))
                    Column(Modifier.padding(start = 20.dp).weight(1f)) {
                        Text(g.name, style = MaterialTheme.typography.headlineMediumEmphasized, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(pluralStringResource(R.plurals.members_count, g.users.size, g.users.size), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (g.users.isNotEmpty()) AvatarStack(g.users.map { it.id to it.name }, Modifier.padding(top = 16.dp), size = 36.dp, max = 6, ring = c.secondaryContainer)
            }

            SectionHeader(stringResource(R.string.admin_group_name))
            var name by rememberSaveable(g.id, g.name) { mutableStateOf(g.name) }
            FormCard(Modifier.padding(horizontal = 16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(60) },
                        label = { Text(stringResource(R.string.admin_group_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                        modifier = Modifier.weight(1f).testTag("group_name"),
                    )
                    FilledTonalButton(
                        onClick = { act({ it.renameGroup(g.id, name.trim()) }) { scope.launch { snackbar.showSnackbar(resources.getString(R.string.saved)) } } },
                        enabled = !busy && name.isNotBlank() && name.trim() != g.name,
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("group_rename"),
                    ) { Text(stringResource(R.string.save)) }
                }
            }

            SectionHeader(stringResource(R.string.admin_group_people))
            // The people to add are listed right below.
            if (g.users.isEmpty()) EmptyState(stringResource(R.string.admin_group_empty), icon = Icons.Outlined.Groups, title = stringResource(R.string.admin_group_empty_title))
            g.users.forEachIndexed { i, m ->
                SegmentedRow(
                    index = i,
                    count = g.users.size,
                    leading = { ShapedAvatar(m.name, key = m.id, size = 44.dp) },
                    trailing = {
                        IconButton(onClick = { act({ it.removeFromGroup(g.id, m.id) }) }, enabled = !busy, modifier = Modifier.testTag("group_remove_${m.name}")) {
                            Icon(Icons.Outlined.PersonRemove, stringResource(R.string.admin_group_remove, m.name))
                        }
                    },
                    modifier = Modifier.testTag("group_member_${m.name}"),
                ) { Text(m.name, style = MaterialTheme.typography.titleMedium) }
            }

            val outside = users.orEmpty().filter { u -> !u.disabled && g.users.none { it.id == u.id } }
            if (outside.isNotEmpty()) {
                SectionHeader(stringResource(R.string.admin_group_add))
                outside.forEachIndexed { i, u ->
                    SegmentedRow(
                        index = i,
                        count = outside.size,
                        onClick = if (busy) null else ({ act({ it.addToGroup(g.id, u.id) }) }),
                        leading = { ShapedAvatar(u.name, key = u.id, size = 44.dp, tone = Tone(c.surfaceContainerHighest, c.onSurfaceVariant)) },
                        trailing = {
                            IconBadge(Icons.Outlined.PersonAdd, tone = Tone(c.primaryContainer, c.onPrimaryContainer), polygon = MaterialShapes.Cookie6Sided, size = 36.dp)
                        },
                        modifier = Modifier.testTag("group_add_${u.name}"),
                    ) { Text(u.name, style = MaterialTheme.typography.titleMedium, color = c.onSurfaceVariant) }
                }
            }

            OutlinedButton(
                onClick = { deleting = true },
                enabled = !busy,
                shapes = ButtonDefaults.shapes(),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 24.dp).testTag("group_delete"),
            ) {
                Icon(Icons.Outlined.Delete, null, Modifier.size(ButtonDefaults.IconSize))
                Text(stringResource(R.string.admin_group_delete), Modifier.padding(start = ButtonDefaults.IconSpacing))
            }
            Spacer(Modifier.height(32.dp))
        }
    }

    if (deleting) {
        ConfirmDialog(
            title = stringResource(R.string.admin_group_delete_title, group?.name.orEmpty()),
            text = stringResource(R.string.admin_group_delete_text),
            confirm = stringResource(R.string.admin_group_delete),
            onDismiss = { deleting = false },
            onConfirm = { act({ it.deleteGroup(groupId) }, done = onBack) },
            icon = Icons.Outlined.Delete,
            destructive = true,
        )
    }
}
