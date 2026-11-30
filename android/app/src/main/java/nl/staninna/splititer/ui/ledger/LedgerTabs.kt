package nl.staninna.splititer.ui.ledger

import android.icu.text.ListFormatter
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Handshake
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.QrCode2
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.RequestQuote
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.RoundedPolygon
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
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.domain.compactIban
import nl.staninna.splititer.domain.epcPayload
import nl.staninna.splititer.domain.prettyIban
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.EmojiBadge
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.InfoHint
import nl.staninna.splititer.ui.components.MoneyPill
import nl.staninna.splititer.ui.components.QrCard
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.ShapedBadge
import nl.staninna.splititer.ui.components.TagPill
import nl.staninna.splititer.ui.components.clipEntry
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.parseInstant
import nl.staninna.splititer.ui.kindLabel
import nl.staninna.splititer.ui.queuedLabel
import nl.staninna.splititer.ui.theme.LocalMoneyColors
import java.time.LocalDate
import java.time.format.DateTimeFormatter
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

fun emojiFor(state: LedgerState, kind: String, category: String?): String = when (kind) {
    "payment" -> "🤝"
    "transfer" -> "💸"
    else -> state.category(category)?.emoji ?: "🏷️"
}

/** The emoji of an entry on a shape and colour that tell its kind apart at a glance. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun EntryBadge(state: LedgerState, kind: String, category: String?, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 44.dp, voided: Boolean = false) {
    val c = MaterialTheme.colorScheme
    val (polygon: RoundedPolygon, color) = when {
        voided -> MaterialShapes.Cookie4Sided to c.surfaceContainerHighest
        kind == "payment" -> MaterialShapes.Clover4Leaf to LocalMoneyColors.current.positiveContainer
        kind == "transfer" -> MaterialShapes.Cookie6Sided to c.tertiaryContainer
        kind == "income" -> MaterialShapes.Sunny to c.primaryContainer
        else -> MaterialShapes.Cookie4Sided to c.secondaryContainer
    }
    EmojiBadge(emojiFor(state, kind, category), modifier, size, polygon, color)
}

/** "Today", "Yesterday" or "Saturday 21 November", with the year when it isn't this one. */
@Composable
private fun dayLabel(iso: String): String {
    val date = runCatching { LocalDate.parse(iso.take(10)) }.getOrNull() ?: return iso
    val today = LocalDate.now()
    return when (date) {
        today -> stringResource(R.string.date_today)
        today.minusDays(1) -> stringResource(R.string.date_yesterday)
        else -> {
            val locale = LocalConfiguration.current.locales[0]
            date.format(DateTimeFormatter.ofPattern(if (date.year == today.year) "EEEE d MMMM" else "EEEE d MMMM yyyy", locale))
                .replaceFirstChar { it.titlecase(locale) }
        }
    }
}

// Entries

@Composable
fun EntriesTab(state: LedgerState, queue: List<QueuedEvent>, actions: LedgerActions, readOnly: Boolean) {
    // Entries come newest first; one group per day.
    val days = remember(state.entries) { state.entries.groupBy { it.date }.toList() }
    LazyColumn(Modifier.fillMaxSize().testTag("entries_list")) {
        if (!readOnly && state.due.isNotEmpty()) {
            items(state.due, key = { "due:${it.rule}:${it.occurrence}" }) { due -> DueCard(state, due, actions) }
        }
        if (queue.isNotEmpty()) {
            item { SectionHeader(stringResource(R.string.not_synced_section)) }
            itemsIndexed(queue, key = { _, it -> "q:${it.seq}" }) { i, it -> QueuedRow(state, it, actions, i, queue.size) }
        }
        if (state.entries.isEmpty() && queue.isEmpty()) {
            item {
                EmptyState(
                    stringResource(R.string.no_entries),
                    icon = Icons.AutoMirrored.Outlined.ReceiptLong,
                    title = stringResource(R.string.no_entries_title),
                    action = if (readOnly) null else stringResource(R.string.add_expense),
                    actionTag = "add_entry",
                    onAction = actions.onAddExpense,
                )
            }
        }
        days.forEach { (date, entries) ->
            item(key = "day:$date") {
                Text(
                    dayLabel(date),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 28.dp, end = 24.dp, top = 16.dp, bottom = 8.dp),
                )
            }
            itemsIndexed(entries, key = { _, it -> it.id }) { i, entry ->
                EntryRow(state, entry, i, entries.size, onClick = { actions.onOpenEntry(entry.id) })
            }
        }
        item { Spacer(Modifier.height(136.dp)) }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun EntryRow(state: LedgerState, entry: EntryView, index: Int, count: Int, onClick: () -> Unit) {
    val mine = entry.effects.firstOrNull { it.member == state.me }?.amount ?: 0
    val strike = if (entry.voided) TextDecoration.LineThrough else null
    SegmentedRow(
        index = index,
        count = count,
        onClick = onClick,
        leading = { EntryBadge(state, entry.kind, entry.category, voided = entry.voided) },
        supporting = {
            Text(
                when {
                    entry.notReceived != null -> stringResource(R.string.pay_notreceived)
                    entry.voided -> stringResource(R.string.entry_deleted)
                    entry.waiting -> stringResource(R.string.pay_waiting, state.memberName(entry.split.parts.firstOrNull()?.member))
                    // An untitled payment or loan already reads "Anna to Bob"; say what kind it is instead.
                    entry.rawTitle.isNullOrBlank() && (entry.kind == "payment" || entry.kind == "transfer") -> stringResource(kindLabel(entry.kind))
                    else -> payerLine(state, entry.kind, entry.payers, entry.split)
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        trailing = {
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(Money.format(entry.amount, entry.currency), style = MaterialTheme.typography.titleMediumEmphasized, textDecoration = strike)
                if (!entry.voided) {
                    // A repayment that waits counts in no balance yet.
                    if (entry.waiting) {
                        TagPill(stringResource(R.string.pay_waiting_tag))
                    } else if (mine == 0L) {
                        Text(stringResource(R.string.not_involved), style = MaterialTheme.typography.labelMedium)
                    } else {
                        MoneyPill(signedMoney(mine, state.currency), mine, small = true)
                    }
                }
            }
        },
        modifier = Modifier.testTag("entry_${entry.id}"),
    ) {
        Text(entry.title, style = MaterialTheme.typography.titleMedium, textDecoration = strike, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun QueuedRow(state: LedgerState, event: QueuedEvent, actions: LedgerActions, index: Int, count: Int) {
    val entry = remember(event.data) { Events.queuedEntry(event) }
    SegmentedRow(
        index = index,
        count = count,
        leading = {
            if (entry != null) {
                EntryBadge(state, entry.kind, entry.category)
            } else {
                ShapedBadge(MaterialShapes.Cookie4Sided.toShape(), MaterialTheme.colorScheme.surfaceContainerHighest, size = 44.dp) {
                    Icon(Icons.Outlined.CloudUpload, null)
                }
            }
        },
        supporting = {
            if (event.failed) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.ErrorOutline, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onErrorContainer)
                    Text(
                        stringResource(R.string.sync_failed_with, event.error.orEmpty()),
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        modifier = Modifier.padding(start = 4.dp),
                    )
                }
            } else {
                Text(stringResource(R.string.not_synced))
            }
        },
        trailing = {
            if (event.failed) {
                Button(
                    onClick = { actions.discard(event) },
                    shapes = ButtonDefaults.shapes(),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
                    modifier = Modifier.testTag("discard_${event.seq}"),
                ) {
                    Text(stringResource(R.string.discard))
                }
            } else if (entry != null) {
                Text(Money.format(entry.amount, entry.currency), style = MaterialTheme.typography.titleMediumEmphasized)
            }
        },
        colors = if (event.failed) {
            // Refused by the server: the row turns to the error colours until it is discarded.
            ListItemDefaults.segmentedColors(containerColor = MaterialTheme.colorScheme.errorContainer)
        } else {
            ListItemDefaults.segmentedColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)
        },
        modifier = Modifier.testTag("queued_${event.seq}"),
    ) {
        Text(
            entry?.title?.takeIf { it.isNotBlank() } ?: stringResource(queuedLabel(event.type)),
            style = MaterialTheme.typography.titleMedium,
            color = if (event.failed) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DueCard(state: LedgerState, due: Due, actions: LedgerActions) {
    val rule = state.rules.firstOrNull { it.id == due.rule }
    val c = MaterialTheme.colorScheme
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = c.tertiaryContainer, contentColor = c.onTertiaryContainer),
    ) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.Top) {
            ShapedBadge(MaterialShapes.Cookie6Sided.toShape(), c.tertiary, size = 44.dp) {
                Icon(Icons.Outlined.Repeat, null, tint = c.onTertiary)
            }
            Column(Modifier.padding(start = 16.dp).weight(1f)) {
                Text(stringResource(R.string.due_question, due.title), style = MaterialTheme.typography.titleMediumEmphasized)
                Text(
                    Money.format(due.amount, due.currency ?: rule?.template?.currency ?: state.currency) + " · " + formatDate(due.occurrence),
                    style = MaterialTheme.typography.bodyMedium,
                )
                Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val template = rule?.template ?: return@Button
                            val entry: Entry = template.copy(date = due.occurrence, rule = due.rule, occurrence = due.occurrence)
                            actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry))
                        },
                        enabled = rule != null,
                        shapes = ButtonDefaults.shapes(),
                        colors = ButtonDefaults.buttonColors(containerColor = c.tertiary, contentColor = c.onTertiary),
                        modifier = Modifier.testTag("due_add"),
                    ) { Text(stringResource(R.string.due_add)) }
                    OutlinedButton(onClick = { actions.post(Events.RULE_SKIPPED, Events.ruleSkipped(due.rule, due.occurrence)) }, shapes = ButtonDefaults.shapes()) {
                        Text(stringResource(R.string.due_skip))
                    }
                }
            }
        }
    }
}

// Balances and settling

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun BalancesTab(state: LedgerState, actions: LedgerActions, readOnly: Boolean, notReceived: String? = null) {
    var paying by remember { mutableStateOf<Settle?>(null) }
    var qrFor by remember { mutableStateOf<Settle?>(null) }
    // "Not received" from a notification opens its dialog here, once the repayment is in view.
    var payDialog by remember(notReceived) {
        mutableStateOf<PayDialog?>(state.entries.firstOrNull { it.id == notReceived && it.waiting && !it.voided }?.let { PayDialog.NotReceived(it) })
    }
    val shown = state.members.filter { !it.left || it.balance != 0L }
    val cards = remember(state) { payCards(state) }
    LazyColumn(Modifier.fillMaxSize().testTag("balances_list")) {
        // What waits for this person or for the other one: asked, to pay, or to confirm.
        if (cards.isNotEmpty()) {
            item { SectionHeader(stringResource(R.string.pay_section)) }
            items(cards, key = { it.key }) { card -> PayCardView(state, card, actions, readOnly, onDialog = { payDialog = it }) }
        }
        item {
            SectionHeader(stringResource(R.string.balances)) {
                InfoHint("balances", stringResource(R.string.hint_balances_title), stringResource(R.string.hint_balances))
            }
        }
        itemsIndexed(shown, key = { _, it -> "m:" + it.id }) { i, m ->
            SegmentedRow(
                index = i,
                count = shown.size,
                leading = { ShapedAvatar(m.name, size = 44.dp) },
                supporting = if (m.guest) ({ Text(stringResource(R.string.guest)) }) else null,
                trailing = {
                    val spoken = when {
                        m.balance > 0 -> stringResource(R.string.member_gets_back, Money.format(m.balance, state.currency))
                        m.balance < 0 -> stringResource(R.string.member_owes, Money.format(-m.balance, state.currency))
                        else -> stringResource(R.string.balance_settled)
                    }
                    MoneyPill(
                        if (m.balance == 0L) stringResource(R.string.balance_caption_settled) else signedMoney(m.balance, state.currency),
                        m.balance,
                        Modifier.clearAndSetSemantics { contentDescription = spoken },
                    )
                },
                modifier = Modifier.testTag("balance_${m.id}"),
            ) {
                // A pill that does not fit next to the name goes under it.
                FlowRow(itemVerticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(m.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (m.id == state.me) TagPill(stringResource(R.string.you))
                }
            }
        }
        if (state.settle.isEmpty()) {
            item {
                EmptyState(
                    stringResource(R.string.all_settled),
                    icon = Icons.Outlined.Handshake,
                    title = stringResource(R.string.all_settled_title),
                    action = if (readOnly) null else stringResource(R.string.add_expense),
                    actionTag = "empty_add_entry",
                    onAction = actions.onAddExpense,
                )
            }
        } else {
            item { SectionHeader(stringResource(R.string.settle_up)) }
            item {
                Text(
                    stringResource(R.string.settle_explain),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 8.dp),
                )
            }
        }
        items(state.settle, key = { "s:${it.from}:${it.to}" }) { s ->
            SettleCard(state, s, readOnly, onPaid = { paying = s }, onAsk = { payDialog = PayDialog.Ask(s) }, onQr = { qrFor = s }, onCopied = actions.showMessage)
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
        item { Spacer(Modifier.height(48.dp)) }
    }
    paying?.let { s ->
        // The payer says they paid and the receiver confirms; the receiver's own counts at once;
        // anyone else's waits for the receiver too.
        val amount = Money.format(s.amount, state.currency)
        val (title, text, confirm) = when (state.me) {
            s.from -> Triple(
                stringResource(R.string.pay_paid_title, state.memberName(s.to)),
                stringResource(R.string.pay_paid_text, state.memberName(s.to), amount),
                stringResource(R.string.pay_ipaid),
            )
            s.to -> Triple(stringResource(R.string.pay_got_title, amount, state.memberName(s.from)), stringResource(R.string.pay_got_text), stringResource(R.string.pay_received))
            else -> Triple(
                stringResource(R.string.mark_paid_title),
                stringResource(R.string.mark_paid_text, state.memberName(s.from), state.memberName(s.to), amount),
                stringResource(R.string.mark_paid),
            )
        }
        ConfirmDialog(
            title = title,
            text = text,
            confirm = confirm,
            onDismiss = { paying = null },
            icon = Icons.Outlined.Handshake,
            onConfirm = {
                val entry = Events.payment(s.from, s.to, s.amount, state.currency, LocalDate.now().toString())
                actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry))
            },
        )
    }
    payDialog?.let { d -> PayDialogs(state, d, actions, onDismiss = { payDialog = null }) }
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

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun SettleCard(state: LedgerState, s: Settle, readOnly: Boolean, onPaid: () -> Unit, onAsk: () -> Unit, onQr: () -> Unit, onCopied: (String) -> Unit) {
    val clipboard = LocalClipboard.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val payer = state.member(s.from)
    val receiver = state.member(s.to)
    val iban = receiver?.iban
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).testTag("settle_${s.from}_${s.to}"),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ShapedAvatar(payer?.name.orEmpty(), size = 40.dp)
                Icon(
                    Icons.AutoMirrored.Outlined.ArrowForward,
                    null,
                    Modifier.padding(horizontal = 6.dp).size(20.dp),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                ShapedAvatar(receiver?.name.orEmpty(), size = 40.dp)
                Spacer(Modifier.weight(1f))
                Text(Money.format(s.amount, state.currency), style = MaterialTheme.typography.headlineSmallEmphasized)
            }
            Text(
                stringResource(R.string.settle_line, state.memberName(s.from), state.memberName(s.to)),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(top = 12.dp),
            )
            if (iban != null) {
                Text(prettyIban(iban), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            FlowRow(
                Modifier.padding(top = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!readOnly) {
                    // The person owed asks, or says it came in; the payer says they paid; anyone
                    // else marks it, and the receiver confirms.
                    if (s.to == state.me) {
                        Button(onClick = onAsk, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("pay_ask")) {
                            Icon(Icons.Outlined.RequestQuote, null, Modifier.size(ButtonDefaults.IconSize))
                            Text(stringResource(R.string.pay_ask), Modifier.padding(start = ButtonDefaults.IconSpacing))
                        }
                        FilledTonalButton(onClick = onPaid, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("mark_paid")) {
                            Icon(Icons.Outlined.Check, null, Modifier.size(ButtonDefaults.IconSize))
                            Text(stringResource(R.string.pay_received), Modifier.padding(start = ButtonDefaults.IconSpacing))
                        }
                    } else {
                        Button(onClick = onPaid, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("mark_paid")) {
                            Icon(Icons.Outlined.Check, null, Modifier.size(ButtonDefaults.IconSize))
                            Text(stringResource(if (s.from == state.me) R.string.pay_ipaid else R.string.mark_paid), Modifier.padding(start = ButtonDefaults.IconSpacing))
                        }
                    }
                }
                if (iban != null) {
                    FilledTonalButton(
                        onClick = {
                            scope.launch {
                                clipboard.setClipEntry(clipEntry(compactIban(iban)))
                                onCopied(resources.getString(R.string.iban_copied))
                            }
                        },
                        shapes = ButtonDefaults.shapes(),
                        modifier = Modifier.testTag("copy_iban"),
                    ) {
                        Icon(Icons.Outlined.ContentCopy, null, Modifier.size(ButtonDefaults.IconSize))
                        Text(stringResource(R.string.copy_iban), Modifier.padding(start = ButtonDefaults.IconSpacing))
                    }
                    if (state.currency == "EUR") {
                        FilledTonalIconButton(onClick = onQr, shapes = IconButtonDefaults.shapes(), modifier = Modifier.testTag("epc_qr")) {
                            Icon(Icons.Outlined.QrCode2, stringResource(R.string.payment_qr))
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
        title = { Text(stringResource(R.string.payment_qr), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                if (payload != null) QrCard(payload) else Text(stringResource(R.string.qr_unavailable))
                Text(
                    Money.format(s.amount, state.currency),
                    style = MaterialTheme.typography.headlineSmallEmphasized,
                    modifier = Modifier.padding(top = 16.dp),
                )
                Text(
                    stringResource(R.string.payment_qr_explain, receiver?.name.orEmpty(), Money.format(s.amount, state.currency)),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        },
        confirmButton = { DialogConfirmButton(stringResource(R.string.close), onDismiss) },
    )
}

// Activity

/** Who did what, newest first, one group per day, with the time on each row. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ActivityTab(state: LedgerState) {
    val zone = java.time.ZoneId.systemDefault()
    val days = remember(state.activity) {
        state.activity.groupBy { a ->
            runCatching { parseInstant(a.at!!).atZone(zone).toLocalDate().toString() }.getOrDefault(a.at.orEmpty().take(10))
        }.toList()
    }
    val time = DateTimeFormatter.ofLocalizedTime(java.time.format.FormatStyle.SHORT)
    LazyColumn(Modifier.fillMaxSize().testTag("activity_list")) {
        if (state.activity.isEmpty()) {
            item { EmptyState(stringResource(R.string.no_activity), icon = Icons.Outlined.History, title = stringResource(R.string.no_activity_title)) }
        }
        days.forEach { (date, items) ->
            item(key = "day:$date") {
                Text(
                    dayLabel(date),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 28.dp, end = 24.dp, top = 16.dp, bottom = 8.dp),
                )
            }
            itemsIndexed(items, key = { _, it -> "a:" + it.seq }) { i, a ->
                SegmentedRow(
                    index = i,
                    count = items.size,
                    leading = { ShapedAvatar(a.author.orEmpty().ifBlank { "?" }, size = 40.dp) },
                    supporting = {
                        Text(runCatching { parseInstant(a.at!!).atZone(zone).format(time) }.getOrDefault(formatDateTime(a.at)))
                    },
                ) { Text(a.text, style = MaterialTheme.typography.bodyLarge) }
            }
        }
        item { Spacer(Modifier.height(48.dp)) }
    }
}
