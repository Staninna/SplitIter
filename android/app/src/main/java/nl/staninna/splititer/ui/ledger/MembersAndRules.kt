package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EventRepeat
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.StopCircle
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import nl.staninna.splititer.ui.components.ActionRow
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.MenuAction
import nl.staninna.splititer.ui.components.MoneyPill
import nl.staninna.splititer.ui.components.NobodyToPick
import nl.staninna.splititer.ui.components.OverflowMenu
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.Sheet
import nl.staninna.splititer.ui.components.TagPill
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.formatDate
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

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun RecurringTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean) {
    var stopping by remember { mutableStateOf<Rule?>(null) }
    val rules = state.rules.sortedBy { it.stopped }
    LazyColumn(Modifier.fillMaxSize().testTag("rules_list")) {
        if (!readOnly) {
            item {
                ActionRow(
                    stringResource(R.string.new_rule),
                    Icons.Outlined.EventRepeat,
                    onClick = actions.onNewRule,
                    modifier = Modifier.padding(top = 8.dp).testTag("new_rule"),
                )
            }
        }
        if (state.due.isNotEmpty()) {
            item { SectionHeader(stringResource(R.string.due_now)) }
            items(state.due, key = { "due:${it.rule}:${it.occurrence}" }) { due ->
                if (readOnly) {
                    SegmentedRow(index = 0, count = 1, supporting = { Text(formatDate(due.occurrence)) }) { Text(due.title) }
                } else {
                    DueCard(state, due, actions)
                }
            }
        }
        item { SectionHeader(stringResource(R.string.rules)) }
        if (rules.isEmpty()) item { EmptyState(stringResource(R.string.no_rules), icon = Icons.Outlined.Repeat) }
        itemsIndexed(rules, key = { _, it -> "r:" + it.id }) { i, rule ->
            RuleRow(state, rule, i, rules.size, readOnly, actions, onStop = { stopping = rule })
        }
        item { Spacer(Modifier.height(48.dp)) }
    }
    stopping?.let { rule ->
        ConfirmDialog(
            title = stringResource(R.string.rule_stop_title, rule.template.title),
            text = stringResource(R.string.rule_stop_text),
            confirm = stringResource(R.string.rule_stop),
            onDismiss = { stopping = null },
            onConfirm = { actions.post(Events.RULE_STOPPED, Events.id(rule.id)) },
            icon = Icons.Outlined.StopCircle,
            destructive = true,
        )
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun RuleRow(state: LedgerState, rule: Rule, index: Int, count: Int, readOnly: Boolean, actions: LedgerActions, onStop: () -> Unit) {
    val t = rule.template
    val c = MaterialTheme.colorScheme
    val active = !readOnly && !rule.stopped
    SegmentedRow(
        index = index,
        count = count,
        onClick = if (active) ({ actions.onEditRule(rule.id) }) else null,
        leading = {
            IconBadge(
                Icons.Outlined.Repeat,
                tone = if (rule.stopped) Tone(c.surfaceContainerHighest, c.onSurfaceVariant) else Tone(c.tertiaryContainer, c.onTertiaryContainer),
                polygon = MaterialShapes.Cookie6Sided,
            )
        },
        supporting = {
            Column {
                Text(scheduleText(rule), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    when {
                        rule.stopped -> stringResource(R.string.rule_stopped)
                        rule.next != null -> stringResource(R.string.rule_next, formatDate(rule.next))
                        else -> stringResource(R.string.rule_ended)
                    },
                    color = if (rule.stopped) c.onSurfaceVariant else c.primary,
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        },
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(Money.format(t.amount, t.currency), style = MaterialTheme.typography.titleMediumEmphasized)
                if (active) {
                    OverflowMenu(
                        listOf(
                            MenuAction(stringResource(R.string.edit), Icons.Outlined.Edit, { actions.onEditRule(rule.id) }),
                            MenuAction(stringResource(R.string.rule_stop), Icons.Outlined.StopCircle, onStop, destructive = true),
                        ),
                    )
                }
            }
        },
        modifier = Modifier.testTag("rule_${rule.id}"),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                t.title.ifBlank { stringResource(R.string.kind_transfer) },
                style = MaterialTheme.typography.titleMedium,
                color = if (rule.stopped) c.onSurfaceVariant else c.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (rule.stopped) TagPill(stringResource(R.string.rule_stopped), tone = Tone(c.surfaceContainerHighest, c.onSurfaceVariant))
        }
    }
}

// Members

private sealed interface MemberDialog {
    data object Add : MemberDialog
    data class Rename(val member: Member) : MemberDialog
    data class Link(val member: Member) : MemberDialog
    data class Leave(val member: Member) : MemberDialog
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun MembersTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean) {
    val users by actions.container.users.collectAsStateWithLifecycle(null)
    LaunchedEffect(Unit) { actions.container.refreshUsers() }
    var dialog by remember { mutableStateOf<MemberDialog?>(null) }
    val isGroup = state.kind == "group"
    // Who is in, first; who left, after them.
    val members = state.members.sortedBy { it.left }
    LazyColumn(Modifier.fillMaxSize().testTag("members_list")) {
        if (isGroup && !readOnly) {
            item {
                ActionRow(
                    stringResource(R.string.add_member),
                    Icons.Outlined.PersonAdd,
                    onClick = { dialog = MemberDialog.Add },
                    modifier = Modifier.padding(top = 8.dp, bottom = 8.dp).testTag("add_member"),
                )
            }
        }
        item { SectionHeader(stringResource(R.string.members)) { Text(members.count { !it.left }.toString(), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) } }
        itemsIndexed(members, key = { _, it -> it.id }) { i, m ->
            MemberRow(state, m, i, members.size, readOnly, isGroup, actions, onDialog = { dialog = it })
        }
        if (isGroup && !readOnly) {
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 16.dp)) {
                    Icon(Icons.Outlined.Info, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        stringResource(R.string.leave_explain),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 12.dp),
                    )
                }
            }
        }
        item { Spacer(Modifier.height(48.dp)) }
    }

    // The server lists only people who share a group with you; members already here stay either way.
    val linkedUsers = state.members.mapNotNull { it.user }.toSet()
    val free = users.orEmpty().filter { it.id !in linkedUsers }
    val nobody = users != null && users.orEmpty().isEmpty()
    when (val d = dialog) {
        null -> Unit
        MemberDialog.Add -> AddMemberSheet(free, nobody, onDismiss = { dialog = null }) { user, guestName ->
            val m = NewMember(UUID.randomUUID().toString(), user?.name ?: guestName.orEmpty(), user?.id)
            actions.post(Events.MEMBER_ADDED, Events.memberAdded(m))
            dialog = null
        }
        is MemberDialog.Rename -> TextInputDialog(
            title = stringResource(R.string.rename_guest),
            label = stringResource(R.string.guest_name),
            initial = d.member.name,
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            onDismiss = { dialog = null },
            onConfirm = {
                actions.post(Events.MEMBER_RENAMED, Events.memberRenamed(d.member.id, it))
                dialog = null
            },
        )
        is MemberDialog.Link -> PickUserSheet(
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
            icon = if (d.member.id == state.me) Icons.AutoMirrored.Outlined.Logout else Icons.Outlined.PersonRemove,
            destructive = true,
        )
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
private fun MemberRow(
    state: LedgerState,
    m: Member,
    index: Int,
    count: Int,
    readOnly: Boolean,
    isGroup: Boolean,
    actions: LedgerActions,
    onDialog: (MemberDialog) -> Unit,
) {
    val c = MaterialTheme.colorScheme
    val isMe = m.id == state.me
    val canRename = m.guest && !m.left
    val canLink = m.guest && !m.left
    // As on the website, any member of a group can be taken out once their balance is zero.
    val canLeave = isGroup && !m.left
    val canRejoin = m.left
    val muted = Tone(c.surfaceContainerHighest, c.onSurfaceVariant)
    SegmentedRow(
        index = index,
        count = count,
        leading = { if (m.left) ShapedAvatar(m.name, size = 44.dp, tone = muted) else ShapedAvatar(m.name, size = 44.dp) },
        supporting = {
            Text(
                when {
                    m.balance > 0 -> stringResource(R.string.member_gets_back, Money.format(m.balance, state.currency))
                    m.balance < 0 -> stringResource(R.string.member_owes, Money.format(-m.balance, state.currency))
                    else -> stringResource(R.string.balance_settled)
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (m.balance != 0L) MoneyPill(signedMoney(m.balance, state.currency), m.balance, small = true)
                if (!readOnly && (canRename || canLink || canLeave || canRejoin)) {
                    OverflowMenu(
                        buildList {
                            if (canRename) add(MenuAction(stringResource(R.string.rename), Icons.Outlined.Edit, { onDialog(MemberDialog.Rename(m)) }))
                            if (canLink) add(MenuAction(stringResource(R.string.link_account), Icons.Outlined.Link, { onDialog(MemberDialog.Link(m)) }))
                            if (canLeave) {
                                add(
                                    MenuAction(
                                        stringResource(if (isMe) R.string.leave else R.string.remove),
                                        if (isMe) Icons.AutoMirrored.Outlined.Logout else Icons.Outlined.PersonRemove,
                                        { onDialog(MemberDialog.Leave(m)) },
                                        enabled = m.balance == 0L,
                                        destructive = true,
                                    ),
                                )
                            }
                            if (canRejoin) add(MenuAction(stringResource(R.string.rejoin), Icons.AutoMirrored.Outlined.Undo, { actions.post(Events.MEMBER_REJOINED, Events.id(m.id)) }))
                        },
                        modifier = Modifier.testTag("member_menu_${m.id}"),
                    )
                }
            }
        },
        modifier = Modifier.testTag("member_${m.id}"),
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(
                m.name,
                style = MaterialTheme.typography.titleMedium,
                color = if (m.left) c.onSurfaceVariant else c.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (isMe) TagPill(stringResource(R.string.you))
            if (m.guest) TagPill(stringResource(R.string.guest), tone = Tone(c.tertiaryContainer, c.onTertiaryContainer))
            if (m.left) TagPill(stringResource(R.string.member_left), tone = muted)
        }
    }
}

/** Someone to tap: their avatar, large, with the name under it. */
@Composable
private fun PersonButton(user: UserRef, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.width(84.dp).clip(MaterialTheme.shapes.large).clickable(role = Role.Button, onClick = onClick).padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        ShapedAvatar(user.name, size = 56.dp)
        Text(user.name, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

/** Add someone with an account with one tap, or type a guest's name. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun AddMemberSheet(users: List<UserRef>, nobody: Boolean, onDismiss: () -> Unit, onAdd: (UserRef?, String?) -> Unit) {
    var guest by remember { mutableStateOf("") }
    Sheet(stringResource(R.string.add_member), onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (nobody) NobodyToPick()
            if (users.isNotEmpty()) {
                Text(stringResource(R.string.add_user), style = MaterialTheme.typography.titleSmallEmphasized, color = MaterialTheme.colorScheme.primary)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    users.forEach { u -> PersonButton(u, onClick = { onAdd(u, null) }, Modifier.testTag("add_user_${u.id}")) }
                }
            }
            Text(
                stringResource(R.string.or_add_guest),
                style = MaterialTheme.typography.titleSmallEmphasized,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(top = 8.dp),
            )
            OutlinedTextField(
                value = guest,
                onValueChange = { guest = it.take(60) },
                label = { Text(stringResource(R.string.guest_name)) },
                singleLine = true,
                shape = MaterialTheme.shapes.large,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (guest.isNotBlank()) onAdd(null, guest.trim()) }),
                modifier = Modifier.fillMaxWidth().testTag("add_member_guest"),
            )
            Button(
                onClick = { onAdd(null, guest.trim()) },
                enabled = guest.isNotBlank(),
                shapes = ButtonDefaults.shapes(),
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("add_member_guest_ok"),
            ) {
                Icon(Icons.Outlined.PersonAdd, null, Modifier.padding(end = 8.dp))
                Text(stringResource(R.string.add_guest))
            }
        }
    }
}

/** A list of accounts to link a guest to, one tap each. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PickUserSheet(title: String, text: String, users: List<UserRef>, nobody: Boolean, onDismiss: () -> Unit, onPick: (UserRef) -> Unit) {
    Sheet(title, onDismiss) {
        Text(
            text,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 8.dp),
        )
        if (nobody) {
            NobodyToPick(Modifier.padding(horizontal = 24.dp))
        } else if (users.isEmpty()) {
            Text(stringResource(R.string.no_users), Modifier.padding(horizontal = 24.dp))
        }
        Column(Modifier.verticalScroll(rememberScrollState())) {
            users.forEachIndexed { i, u ->
                SegmentedRow(
                    index = i,
                    count = users.size,
                    onClick = { onPick(u) },
                    leading = { ShapedAvatar(u.name, size = 40.dp) },
                    trailing = { Icon(Icons.Outlined.Link, null) },
                    modifier = Modifier.testTag("pick_user_${u.id}"),
                ) { Text(u.name, style = MaterialTheme.typography.titleMedium) }
            }
        }
    }
}
