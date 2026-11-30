package nl.staninna.splititer.ui.entry

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.RestoreFromTrash
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MediumFlexibleTopAppBar
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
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
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.LoadingState
import nl.staninna.splititer.ui.components.MoneyPill
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.PhotoViewer
import nl.staninna.splititer.ui.components.ReceiptPhoto
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.ShapedBadge
import nl.staninna.splititer.ui.components.TagPill
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.formatDateTime
import nl.staninna.splititer.ui.components.userMessage
import nl.staninna.splititer.ui.kindLabel
import nl.staninna.splititer.ui.ledger.EntryBadge
import nl.staninna.splititer.ui.ledger.signedMoney

/** One entry: what it is now, what it did to each balance, and every version with its author. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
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

    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            MediumFlexibleTopAppBar(
                title = { Text(entry?.title.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
                actions = {
                    // A repayment its receiver didn't get stays deleted; it is paid again instead.
                    if (entry != null && !readOnly && entry.notReceived == null) {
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
                colors = TopAppBarDefaults.topAppBarColors(scrolledContainerColor = MaterialTheme.colorScheme.surfaceContainer),
                scrollBehavior = scroll,
            )
        },
    ) { padding ->
        if (state == null) {
            LoadingState(Modifier.padding(padding))
            return@Scaffold
        }
        LazyColumn(Modifier.padding(padding).fillMaxSize()) {
            error?.let { item { Notice(Icons.Outlined.CloudOff, it) } }
            if (entry != null) {
                item { Summary(state, entry) }
                entry.note?.takeIf { it.isNotBlank() }?.let { note ->
                    item {
                        FormCard(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), title = stringResource(R.string.note)) {
                            Text(note, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 4.dp))
                        }
                    }
                }
                entry.photo?.let { uuid ->
                    item {
                        // A tap shows it large, as the website opens it in full.
                        var large by rememberSaveable { mutableStateOf(false) }
                        ReceiptPhoto(
                            container,
                            uuid,
                            Modifier
                                .fillMaxWidth()
                                .heightIn(max = 480.dp)
                                .padding(horizontal = 16.dp, vertical = 8.dp)
                                .clip(MaterialTheme.shapes.extraLarge)
                                .clickable(onClickLabel = stringResource(R.string.photo_open)) { large = true }
                                .testTag("entry_photo"),
                        )
                        if (large) PhotoViewer(container, uuid, onDismiss = { large = false })
                    }
                }
                item { SectionHeader(stringResource(R.string.effects)) }
                itemsIndexed(entry.effects, key = { _, it -> "e:" + it.member }) { i, e ->
                    val name = state.memberName(e.member)
                    SegmentedRow(
                        index = i,
                        count = entry.effects.size,
                        leading = { ShapedAvatar(name, size = 40.dp) },
                        trailing = { MoneyPill(signedMoney(e.amount, state.currency), e.amount) },
                    ) {
                        // A pill that does not fit next to the name goes under it.
                        FlowRow(itemVerticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (e.member == state.me) TagPill(stringResource(R.string.you))
                        }
                    }
                }
            }
            val versions = history?.versions.orEmpty().sortedByDescending { it.version }
            if (versions.isNotEmpty()) item { SectionHeader(stringResource(R.string.history)) }
            itemsIndexed(versions, key = { _, it -> "v:" + it.version }) { i, v -> VersionRow(state, v, i, versions.size) }
            entry?.let { e ->
                item {
                    Text(
                        stringResource(R.string.created_by, e.createdBy.orEmpty(), formatDateTime(e.createdAt)),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 28.dp, end = 24.dp, top = 16.dp, bottom = 32.dp),
                    )
                }
            }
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
            icon = Icons.Outlined.Delete,
            destructive = true,
        )
    }
}

/** The entry as a hero: its emoji on a shape, the amount big, and what it did to your balance. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
private fun Summary(state: LedgerState, e: EntryView) {
    val c = MaterialTheme.colorScheme
    val resources = LocalResources.current
    val mine = e.effects.firstOrNull { it.member == state.me }?.amount ?: 0L
    val tone = if (e.voided) Tone(c.surfaceContainerHighest, c.onSurfaceVariant) else Tone(c.tertiaryContainer, c.onTertiaryContainer)
    HeroCard(tone, Modifier.padding(top = 4.dp, bottom = 8.dp).testTag("entry_hero"), decoration = MaterialShapes.Cookie9Sided) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            EntryBadge(state, e.kind, e.category, size = 56.dp, voided = e.voided)
            Column(Modifier.padding(start = 14.dp)) {
                Text(stringResource(kindLabel(e.kind)), style = MaterialTheme.typography.labelLargeEmphasized)
                Text(formatDate(e.date), style = MaterialTheme.typography.bodyMedium)
            }
        }
        Text(
            Money.format(e.amount, e.currency),
            style = MaterialTheme.typography.displayMediumEmphasized,
            textDecoration = if (e.voided) TextDecoration.LineThrough else null,
            modifier = Modifier.padding(top = 16.dp),
        )
        if (e.currency != state.currency && e.converted != null) {
            Text(stringResource(R.string.converted, Money.format(e.converted, state.currency), e.rate.orEmpty()), style = MaterialTheme.typography.bodyMedium)
        }
        Text(
            e.payers.joinToString(", ") {
                resources.getString(R.string.payer_amount, state.memberName(it.member), Money.format(it.amount, e.currency))
            },
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier.padding(top = 4.dp),
        )
        if (e.split.parts.isNotEmpty() && e.kind != "transfer" && e.kind != "payment") {
            Text(
                stringResource(
                    R.string.split_between,
                    // Shares and exact amounts say what each person carries, as entered.
                    e.split.parts.joinToString(", ") {
                        val name = state.memberName(it.member)
                        when (e.split.mode) {
                            "shares" -> if (it.value == 1L) name else "$name ×${it.value}"
                            "exact" -> "$name ${Money.format(it.value, e.currency)}"
                            else -> name
                        }
                    },
                ),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        FlowRow(
            Modifier.padding(top = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            state.category(e.category)?.let { HeroChip("${it.emoji} ${it.name}") }
            if (e.notReceived != null) {
                HeroChip(stringResource(R.string.pay_notreceived))
            } else if (e.voided) {
                HeroChip(stringResource(R.string.entry_deleted))
            } else if (e.waiting) {
                // It counts in no balance until the receiver confirms.
                HeroChip(stringResource(R.string.pay_waiting, state.memberName(e.split.parts.firstOrNull()?.member)))
            } else if (mine != 0L) {
                MoneyPill(stringResource(R.string.effect_you, signedMoney(mine, state.currency)), mine)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun VersionRow(state: LedgerState?, v: EntryView, index: Int, count: Int) {
    SegmentedRow(
        index = index,
        count = count,
        leading = {
            ShapedBadge(MaterialShapes.Pill.toShape(), MaterialTheme.colorScheme.secondaryContainer, size = 40.dp) {
                Text("v${v.version}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSecondaryContainer)
            }
        },
        supporting = {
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
    ) { Text(stringResource(R.string.version_by, v.version, v.by.orEmpty()), style = MaterialTheme.typography.titleSmall) }
}
