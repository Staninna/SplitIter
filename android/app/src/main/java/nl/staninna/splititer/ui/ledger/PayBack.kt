package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Handshake
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.RequestQuote
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R
import nl.staninna.splititer.data.EntryView
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.PayRequest
import nl.staninna.splititer.data.PaySite
import nl.staninna.splititer.data.Settle
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.domain.compactIban
import nl.staninna.splititer.domain.prettyIban
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.InfoHint
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.clipEntry
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.parseInstant
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

/** What a card under "Paying back" shows: a request still open, or a repayment that waits. */
sealed interface PayCard {
    val key: String

    data class Open(val request: PayRequest) : PayCard {
        override val key get() = "req:" + request.id
    }

    data class Waiting(val entry: EntryView) : PayCard {
        override val key get() = "wait:" + entry.id
    }
}

/**
 * The cards for the person reading, as the website shows them: open requests they asked or must
 * pay, oldest first, then repayments that wait for them or that they are waiting on.
 */
fun payCards(state: LedgerState): List<PayCard> {
    val me = state.me ?: return emptyList()
    val open = state.requests.filter { it.status == "open" && (it.from == me || it.to == me) }.map { PayCard.Open(it) }
    val waiting = state.entries
        .filter { it.kind == "payment" && it.waiting && !it.voided && (it.payers.firstOrNull()?.member == me || it.split.parts.firstOrNull()?.member == me) }
        .map { PayCard.Waiting(it) }
    return open + waiting
}

/** A dialog the balances tab can open for paying back. */
sealed interface PayDialog {
    /** Ask the payer of [settle] to pay back. */
    data class Ask(val settle: Settle) : PayDialog

    /** Add or change a request's link. */
    data class Link(val request: PayRequest) : PayDialog

    data class Cancel(val request: PayRequest) : PayDialog

    /** "I paid" on a request: a repayment of its whole amount, that waits. */
    data class PaidRequest(val request: PayRequest) : PayDialog

    /** "Received" on an open request: the asker records it, and it counts at once. */
    data class GotRequest(val request: PayRequest) : PayDialog

    data class NotReceived(val entry: EntryView) : PayDialog
}

/** A link this old may have expired: a Tikkie lasts 14 days. */
private const val LINK_DAYS = 14L

/** The card of one request or waiting repayment, for the person reading it. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun PayCardView(state: LedgerState, card: PayCard, actions: LedgerActions, readOnly: Boolean, onDialog: (PayDialog) -> Unit) {
    val me = state.me
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).testTag("pay_${card.key}"),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when (card) {
                is PayCard.Open -> {
                    val r = card.request
                    val asker = r.to == me
                    PayHead(
                        avatar = state.memberName(if (asker) r.from else r.to),
                        title = if (asker) stringResource(R.string.pay_asked, state.memberName(r.from)) else stringResource(R.string.pay_asks, state.memberName(r.to)),
                        sub = stringResource(R.string.pay_asked_on, formatDate(r.at)),
                        amount = Money.format(r.amount, state.currency),
                    )
                    if (asker) {
                        // What the open requests ask together, against what is owed now (nothing, without a suggestion).
                        val pair = state.settle.firstOrNull { it.from == r.from && it.to == r.to }
                        if ((pair?.requested ?: r.amount) > (pair?.amount ?: 0L)) PayNote(stringResource(R.string.pay_ask_over, state.memberName(r.from)), null, tag = "pay_over")
                    }
                    r.notReceived?.let {
                        PayNote(
                            if (asker) stringResource(R.string.pay_notreceived_mine) else stringResource(R.string.pay_notreceived_note, state.memberName(r.to)),
                            it.message,
                            tag = "pay_note",
                        )
                    }
                    if (r.link != null) LinkLine(r.link, r.linkSite, r.linkAt)
                    if (!asker) IbanLine(state, r.to)
                    if (!readOnly) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (asker) {
                                PayButton(stringResource(R.string.pay_received), Icons.Outlined.Check, "pay_got", filled = true) { onDialog(PayDialog.GotRequest(r)) }
                                PayButton(
                                    stringResource(if (r.link == null) R.string.pay_link_add else R.string.pay_link_change),
                                    Icons.Outlined.Link,
                                    "pay_link",
                                ) { onDialog(PayDialog.Link(r)) }
                                TextButton(onClick = { onDialog(PayDialog.Cancel(r)) }, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("pay_cancel")) {
                                    Text(stringResource(R.string.pay_cancel))
                                }
                            } else {
                                val uri = LocalUriHandler.current
                                // The link itself, never through a redirect, so the bank's own app opens it.
                                if (r.link != null) PayButton(stringResource(R.string.pay_pay), Icons.AutoMirrored.Outlined.OpenInNew, "pay_open", filled = true) { runCatching { uri.openUri(r.link) } }
                                PayButton(stringResource(R.string.pay_ipaid), Icons.Outlined.Check, "pay_ipaid", filled = r.link == null) { onDialog(PayDialog.PaidRequest(r)) }
                                CopyIbanButton(state, r.to, actions)
                            }
                        }
                    }
                }
                is PayCard.Waiting -> {
                    val e = card.entry
                    val payer = e.payers.firstOrNull()?.member
                    val receiver = e.split.parts.firstOrNull()?.member
                    val mine = receiver == me
                    PayHead(
                        avatar = state.memberName(if (mine) payer else receiver),
                        title = if (mine) stringResource(R.string.pay_check, state.memberName(payer)) else stringResource(R.string.pay_waiting, state.memberName(receiver)),
                        sub = if (mine) stringResource(R.string.pay_check_sub) else stringResource(R.string.pay_waiting_sub, state.memberName(receiver)),
                        amount = Money.format(e.amount, e.currency),
                        hint = { InfoHint("waiting", stringResource(R.string.hint_waiting_title), stringResource(R.string.hint_waiting), compact = true) },
                    )
                    if (mine && !readOnly) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            PayButton(stringResource(R.string.pay_received), Icons.Outlined.Check, "pay_received", filled = true) {
                                actions.post(Events.SETTLEMENT_CONFIRMED, Events.id(e.id))
                            }
                            PayButton(stringResource(R.string.pay_notreceived), Icons.Outlined.Close, "pay_notreceived") { onDialog(PayDialog.NotReceived(e)) }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PayHead(avatar: String, title: String, sub: String, amount: String, hint: (@Composable () -> Unit)? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        ShapedAvatar(avatar, size = 40.dp)
        Column(Modifier.padding(start = 12.dp, end = 8.dp).weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium)
                hint?.invoke()
            }
            Text(sub, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(amount, style = MaterialTheme.typography.headlineSmallEmphasized)
    }
}

/** A line to read before paying: Not received, or asking for more than the debt. */
@Composable
private fun PayNote(text: String, message: String?, tag: String) {
    Row(
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.errorContainer, MaterialTheme.shapes.medium).padding(12.dp).testTag(tag),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(Icons.Outlined.ErrorOutline, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onErrorContainer)
        Column(Modifier.padding(start = 8.dp)) {
            Text(text, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = MaterialTheme.colorScheme.onErrorContainer)
            if (!message.isNullOrBlank()) Text("\"$message\"", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onErrorContainer)
        }
    }
}

/** The payment site's badge and name, or a warning for a site SplitIter doesn't know, and the link's age. */
@Composable
private fun LinkLine(link: String, site: PaySite?, at: String?) {
    val old = at != null && runCatching { Duration.between(parseInstant(at), Instant.now()).toDays() >= LINK_DAYS }.getOrDefault(false)
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.testTag("pay_site")) {
        SiteBadge(site)
        Column(Modifier.padding(start = 12.dp)) {
            if (site != null) {
                Text(site.name, style = MaterialTheme.typography.titleSmall)
            } else {
                Text(stringResource(R.string.pay_link_unknown), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.error)
            }
            // An unknown site shows where the link goes, to check before paying.
            val added = stringResource(if (old) R.string.pay_link_old else R.string.pay_link_added, formatDate(at))
            Text(
                if (site == null) hostOf(link) + " · " + added else added,
                style = MaterialTheme.typography.bodySmall,
                color = if (old) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun hostOf(link: String): String = runCatching { java.net.URI(link).host }.getOrNull() ?: link

/** A known site's letter on its own colour; a warning sign for any other. Drawn, not their logos. */
@Composable
fun SiteBadge(site: PaySite?) {
    val (letter, color) = when (site?.key) {
        "tikkie" -> "T" to Color(0xFF4B3FCE)
        "rabobank" -> "R" to Color(0xFF000099)
        "ing" -> "I" to Color(0xFFCC4E00)
        "abnamro" -> "A" to Color(0xFF00716B)
        "bunq" -> "b" to Color(0xFF1F6FB2)
        "revolut" -> "R" to Color(0xFF191C1F)
        "ideal" -> "i" to Color(0xFFCC0066)
        else -> null to MaterialTheme.colorScheme.errorContainer
    }
    Box(Modifier.size(36.dp).background(color, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
        if (letter != null) {
            Text(letter, color = Color.White, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold))
        } else {
            Icon(Icons.Outlined.WarningAmber, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onErrorContainer)
        }
    }
}

/** The IBAN of the person to pay, always there to copy; or that they have none. */
@Composable
private fun IbanLine(state: LedgerState, member: String) {
    val iban = state.member(member)?.iban
    Text(
        if (iban != null) stringResource(R.string.pay_iban, state.memberName(member)) + ": " + prettyIban(iban) else stringResource(R.string.pay_noiban, state.memberName(member)),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CopyIbanButton(state: LedgerState, member: String, actions: LedgerActions) {
    val iban = state.member(member)?.iban ?: return
    val clipboard = LocalClipboard.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    PayButton(stringResource(R.string.copy_iban), Icons.Outlined.ContentCopy, "pay_copy_iban") {
        scope.launch {
            clipboard.setClipEntry(clipEntry(compactIban(iban)))
            actions.showMessage(resources.getString(R.string.iban_copied))
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PayButton(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, tag: String, filled: Boolean = false, onClick: () -> Unit) {
    val content: @Composable () -> Unit = {
        Icon(icon, null, Modifier.size(ButtonDefaults.IconSize))
        Text(text, Modifier.padding(start = ButtonDefaults.IconSpacing))
    }
    if (filled) {
        Button(onClick = onClick, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag(tag)) { content() }
    } else {
        FilledTonalButton(onClick = onClick, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag(tag)) { content() }
    }
}

/** The dialog [dialog] names, with what each posts. */
@Composable
fun PayDialogs(state: LedgerState, dialog: PayDialog, actions: LedgerActions, onDismiss: () -> Unit) {
    val today = LocalDate.now().toString()
    when (dialog) {
        is PayDialog.Ask -> AskDialog(state, dialog.settle, actions, onDismiss)
        is PayDialog.Link -> LinkDialog(dialog.request, actions, onDismiss)
        is PayDialog.Cancel -> ConfirmDialog(
            title = stringResource(R.string.pay_cancel_title),
            text = stringResource(R.string.pay_cancel_text, state.memberName(dialog.request.from)),
            confirm = stringResource(R.string.pay_cancel),
            onDismiss = onDismiss,
            onConfirm = { actions.post(Events.PAYMENT_CANCELLED, Events.id(dialog.request.id)) },
            icon = Icons.Outlined.Close,
            destructive = true,
        )
        is PayDialog.PaidRequest -> {
            val r = dialog.request
            ConfirmDialog(
                title = stringResource(R.string.pay_paid_title, state.memberName(r.to)),
                text = stringResource(R.string.pay_paid_text, state.memberName(r.to), Money.format(r.amount, state.currency)),
                confirm = stringResource(R.string.pay_ipaid),
                onDismiss = onDismiss,
                icon = Icons.Outlined.Handshake,
                onConfirm = {
                    val entry = Events.payment(r.from, r.to, r.amount, state.currency, today)
                    actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry, request = r.id))
                },
            )
        }
        is PayDialog.GotRequest -> {
            val r = dialog.request
            ConfirmDialog(
                title = stringResource(R.string.pay_got_title, Money.format(r.amount, state.currency), state.memberName(r.from)),
                text = stringResource(R.string.pay_got_text),
                confirm = stringResource(R.string.pay_received),
                onDismiss = onDismiss,
                icon = Icons.Outlined.Handshake,
                onConfirm = {
                    val entry = Events.payment(r.from, r.to, r.amount, state.currency, today)
                    actions.post(Events.ENTRY_CREATED, Events.entry(UUID.randomUUID().toString(), entry, request = r.id))
                },
            )
        }
        is PayDialog.NotReceived -> NotReceivedDialog(state, dialog.entry, actions, onDismiss)
    }
}

/** Asks the payer of [settle] to pay back: the amount starts at what they owe, a link may go with it. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun AskDialog(state: LedgerState, settle: Settle, actions: LedgerActions, onDismiss: () -> Unit) {
    val name = state.memberName(settle.from)
    var amount by remember { mutableStateOf(Money.toInput(settle.amount, state.currency)) }
    var link by remember { mutableStateOf("") }
    val parsed = Money.parse(amount, state.currency)
    val amountOk = parsed != null && parsed in 1..settle.amount
    val linkOk = link.isBlank() || isHttps(link)
    // Together with the open ones, more than they owe: allowed, but said.
    val over = parsed != null && settle.requested + parsed > settle.amount
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.RequestQuote) },
        title = { Text(stringResource(R.string.pay_ask_title, name), textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.pay_ask_owes, name, Money.format(settle.amount, state.currency)))
                OutlinedTextField(
                    value = amount,
                    onValueChange = { amount = it.take(20) },
                    label = { Text(stringResource(R.string.pay_amount)) },
                    singleLine = true,
                    isError = !amountOk,
                    supportingText = if (amountOk) null else ({ Text(stringResource(if (parsed != null && parsed > settle.amount) R.string.pay_toomuch else R.string.pay_amount_invalid)) }),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier.fillMaxWidth().testTag("pay_ask_amount"),
                )
                OutlinedTextField(
                    value = link,
                    onValueChange = { link = it.take(1000) },
                    label = { Text(stringResource(R.string.pay_link)) },
                    placeholder = { Text("https://tikkie.me/…") },
                    singleLine = true,
                    isError = !linkOk,
                    supportingText = { Text(stringResource(if (linkOk) R.string.pay_link_help else R.string.pay_link_invalid)) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None),
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier.fillMaxWidth().testTag("pay_ask_link"),
                )
                if (over) {
                    Text(
                        stringResource(R.string.pay_ask_over, name),
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.testTag("pay_ask_over"),
                    )
                }
            }
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.pay_ask_send),
                onClick = {
                    actions.post(Events.PAYMENT_REQUESTED, Events.paymentRequested(UUID.randomUUID().toString(), settle.from, parsed!!, link.trim().ifBlank { null }))
                    onDismiss()
                },
                enabled = amountOk && linkOk,
                modifier = Modifier.testTag("pay_ask_send"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

private fun isHttps(text: String): Boolean {
    val t = text.trim()
    return t.startsWith("https://", ignoreCase = true) && t.length > "https://".length && t.none { it.isWhitespace() }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun LinkDialog(request: PayRequest, actions: LedgerActions, onDismiss: () -> Unit) {
    var link by remember { mutableStateOf(request.link.orEmpty()) }
    val ok = isHttps(link)
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.Link) },
        title = { Text(stringResource(R.string.pay_link_title), textAlign = TextAlign.Center) },
        text = {
            OutlinedTextField(
                value = link,
                onValueChange = { link = it.take(1000) },
                label = { Text(stringResource(R.string.pay_link_label)) },
                placeholder = { Text("https://tikkie.me/…") },
                singleLine = true,
                isError = link.isNotBlank() && !ok,
                supportingText = { Text(stringResource(if (link.isBlank() || ok) R.string.pay_link_help else R.string.pay_link_invalid)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None),
                shape = MaterialTheme.shapes.large,
                modifier = Modifier.fillMaxWidth().testTag("pay_link_field"),
            )
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.save),
                onClick = {
                    actions.post(Events.PAYMENT_LINK_SET, Events.linkSet(request.id, link.trim()))
                    onDismiss()
                },
                enabled = ok,
                modifier = Modifier.testTag("pay_link_save"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun NotReceivedDialog(state: LedgerState, entry: EntryView, actions: LedgerActions, onDismiss: () -> Unit) {
    var message by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.Close, destructive = true) },
        title = { Text(stringResource(R.string.pay_not_title), textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.pay_not_text, state.memberName(entry.payers.firstOrNull()?.member)))
                OutlinedTextField(
                    value = message,
                    onValueChange = { message = it.take(500) },
                    label = { Text(stringResource(R.string.pay_not_message)) },
                    shape = MaterialTheme.shapes.large,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().testTag("pay_not_message"),
                )
            }
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.pay_notreceived),
                onClick = {
                    actions.post(Events.SETTLEMENT_DISPUTED, Events.disputed(entry.id, message))
                    onDismiss()
                },
                destructive = true,
                modifier = Modifier.testTag("pay_not_send"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}
