package nl.staninna.splititer.ui.entry

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.RestoreFromTrash
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.EntryView
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.ReceiptPhoto
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.moneyColor
import nl.staninna.splititer.ui.components.userMessage
import nl.staninna.splititer.ui.kindLabel
import nl.staninna.splititer.ui.ledger.signedMoney

/** One entry: what it is now, what it did to each balance, and every version with its author. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EntryHistoryScreen(container: AppContainer, ledgerId: String, entryId: String, onBack: () -> Unit, onEdit: () -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val ledgerFlow = remember(ledgerId) { container.ledger(ledgerId) }
    val ledger by ledgerFlow.collectAsStateWithLifecycle(null)
    val historyFlow = remember(ledgerId, entryId) { container.entryHistory(ledgerId, entryId) }
    val history by historyFlow.collectAsStateWithLifecycle(null)
    var error by remember { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf(false) }
    LaunchedEffect(entryId, ledger?.seq) {
        error = container.refreshEntryHistory(ledgerId, entryId).exceptionOrNull()?.userMessage(context)
    }
    val state = ledger
    val entry = state?.entries?.firstOrNull { it.id == entryId }
    val readOnly = state?.archived == true

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(entry?.title.orEmpty()) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
                actions = {
                    if (entry != null && !readOnly) {
                        if (entry.voided) {
                            IconButton(onClick = {
                                container.scope.launch { container.enqueue(ledgerId, Events.ENTRY_RESTORED, Events.id(entryId)) }
                            }, modifier = Modifier.testTag("restore_entry")) { Icon(Icons.Outlined.RestoreFromTrash, stringResource(R.string.restore)) }
                        } else {
                            IconButton(onClick = onEdit, modifier = Modifier.testTag("edit_entry")) { Icon(Icons.Outlined.Edit, stringResource(R.string.edit)) }
                            IconButton(onClick = { deleting = true }, modifier = Modifier.testTag("delete_entry")) {
                                Icon(Icons.Outlined.Delete, stringResource(R.string.delete))
                            }
                        }
                    }
                },
            )
        },
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize()) {
            error?.let { item { Notice(Icons.Outlined.CloudOff, it) } }
            if (state != null && entry != null) {
                item { Summary(state, entry) }
                entry.photo?.let { uuid ->
                    item { ReceiptPhoto(container, uuid, Modifier.fillMaxWidth().heightIn(max = 480.dp).padding(16.dp)) }
                }
                item { SectionTitle(stringResource(R.string.effects)) }
                items(entry.effects, key = { "e:" + it.member }) { e ->
                    ListItem(
                        headlineContent = { Text(state.memberName(e.member)) },
                        trailingContent = { Text(signedMoney(e.amount, state.currency), color = moneyColor(e.amount)) },
                    )
                }
            }
            val versions = history?.versions.orEmpty().sortedByDescending { it.version }
            if (versions.isNotEmpty()) item { SectionTitle(stringResource(R.string.history)) }
            items(versions, key = { "v:" + it.version }) { v -> VersionRow(state, v) }
        }
    }
    if (deleting) {
        ConfirmDialog(
            title = stringResource(R.string.delete_entry_title),
            text = stringResource(R.string.delete_entry_text),
            confirm = stringResource(R.string.delete),
            onDismiss = { deleting = false },
            onConfirm = {
                container.scope.launch { container.enqueue(ledgerId, Events.ENTRY_VOIDED, Events.id(entryId)) }
                onBack()
            },
        )
    }
}

@Composable
private fun Summary(state: LedgerState, e: EntryView) {
    Card(
        modifier = Modifier.fillMaxWidth().padding(16.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(stringResource(kindLabel(e.kind)), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            Text(Money.format(e.amount, e.currency), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold)
            if (e.currency != state.currency && e.converted != null) {
                Text(stringResource(R.string.converted, Money.format(e.converted, state.currency), e.rate.orEmpty()))
            }
            Text(formatDate(e.date))
            state.category(e.category)?.let { Text("${it.emoji} ${it.name}") }
            val resources = LocalResources.current
            Text(
                e.payers.joinToString(", ") {
                    resources.getString(R.string.payer_amount, state.memberName(it.member), Money.format(it.amount, e.currency))
                },
            )
            if (e.split.parts.isNotEmpty() && e.kind != "transfer" && e.kind != "payment") {
                Text(stringResource(R.string.split_between, e.split.parts.joinToString(", ") { state.memberName(it.member) }))
            }
            e.note?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            if (e.voided) Text(stringResource(R.string.entry_deleted), color = MaterialTheme.colorScheme.error)
            Row { Text(stringResource(R.string.created_by, e.createdBy.orEmpty(), formatDateTime(e.createdAt)), style = MaterialTheme.typography.bodySmall) }
        }
    }
}

@Composable
private fun VersionRow(state: LedgerState?, v: EntryView) {
    ListItem(
        headlineContent = { Text(stringResource(R.string.version_by, v.version, v.by.orEmpty())) },
        supportingContent = {
            Column {
                Text(formatDateTime(v.at))
                Text(
                    listOf(v.title, Money.format(v.amount, v.currency), formatDate(v.date))
                        .filter { it.isNotBlank() }.joinToString(" · "),
                )
                if (state != null) {
                    Text(v.payers.joinToString(", ") { state.memberName(it.member) } + " → " + v.split.parts.joinToString(", ") { state.memberName(it.member) })
                }
            }
        },
    )
}
