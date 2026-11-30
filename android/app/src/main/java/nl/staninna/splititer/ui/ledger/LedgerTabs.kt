package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import android.icu.text.ListFormatter
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.QrCode2
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Due
import nl.staninna.splititer.data.Entry
import nl.staninna.splititer.data.EntryView
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.Payer
import nl.staninna.splititer.data.QueuedEvent
import nl.staninna.splititer.data.Settle
import nl.staninna.splititer.data.Split
import nl.staninna.splititer.data.SplitPart
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.domain.compactIban
import nl.staninna.splititer.domain.epcPayload
import nl.staninna.splititer.domain.prettyIban
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.QrCode
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.clipEntry
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.moneyColor
import nl.staninna.splititer.ui.queuedLabel
import java.time.LocalDate
import java.util.UUID

/** "+€ 12,00" or "-€ 3,00": a change to a balance, with its sign. */
fun signedMoney(amount: Long, currency: String): String =
    if (amount > 0) "+" + Money.format(amount, currency) else Money.format(amount, currency)

@Composable
private fun payerLine(state: LedgerState, kind: String, payers: List<Payer>, split: Split): String {
    val names = payers.joinToString(", ") { state.memberName(it.member) }
    return when (kind) {
        "income" -> stringResource(R.string.entry_received_by, names)
        "transfer", "payment" -> stringResource(R.string.entry_from_to, names, state.memberName(split.parts.firstOrNull()?.member))
        else -> stringResource(R.string.entry_paid_by, names)
    }
}

private fun emojiFor(state: LedgerState, kind: String, category: String?): String = when (kind) {
    "payment" -> "🤝"
    "transfer" -> "💸"
    else -> state.category(category)?.emoji ?: "🏷️"
}

// Entries

@Composable
fun EntriesTab(state: LedgerState, queue: List<QueuedEvent>, actions: LedgerActions, readOnly: Boolean) {
    LazyColumn(Modifier.fillMaxSize()) {
        if (!readOnly && state.due.isNotEmpty()) {
            items(state.due, key = { "due:${it.rule}:${it.occurrence}" }) { due -> DueCard(state, due, actions) }
        }
        if (queue.isNotEmpty()) {
            item { SectionTitle(stringResource(R.string.not_synced_section)) }
            items(queue, key = { "q:${it.seq}" }) { QueuedRow(state, it, actions) }
        }
        if (state.entries.isEmpty() && queue.isEmpty()) item { EmptyState(stringResource(R.string.no_entries)) }
        items(state.entries, key = { it.id }) { EntryRow(state, it, onClick = { actions.onOpenEntry(it.id) }) }
        item { Column(Modifier.padding(bottom = 96.dp)) {} }
    }
}

@Composable
private fun EntryRow(state: LedgerState, entry: EntryView, onClick: () -> Unit) {
    val mine = entry.effects.firstOrNull { it.member == state.me }?.amount ?: 0
    val strike = if (entry.voided) TextDecoration.LineThrough else null
    ListItem(
        leadingContent = { Text(emojiFor(state, entry.kind, entry.category), style = MaterialTheme.typography.headlineSmall) },
        headlineContent = { Text(entry.title, textDecoration = strike, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = {
            Text(
                if (entry.voided) stringResource(R.string.entry_deleted)
                else payerLine(state, entry.kind, entry.payers, entry.split) + " · " + formatDate(entry.date),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        },
        trailingContent = {
            Column(horizontalAlignment = Alignment.End) {
                Text(Money.format(entry.amount, entry.currency), style = MaterialTheme.typography.titleSmall, textDecoration = strike)
                if (!entry.voided) {
                    Text(
                        if (mine == 0L) stringResource(R.string.not_involved) else stringResource(R.string.effect_you, signedMoney(mine, state.currency)),
                        style = MaterialTheme.typography.labelMedium,
                        color = moneyColor(mine),
                    )
                }
            }
        },
        modifier = Modifier.clickable(onClick = onClick).testTag("entry_${entry.id}"),
    )
}

@Composable
private fun QueuedRow(state: LedgerState, event: QueuedEvent, actions: LedgerActions) {
    val entry = remember(event.data) { Events.queuedEntry(event) }
    ListItem(
        leadingContent = {
            if (entry != null) Text(emojiFor(state, entry.kind, entry.category), style = MaterialTheme.typography.headlineSmall)
            else Icon(Icons.Outlined.CloudUpload, null)
        },
        headlineContent = {
            Text(
                entry?.title?.takeIf { it.isNotBlank() } ?: stringResource(queuedLabel(event.type)),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        supportingContent = {
            if (event.failed) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.ErrorOutline, null, tint = MaterialTheme.colorScheme.error)
                    Text(
                        stringResource(R.string.sync_failed_with, event.error.orEmpty()),
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(start = 4.dp),
                    )
                }
            } else {
                Text(stringResource(R.string.not_synced))
            }
        },
        trailingContent = {
            if (event.failed) {
                TextButton(onClick = { actions.discard(event) }, modifier = Modifier.testTag("discard_${event.seq}")) {
                    Text(stringResource(R.string.discard))
                }
            } else if (entry != null) {
                Text(Money.format(entry.amount, entry.currency), style = MaterialTheme.typography.titleSmall)
            }
        },
        modifier = Modifier.testTag("queued_${event.seq}"),
    )
}

@Composable
private fun DueCard(state: LedgerState, due: Due, actions: LedgerActions) {
    val rule = state.rules.firstOrNull { it.id == due.rule }
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.tertiaryContainer),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(stringResource(R.string.due_question, due.title), style = MaterialTheme.typography.titleMedium)
            Text(
                Money.format(due.amount, due.currency ?: rule?.template?.currency ?: state.currency) + " · " + formatDate(due.occurrence),
                style = MaterialTheme.typography.bodyMedium,
            )
            Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        val template = rule?.template ?: return@Button
                        val entry: Entry = template.copy(date = due.occurrence, rule = due.rule, occurrence = due.occurrence)
                        actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry))
                    },
                    enabled = rule != null,
                    modifier = Modifier.testTag("due_add"),
                ) { Text(stringResource(R.string.due_add)) }
                OutlinedButton(onClick = { actions.post(Events.RULE_SKIPPED, Events.ruleSkipped(due.rule, due.occurrence)) }) {
                    Text(stringResource(R.string.due_skip))
                }
            }
        }
    }
}

// Balances and settling

@Composable
fun BalancesTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean) {
    var paying by remember { mutableStateOf<Settle?>(null) }
    var qrFor by remember { mutableStateOf<Settle?>(null) }
    LazyColumn(Modifier.fillMaxSize()) {
        item { SectionTitle(stringResource(R.string.balances)) }
        items(state.members.filter { !it.left || it.balance != 0L }, key = { "m:" + it.id }) { m ->
            ListItem(
                headlineContent = { Text(if (m.id == state.me) stringResource(R.string.member_you, m.name) else m.name) },
                trailingContent = {
                    Text(
                        when {
                            m.balance > 0 -> stringResource(R.string.member_gets_back, Money.format(m.balance, state.currency))
                            m.balance < 0 -> stringResource(R.string.member_owes, Money.format(-m.balance, state.currency))
                            else -> stringResource(R.string.balance_settled)
                        },
                        color = moneyColor(m.balance),
                        style = MaterialTheme.typography.labelLarge,
                    )
                },
            )
        }
        item { SectionTitle(stringResource(R.string.settle_up)) }
        if (state.settle.isEmpty()) item { EmptyState(stringResource(R.string.all_settled)) }
        items(state.settle, key = { "s:${it.from}:${it.to}" }) { s ->
            SettleCard(state, s, readOnly, onPaid = { paying = s }, onQr = { qrFor = s }, onCopied = actions.showMessage)
        }
        // As on the website: said once, who gets paid without a QR code. Guests have no profile.
        val noIban = state.settle.map { it.to }.distinct().mapNotNull { state.member(it) }.filter { it.user != null && it.iban == null }
        if (noIban.any { it.id == state.me }) {
            item(key = "noiban:me") { IbanHint(stringResource(R.string.settle_noiban_me)) }
        }
        val others = noIban.filter { it.id != state.me }.map { it.name }
        if (others.isNotEmpty()) {
            item(key = "noiban:others") {
                IbanHint(stringResource(R.string.settle_noiban_others, ListFormatter.getInstance().format(others)))
            }
        }
        item { Column(Modifier.padding(bottom = 32.dp)) {} }
    }
    paying?.let { s ->
        ConfirmDialog(
            title = stringResource(R.string.mark_paid_title),
            text = stringResource(R.string.mark_paid_text, state.memberName(s.from), state.memberName(s.to), Money.format(s.amount, state.currency)),
            confirm = stringResource(R.string.mark_paid),
            onDismiss = { paying = null },
            onConfirm = {
                val entry = Entry(
                    kind = "payment",
                    title = "",
                    date = LocalDate.now().toString(),
                    currency = state.currency,
                    amount = s.amount,
                    payers = listOf(Payer(s.from, s.amount)),
                    split = Split("exact", listOf(SplitPart(s.to, s.amount))),
                )
                actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry))
            },
        )
    }
    qrFor?.let { s -> EpcDialog(state, s, onDismiss = { qrFor = null }) }
}

@Composable
private fun IbanHint(text: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).testTag("iban_hint")) {
        Icon(Icons.Outlined.Info, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            text,
            Modifier.padding(start = 12.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SettleCard(state: LedgerState, s: Settle, readOnly: Boolean, onPaid: () -> Unit, onQr: () -> Unit, onCopied: (String) -> Unit) {
    val clipboard = LocalClipboard.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val receiver = state.member(s.to)
    val iban = receiver?.iban
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(16.dp)) {
            Text(
                stringResource(R.string.settle_line, state.memberName(s.from), state.memberName(s.to)),
                style = MaterialTheme.typography.bodyLarge,
            )
            Text(Money.format(s.amount, state.currency), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
            if (iban != null) {
                Text(prettyIban(iban), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!readOnly) Button(onClick = onPaid, modifier = Modifier.testTag("mark_paid")) { Text(stringResource(R.string.mark_paid)) }
                if (iban != null) {
                    OutlinedButton(onClick = {
                        scope.launch {
                            clipboard.setClipEntry(clipEntry(compactIban(iban)))
                            onCopied(resources.getString(R.string.iban_copied))
                        }
                    }) {
                        Icon(Icons.Outlined.ContentCopy, null)
                        Text(stringResource(R.string.copy_iban), Modifier.padding(start = 8.dp))
                    }
                    if (state.currency == "EUR") {
                        OutlinedButton(onClick = onQr, modifier = Modifier.testTag("epc_qr")) {
                            Icon(Icons.Outlined.QrCode2, null)
                            Text(stringResource(R.string.payment_qr), Modifier.padding(start = 8.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EpcDialog(state: LedgerState, s: Settle, onDismiss: () -> Unit) {
    val receiver = state.member(s.to)
    val payload = remember(s) {
        epcPayload(receiver?.name.orEmpty(), receiver?.iban.orEmpty(), s.amount, "SplitIter: ${state.name}")
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.payment_qr)) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                if (payload != null) QrCode(payload, 240.dp) else Text(stringResource(R.string.qr_unavailable))
                Text(
                    stringResource(R.string.payment_qr_explain, receiver?.name.orEmpty(), Money.format(s.amount, state.currency)),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = 12.dp),
                )
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.close)) } },
    )
}

// Activity

@Composable
fun ActivityTab(state: LedgerState) {
    LazyColumn(Modifier.fillMaxSize()) {
        if (state.activity.isEmpty()) item { EmptyState(stringResource(R.string.no_activity)) }
        items(state.activity, key = { "a:" + it.seq }) { a ->
            ListItem(
                headlineContent = { Text(a.text) },
                supportingContent = { Text(formatDateTime(a.at)) },
            )
        }
    }
}
