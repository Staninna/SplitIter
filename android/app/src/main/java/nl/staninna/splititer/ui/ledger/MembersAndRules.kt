package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.Member
import nl.staninna.splititer.data.NewMember
import nl.staninna.splititer.data.Rule
import nl.staninna.splititer.data.UserRef
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.NobodyToPick
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.moneyColor
import java.util.UUID

// Recurring rules

@Composable
fun scheduleText(rule: Rule): String {
    val every = when (rule.every) {
        "week" -> pluralStringResource(R.plurals.every_week, rule.interval, rule.interval)
        "year" -> pluralStringResource(R.plurals.every_year, rule.interval, rule.interval)
        else -> pluralStringResource(R.plurals.every_month, rule.interval, rule.interval)
    }
    val mode = stringResource(if (rule.mode == "auto") R.string.rule_mode_auto else R.string.rule_mode_confirm)
    return "$every · $mode"
}

@Composable
fun RecurringTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean) {
    var stopping by remember { mutableStateOf<Rule?>(null) }
    val rules = state.rules.sortedBy { it.stopped }
    LazyColumn(Modifier.fillMaxSize()) {
        if (!readOnly) {
            item {
                FilledTonalButton(
                    onClick = actions.onNewRule,
                    modifier = Modifier.padding(16.dp).testTag("new_rule"),
                ) {
                    Icon(Icons.Outlined.Add, null)
                    Text(stringResource(R.string.new_rule), Modifier.padding(start = 8.dp))
                }
            }
        }
        if (state.due.isNotEmpty()) {
            item { SectionTitle(stringResource(R.string.due_now)) }
            items(state.due, key = { "due:${it.rule}:${it.occurrence}" }) { due ->
                ListItem(
                    headlineContent = { Text(due.title) },
                    supportingContent = { Text(formatDate(due.occurrence)) },
                    trailingContent = {
                        if (!readOnly) {
                            TextButton(onClick = { actions.post(Events.RULE_SKIPPED, Events.ruleSkipped(due.rule, due.occurrence)) }) {
                                Text(stringResource(R.string.due_skip))
                            }
                        }
                    },
                )
            }
        }
        item { SectionTitle(stringResource(R.string.rules)) }
        if (rules.isEmpty()) item { EmptyState(stringResource(R.string.no_rules)) }
        items(rules, key = { "r:" + it.id }) { rule ->
            var menu by remember { mutableStateOf(false) }
            val t = rule.template
            ListItem(
                leadingContent = { Icon(Icons.Outlined.Repeat, null) },
                headlineContent = { Text(t.title.ifBlank { stringResource(R.string.kind_transfer) }) },
                supportingContent = {
                    Column {
                        Text(Money.format(t.amount, t.currency) + " · " + scheduleText(rule))
                        Text(
                            when {
                                rule.stopped -> stringResource(R.string.rule_stopped)
                                rule.next != null -> stringResource(R.string.rule_next, formatDate(rule.next))
                                else -> stringResource(R.string.rule_ended)
                            },
                        )
                    }
                },
                trailingContent = {
                    if (!readOnly && !rule.stopped) {
                        Box {
                            IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, stringResource(R.string.more)) }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                DropdownMenuItem(text = { Text(stringResource(R.string.edit)) }, onClick = {
                                    menu = false
                                    actions.onEditRule(rule.id)
                                })
                                DropdownMenuItem(text = { Text(stringResource(R.string.rule_stop)) }, onClick = {
                                    menu = false
                                    stopping = rule
                                })
                            }
                        }
                    }
                },
                modifier = if (!readOnly && !rule.stopped) Modifier.clickable { actions.onEditRule(rule.id) } else Modifier,
            )
        }
        item { Column(Modifier.padding(bottom = 32.dp)) {} }
    }
    stopping?.let { rule ->
        ConfirmDialog(
            title = stringResource(R.string.rule_stop_title, rule.template.title),
            text = stringResource(R.string.rule_stop_text),
            confirm = stringResource(R.string.rule_stop),
            onDismiss = { stopping = null },
            onConfirm = { actions.post(Events.RULE_STOPPED, Events.id(rule.id)) },
        )
    }
}

// Members

private sealed interface MemberDialog {
    data object Add : MemberDialog
    data class Rename(val member: Member) : MemberDialog
    data class Link(val member: Member) : MemberDialog
    data class Leave(val member: Member) : MemberDialog
}

@Composable
fun MembersTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean) {
    val users by actions.container.users.collectAsStateWithLifecycle(null)
    LaunchedEffect(Unit) { actions.container.refreshUsers() }
    var dialog by remember { mutableStateOf<MemberDialog?>(null) }
    val isGroup = state.kind == "group"
    LazyColumn(Modifier.fillMaxSize()) {
        if (isGroup && !readOnly) {
            item {
                FilledTonalButton(onClick = { dialog = MemberDialog.Add }, modifier = Modifier.padding(16.dp).testTag("add_member")) {
                    Icon(Icons.Outlined.Add, null)
                    Text(stringResource(R.string.add_member), Modifier.padding(start = 8.dp))
                }
            }
        }
        items(state.members, key = { it.id }) { m ->
            var menu by remember { mutableStateOf(false) }
            val isMe = m.id == state.me
            ListItem(
                headlineContent = { Text(if (isMe) stringResource(R.string.member_you, m.name) else m.name) },
                supportingContent = {
                    val tags = buildList {
                        if (m.guest) add(stringResource(R.string.guest))
                        if (m.left) add(stringResource(R.string.member_left))
                    }
                    if (tags.isNotEmpty()) Text(tags.joinToString(" · "))
                },
                trailingContent = {
                    androidx.compose.foundation.layout.Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        if (m.balance != 0L) {
                            Text(
                                Money.format(m.balance, state.currency),
                                color = moneyColor(m.balance),
                                style = MaterialTheme.typography.labelLarge,
                            )
                        }
                        val canRename = m.guest && !m.left
                        val canLink = m.guest && !m.left
                        // As on the website, any member of a group can be taken out once their balance is zero.
                        val canLeave = isGroup && !m.left
                        val canRejoin = m.left
                        if (!readOnly && (canRename || canLink || canLeave || canRejoin)) {
                            Box {
                                IconButton(onClick = { menu = true }, modifier = Modifier.testTag("member_menu_${m.id}")) {
                                    Icon(Icons.Outlined.MoreVert, stringResource(R.string.more))
                                }
                                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                    if (canRename) DropdownMenuItem(text = { Text(stringResource(R.string.rename)) }, onClick = {
                                        menu = false
                                        dialog = MemberDialog.Rename(m)
                                    })
                                    if (canLink) DropdownMenuItem(text = { Text(stringResource(R.string.link_account)) }, onClick = {
                                        menu = false
                                        dialog = MemberDialog.Link(m)
                                    })
                                    if (canLeave) DropdownMenuItem(
                                        text = { Text(stringResource(if (isMe) R.string.leave else R.string.remove)) },
                                        enabled = m.balance == 0L,
                                        onClick = {
                                            menu = false
                                            dialog = MemberDialog.Leave(m)
                                        },
                                    )
                                    if (canRejoin) DropdownMenuItem(text = { Text(stringResource(R.string.rejoin)) }, onClick = {
                                        menu = false
                                        actions.post(Events.MEMBER_REJOINED, Events.id(m.id))
                                    })
                                }
                            }
                        }
                    }
                },
            )
        }
        if (isGroup && !readOnly) {
            item {
                Text(
                    stringResource(R.string.leave_explain),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(16.dp),
                )
            }
        }
    }

    // The server lists only people who share a group with you; members already here stay either way.
    val linkedUsers = state.members.mapNotNull { it.user }.toSet()
    val free = users.orEmpty().filter { it.id !in linkedUsers }
    val nobody = users != null && users.orEmpty().isEmpty()
    when (val d = dialog) {
        null -> Unit
        MemberDialog.Add -> AddMemberDialog(free, nobody, onDismiss = { dialog = null }) { user, guestName ->
            val m = NewMember(UUID.randomUUID().toString(), user?.name ?: guestName.orEmpty(), user?.id)
            actions.post(Events.MEMBER_ADDED, Events.memberAdded(m))
            dialog = null
        }
        is MemberDialog.Rename -> TextInputDialog(
            title = stringResource(R.string.rename_guest),
            label = stringResource(R.string.guest_name),
            initial = d.member.name,
            onDismiss = { dialog = null },
            onConfirm = {
                actions.post(Events.MEMBER_RENAMED, Events.memberRenamed(d.member.id, it))
                dialog = null
            },
        )
        is MemberDialog.Link -> PickUserDialog(
            title = stringResource(R.string.link_title, d.member.name),
            text = stringResource(R.string.link_text),
            users = free,
            nobody = nobody,
            onDismiss = { dialog = null },
        ) {
            actions.post(Events.MEMBER_LINKED, Events.memberLinked(d.member.id, it.id))
            dialog = null
        }
        is MemberDialog.Leave -> ConfirmDialog(
            title = stringResource(if (d.member.id == state.me) R.string.leave_title else R.string.remove_title, d.member.name),
            text = stringResource(R.string.leave_text),
            confirm = stringResource(if (d.member.id == state.me) R.string.leave else R.string.remove),
            onDismiss = { dialog = null },
            onConfirm = { actions.post(Events.MEMBER_LEFT, Events.id(d.member.id)) },
        )
    }
}

@Composable
private fun AddMemberDialog(users: List<UserRef>, nobody: Boolean, onDismiss: () -> Unit, onAdd: (UserRef?, String?) -> Unit) {
    var guest by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.add_member)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (nobody) NobodyToPick()
                if (users.isNotEmpty()) {
                    Text(stringResource(R.string.add_user), style = MaterialTheme.typography.labelLarge)
                    users.forEach { u ->
                        AssistChip(onClick = { onAdd(u, null) }, label = { Text(u.name) }, modifier = Modifier.padding(end = 8.dp))
                    }
                }
                Text(stringResource(R.string.or_add_guest), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 12.dp))
                OutlinedTextField(
                    value = guest,
                    onValueChange = { guest = it.take(60) },
                    label = { Text(stringResource(R.string.guest_name)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth().testTag("add_member_guest"),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onAdd(null, guest.trim()) }, enabled = guest.isNotBlank()) { Text(stringResource(R.string.add_guest)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
private fun PickUserDialog(title: String, text: String, users: List<UserRef>, nobody: Boolean, onDismiss: () -> Unit, onPick: (UserRef) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                Text(text)
                if (nobody) NobodyToPick(Modifier.padding(top = 8.dp))
                else if (users.isEmpty()) Text(stringResource(R.string.no_users), Modifier.padding(top = 8.dp))
                LazyColumn(Modifier.heightIn(max = 320.dp)) {
                    items(users, key = { it.id }) { u ->
                        ListItem(headlineContent = { Text(u.name) }, modifier = Modifier.clickable { onPick(u) })
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}
