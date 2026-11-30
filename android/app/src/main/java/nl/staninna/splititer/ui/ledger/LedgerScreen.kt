package nl.staninna.splititer.ui.ledger

import android.content.Context
import android.content.Intent
import android.icu.text.ListFormatter
import android.widget.Toast
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Category
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.DataObject
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material.icons.outlined.Unarchive
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MediumExtendedFloatingActionButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Category
import nl.staninna.splititer.data.DeleteRequest
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.QueuedEvent
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.CollapsingHeader
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.EmojiBadge
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.InfoHint
import nl.staninna.splititer.ui.components.LoadingState
import nl.staninna.splititer.ui.components.MenuAction
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.OverflowMenu
import nl.staninna.splititer.ui.components.RefreshBox
import nl.staninna.splititer.ui.components.Sheet
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.moneyTone
import nl.staninna.splititer.ui.components.rememberFabExpansion
import nl.staninna.splititer.ui.components.userMessage
import java.io.File
import java.util.UUID

/** What the tabs can do to the ledger. Every write goes into the queue. */
class LedgerActions(
    val container: AppContainer,
    val ledgerId: String,
    val onEditEntry: (String) -> Unit,
    val onOpenEntry: (String) -> Unit,
    val onNewRule: () -> Unit,
    val onEditRule: (String) -> Unit,
    /** The next step on an empty tab: a new expense. */
    val onAddExpense: () -> Unit,
    val showMessage: (String) -> Unit,
) {
    fun post(type: String, data: JsonObject) {
        container.scope.launch { container.enqueue(ledgerId, type, data) }
    }

    fun discard(event: QueuedEvent) {
        container.scope.launch { container.discard(event) }
    }
}

private enum class LedgerTab(val label: Int) {
    ENTRIES(R.string.tab_entries),
    BALANCES(R.string.tab_balances),
    STATS(R.string.tab_stats),
    RECURRING(R.string.tab_recurring),
    MEMBERS(R.string.tab_members),
    ACTIVITY(R.string.tab_activity),
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun LedgerScreen(
    container: AppContainer,
    ledgerId: String,
    onBack: () -> Unit,
    onAddEntry: (String) -> Unit,
    onEditEntry: (String) -> Unit,
    onOpenEntry: (String) -> Unit,
    onNewRule: () -> Unit,
    onEditRule: (String) -> Unit,
    /** "balances" opens that tab, as a notification about paying back does. */
    initialTab: String? = null,
    /** A repayment whose Not received dialog a notification asked for. */
    notReceived: String? = null,
) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val flow = remember(ledgerId) { container.ledger(ledgerId) }
    val state by flow.collectAsStateWithLifecycle(null)
    val queueFlow = remember(ledgerId) { container.queue.map { all -> all.filter { it.ledgerId == ledgerId } } }
    val queue by queueFlow.collectAsStateWithLifecycle(emptyList())
    var loaded by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var offline by remember { mutableStateOf(false) }
    var tab by rememberSaveable { mutableIntStateOf(if (initialTab == "balances") LedgerTab.BALANCES.ordinal else 0) }
    var renaming by rememberSaveable { mutableStateOf(false) }
    var archiving by rememberSaveable { mutableStateOf(false) }
    var categories by rememberSaveable { mutableStateOf(false) }
    var editingCategory by remember { mutableStateOf<Category?>(null) }
    var removingCategory by remember { mutableStateOf<Category?>(null) }
    var askingDelete by rememberSaveable { mutableStateOf(false) }
    var agreeingDelete by rememberSaveable { mutableStateOf(false) }
    // The last state this screen showed, to tell a ledger the server no longer has (deleted by
    // everyone, or left) from one still loading.
    val shown = remember { arrayOfNulls<LedgerState>(1) }

    val actions = remember(ledgerId) {
        LedgerActions(container, ledgerId, onEditEntry, onOpenEntry, onNewRule, onEditRule, onAddExpense = { onAddEntry("expense") }) { msg ->
            scope.launch { snackbar.showSnackbar(msg) }
        }
    }

    fun refresh() {
        refreshing = true
        scope.launch {
            val failure = container.refreshLedger(ledgerId).exceptionOrNull()
            offline = failure is java.io.IOException
            error = failure?.let {
                // A ledger made offline isn't on the server yet; that is not an error to show.
                if (it is HttpError && it.status == 404 && queue.any { q -> q.type == Events.LEDGER_CREATED }) null
                else it.userMessage(context)
            }
            refreshing = false
            loaded = true
        }
    }
    LaunchedEffect(ledgerId) { refresh() }
    // When the queue for this ledger empties, the server has everything: show its version.
    LaunchedEffect(queue.size) { if (loaded && queue.isEmpty()) refresh() }

    val s = state
    if (s != null) shown[0] = s
    LaunchedEffect(s == null, loaded) {
        val before = shown[0]
        if (s == null && loaded && before != null && before.seq > 0) {
            val text = if (before.deleteRequest != null) R.string.delete_done else R.string.ledger_gone
            Toast.makeText(context, resources.getString(text), Toast.LENGTH_LONG).show()
            onBack()
        }
    }
    val readOnly = s?.archived == true
    // A newer state came in (the upload worker refreshed it): whatever failed before is stale.
    LaunchedEffect(s?.seq) { if (loaded) error = null }

    val fab = rememberFabExpansion()
    val spentFlow = remember(ledgerId) { container.stats(ledgerId, "all") }
    val spent by spentFlow.collectAsStateWithLifecycle(null)
    // The total for the header; StatsTab shares the same cache. Offline it keeps the last one.
    LaunchedEffect(ledgerId, s?.seq) { if (s != null && s.seq > 0) container.refreshStats(ledgerId, "all", null, null) }

    Scaffold(
        modifier = Modifier.nestedScroll(fab.connection),
        topBar = {
            TopAppBar(
                title = { Text(s?.name.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
                actions = {
                    if (s != null) {
                        OverflowMenu(
                            buildList {
                                if (s.kind == "group" && !readOnly) add(MenuAction(stringResource(R.string.rename), Icons.Outlined.Edit, { renaming = true }))
                                add(MenuAction(stringResource(R.string.categories), Icons.Outlined.Category, { categories = true }, tag = "ledger_categories"))
                                add(
                                    MenuAction(
                                        stringResource(if (readOnly) R.string.unarchive else R.string.archive),
                                        if (readOnly) Icons.Outlined.Unarchive else Icons.Outlined.Inventory2,
                                        { if (readOnly) actions.post(Events.LEDGER_UNARCHIVED, Events.empty()) else archiving = true },
                                    ),
                                )
                                add(MenuAction(stringResource(R.string.export_csv), Icons.Outlined.TableChart, {
                                    scope.launch { export(container, context, s, "csv")?.let { actions.showMessage(it) } }
                                }))
                                add(MenuAction(stringResource(R.string.export_json), Icons.Outlined.DataObject, {
                                    scope.launch { export(container, context, s, "json")?.let { actions.showMessage(it) } }
                                }))
                                // While a request is open its card answers it.
                                if (s.deleteRequest == null) {
                                    add(MenuAction(stringResource(R.string.delete_ledger), Icons.Outlined.Delete, { askingDelete = true }, destructive = true, tag = "ledger_delete"))
                                }
                            },
                            modifier = Modifier.testTag("ledger_menu"),
                        )
                    }
                },
            )
        },
        floatingActionButton = {
            // With no expenses yet, the empty list's own button is the one way to add the first.
            if (s != null && !readOnly && LedgerTab.entries[tab] == LedgerTab.ENTRIES && (s.entries.isNotEmpty() || queue.isNotEmpty())) {
                MediumExtendedFloatingActionButton(
                    onClick = { onAddEntry("expense") },
                    expanded = fab.expanded,
                    icon = { Icon(Icons.Outlined.Add, null) },
                    text = { Text(stringResource(R.string.add_expense)) },
                    modifier = Modifier.testTag("add_entry"),
                )
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (s == null) {
                when {
                    refreshing || !loaded -> LoadingState()
                    // Nothing saved to show: "you see what was saved last" would not be true here.
                    error != null -> EmptyState(
                        if (offline) stringResource(R.string.ledger_offline) else error.orEmpty(),
                        icon = Icons.Outlined.CloudOff,
                        title = if (offline) stringResource(R.string.ledger_offline_title) else null,
                        action = stringResource(R.string.retry),
                        actionTag = "ledger_retry",
                        onAction = ::refresh,
                    )
                    else -> EmptyState(stringResource(R.string.ledger_missing), icon = Icons.Outlined.SearchOff)
                }
                return@Column
            }
            // The refresh goes around the header, not inside it: see RefreshBox.
            RefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.fillMaxSize()) {
                CollapsingHeader(
                    header = {
                        LedgerHero(
                            state = s,
                            archived = readOnly,
                            spent = spent?.takeIf { it.currency == s.currency }?.total,
                            onSettle = if (!readOnly && (s.settle.isNotEmpty() || payCards(s).isNotEmpty())) ({ tab = LedgerTab.BALANCES.ordinal }) else null,
                        )
                    },
                    pinned = { LedgerTabRow(tab, onSelect = { tab = it }) },
                ) {
                    Column(Modifier.fillMaxSize()) {
                        error?.let { Notice(Icons.Outlined.CloudOff, it) }
                        s.deleteRequest?.let { DeleteRequestCard(s, it, actions, onAgree = { agreeingDelete = true }) }
                        if (readOnly) {
                            Notice(
                                Icons.Outlined.Inventory2,
                                stringResource(R.string.archived_notice),
                                action = stringResource(R.string.unarchive),
                                onAction = { actions.post(Events.LEDGER_UNARCHIVED, Events.empty()) },
                            )
                        }
                        when (LedgerTab.entries[tab]) {
                            LedgerTab.ENTRIES -> EntriesTab(s, queue, actions, readOnly)
                            LedgerTab.BALANCES -> BalancesTab(s, actions, readOnly, notReceived)
                            LedgerTab.STATS -> StatsTab(s, container, onAddExpense = if (readOnly) null else actions.onAddExpense)
                            LedgerTab.RECURRING -> RecurringTab(s, actions, readOnly)
                            LedgerTab.MEMBERS -> MembersTab(s, actions, readOnly)
                            LedgerTab.ACTIVITY -> ActivityTab(s)
                        }
                    }
                }
            }
        }
    }

    if (renaming && s != null) {
        TextInputDialog(
            title = stringResource(R.string.rename_ledger),
            label = stringResource(R.string.ledger_name),
            initial = s.rawName.ifBlank { s.name },
            maxLength = 100,
            onDismiss = { renaming = false },
            onConfirm = {
                actions.post(Events.LEDGER_UPDATED, Events.ledgerUpdated(it))
                renaming = false
            },
        )
    }
    if (categories && s != null) {
        CategoriesSheet(
            state = s,
            readOnly = readOnly,
            onDismiss = { categories = false },
            onAdd = { name, emoji -> actions.post(Events.CATEGORY_ADDED, Events.categoryAdded(UUID.randomUUID().toString(), name, emoji)) },
            onEdit = { editingCategory = it },
        )
    }
    editingCategory?.let { c ->
        EditCategoryDialog(
            category = c,
            onDismiss = { editingCategory = null },
            onSave = { name, emoji ->
                actions.post(Events.CATEGORY_UPDATED, Events.categoryAdded(c.id, name, emoji))
                editingCategory = null
            },
            onRemove = {
                editingCategory = null
                removingCategory = c
            },
        )
    }
    removingCategory?.let { c ->
        ConfirmDialog(
            title = stringResource(R.string.category_remove_title, "${c.emoji} ${c.name}"),
            text = stringResource(R.string.category_remove_text),
            confirm = stringResource(R.string.category_remove_button),
            onDismiss = { removingCategory = null },
            onConfirm = { actions.post(Events.CATEGORY_REMOVED, Events.id(c.id)) },
            icon = Icons.Outlined.Delete,
            destructive = true,
        )
    }
    if (askingDelete && s != null) {
        ConfirmDialog(
            title = stringResource(R.string.delete_ask_title),
            text = stringResource(R.string.delete_ask_text),
            confirm = stringResource(R.string.delete_ask_button),
            onDismiss = { askingDelete = false },
            onConfirm = { actions.post(Events.LEDGER_DELETE_REQUESTED, Events.id(UUID.randomUUID().toString())) },
            icon = Icons.Outlined.Delete,
            destructive = true,
            extra = { OpenBalances(s) },
        )
    }
    val request = s?.deleteRequest
    if (agreeingDelete && s != null && request != null) {
        ConfirmDialog(
            title = stringResource(R.string.delete_agree_title),
            text = stringResource(R.string.delete_agree_text),
            confirm = stringResource(R.string.delete_agree),
            onDismiss = { agreeingDelete = false },
            onConfirm = { actions.post(Events.LEDGER_DELETE_CONFIRMED, Events.id(request.id)) },
            icon = Icons.Outlined.Delete,
            destructive = true,
            extra = { OpenBalances(s) },
        )
    }
    if (archiving) {
        ConfirmDialog(
            title = stringResource(R.string.archive_title),
            text = stringResource(R.string.archive_text),
            confirm = stringResource(R.string.archive),
            onDismiss = { archiving = false },
            onConfirm = { actions.post(Events.LEDGER_ARCHIVED, Events.empty()) },
            icon = Icons.Outlined.Inventory2,
        )
    }
}

/**
 * The tabs as a scrolling row of toggle buttons; the chosen one changes shape and colour. A tab
 * picked at the edge scrolls fully into view, with a bit of its neighbour, so the row shows there
 * is more.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun LedgerTabRow(selected: Int, onSelect: (Int) -> Unit) {
    val scroll = rememberScrollState()
    val placed = remember { mutableMapOf<Int, IntRange>() }
    val margin = with(LocalDensity.current) { 64.dp.roundToPx() }
    LaunchedEffect(selected) {
        val tab = placed[selected] ?: return@LaunchedEffect
        val view = scroll.viewportSize
        val target = when {
            tab.first - margin < scroll.value -> tab.first - margin
            tab.last + margin > scroll.value + view -> tab.last + margin - view
            else -> return@LaunchedEffect
        }
        scroll.animateScrollTo(target.coerceIn(0, scroll.maxValue))
    }
    Row(
        Modifier.fillMaxWidth().horizontalScroll(scroll).padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LedgerTab.entries.forEachIndexed { i, t ->
            ToggleButton(
                checked = selected == i,
                onCheckedChange = { onSelect(i) },
                modifier = Modifier
                    .onPlaced { val x = it.positionInParent().x.toInt(); placed[i] = x..(x + it.size.width) }
                    .semantics { role = Role.Tab }
                    .testTag("tab_${t.name.lowercase()}"),
            ) { Text(stringResource(t.label)) }
        }
    }
}

/** Your balance in this ledger as the big number, with members, spending and a way to settle. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
private fun LedgerHero(state: LedgerState, archived: Boolean, spent: Long?, onSettle: (() -> Unit)?) {
    val mine = state.members.firstOrNull { it.id == state.me }?.balance ?: 0L
    val c = MaterialTheme.colorScheme
    val tone = when {
        // Archived is read-only: the card goes quiet, whatever the balance.
        archived -> Tone(c.surfaceContainerHighest, c.onSurface)
        mine == 0L -> Tone(c.primaryContainer, c.onPrimaryContainer)
        else -> moneyTone(mine)
    }
    HeroCard(tone, Modifier.padding(top = 4.dp, bottom = 4.dp).testTag("ledger_hero")) {
        Text(
            stringResource(
                when {
                    mine > 0 -> R.string.hero_get_back
                    mine < 0 -> R.string.hero_owe
                    else -> R.string.hero_settled
                },
            ),
            style = if (mine == 0L) MaterialTheme.typography.headlineMediumEmphasized else MaterialTheme.typography.titleMedium,
        )
        if (mine != 0L) {
            Text(
                Money.format(kotlin.math.abs(mine), state.currency),
                style = MaterialTheme.typography.displayMediumEmphasized,
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 20.sp, maxFontSize = MaterialTheme.typography.displayMediumEmphasized.fontSize),
            )
        }
        FlowRow(
            Modifier.padding(top = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            val active = state.members.count { !it.left }
            if (state.kind == "group") HeroChip(active.toString(), icon = Icons.Outlined.Groups)
            if (spent != null && spent > 0) HeroChip(stringResource(R.string.ledger_spent, Money.format(spent, state.currency)), icon = Icons.AutoMirrored.Outlined.ReceiptLong)
            HeroChip(state.currency)
            if (archived) HeroChip(stringResource(R.string.archived), icon = Icons.Outlined.Inventory2)
        }
        if (onSettle != null) {
            Button(
                onClick = onSettle,
                shapes = ButtonDefaults.shapes(),
                colors = ButtonDefaults.buttonColors(containerColor = tone.content, contentColor = tone.container),
                modifier = Modifier.padding(top = 16.dp).testTag("hero_settle"),
            ) {
                Text(stringResource(R.string.settle_up))
                Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, Modifier.padding(start = 8.dp).size(18.dp))
            }
        }
    }
}

/**
 * The open request to delete the ledger, on every tab: who asked, how many agreed and who is still
 * to answer, and this person's answer. Agreeing asks first, with the open balances.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun DeleteRequestCard(state: LedgerState, request: DeleteRequest, actions: LedgerActions, onAgree: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val mine = request.by != null && request.by == state.me
    val agreed = state.me != null && state.me in request.agreed
    val total = request.agreed.size + request.waiting.size
    val waiting = remember(request.waiting, state.members, locale) {
        ListFormatter.getInstance(locale).format(request.waiting.map { state.memberName(it) })
    }
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).testTag("delete_card"),
        shape = MaterialTheme.shapes.large,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer, contentColor = MaterialTheme.colorScheme.onErrorContainer),
    ) {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Icon(Icons.Outlined.Delete, null)
                Column(Modifier.padding(start = 12.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        if (mine) stringResource(R.string.delete_banner_you) else stringResource(R.string.delete_banner_other, state.memberName(request.by)),
                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                    )
                    Text(stringResource(R.string.delete_banner_count, request.agreed.size, total, waiting), style = MaterialTheme.typography.bodyMedium)
                }
                InfoHint(
                    "delete",
                    stringResource(R.string.hint_delete_title),
                    stringResource(R.string.hint_delete),
                    Modifier.padding(start = 8.dp),
                    tint = MaterialTheme.colorScheme.onErrorContainer,
                    compact = true,
                )
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                val onCard = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onErrorContainer)
                when {
                    mine -> TextButton(
                        onClick = { actions.post(Events.LEDGER_DELETE_CANCELLED, Events.id(request.id)) },
                        shapes = ButtonDefaults.shapes(),
                        colors = onCard,
                        modifier = Modifier.testTag("delete_cancel"),
                    ) { Text(stringResource(R.string.delete_cancel)) }
                    else -> {
                        TextButton(
                            onClick = { actions.post(Events.LEDGER_DELETE_DECLINED, Events.id(request.id)) },
                            shapes = ButtonDefaults.shapes(),
                            colors = onCard,
                            modifier = Modifier.testTag("delete_keep"),
                        ) { Text(stringResource(R.string.delete_keep)) }
                        if (!agreed) {
                            Button(
                                onClick = onAgree,
                                shapes = ButtonDefaults.shapes(),
                                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
                                modifier = Modifier.testTag("delete_agree"),
                            ) { Text(stringResource(R.string.delete_agree)) }
                        }
                    }
                }
            }
        }
    }
}

/** The balances still open, as a warning in the dialogs that ask or agree to delete; nothing when everyone is settled. */
@Composable
private fun OpenBalances(state: LedgerState) {
    val open = state.members.filter { it.balance != 0L }
    if (open.isEmpty()) return
    Column(Modifier.padding(top = 16.dp).testTag("delete_open")) {
        Text(
            stringResource(R.string.delete_open),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(bottom = 4.dp),
        )
        open.forEach { m ->
            val amount = Money.format(kotlin.math.abs(m.balance), state.currency)
            Text(
                stringResource(if (m.balance > 0) R.string.delete_gets_back else R.string.delete_owes, m.name, amount),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** A category of the ledger's own: a new emoji and name, or remove it. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun EditCategoryDialog(category: Category, onDismiss: () -> Unit, onSave: (String, String) -> Unit, onRemove: () -> Unit) {
    var name by remember(category.id) { mutableStateOf(category.name) }
    var emoji by remember(category.id) { mutableStateOf(category.emoji) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { DialogIcon(Icons.Outlined.Category) },
        title = { Text(stringResource(R.string.category_edit), textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = emoji,
                        onValueChange = { emoji = it.take(16) },
                        label = { Text(stringResource(R.string.category_emoji)) },
                        placeholder = { Text("🏷️") },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        modifier = Modifier.width(96.dp).testTag("category_edit_emoji"),
                    )
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(40) },
                        label = { Text(stringResource(R.string.category_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.weight(1f).testTag("category_edit_name"),
                    )
                }
                TextButton(
                    onClick = onRemove,
                    shapes = ButtonDefaults.shapes(),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    modifier = Modifier.testTag("category_remove"),
                ) {
                    Icon(Icons.Outlined.Delete, null, Modifier.size(18.dp))
                    Text(stringResource(R.string.category_remove), Modifier.padding(start = 8.dp))
                }
            }
        },
        confirmButton = {
            DialogConfirmButton(
                stringResource(R.string.save),
                onClick = { onSave(name.trim(), emoji.trim().ifBlank { "🏷️" }) },
                enabled = name.isNotBlank(),
                modifier = Modifier.testTag("category_edit_save"),
            )
        },
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

/** The ledger's categories, built in and its own, and a way to add one. Its own open to change or remove. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CategoriesSheet(state: LedgerState, readOnly: Boolean, onDismiss: () -> Unit, onAdd: (String, String) -> Unit, onEdit: (Category) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var emoji by rememberSaveable { mutableStateOf("") }
    Sheet(stringResource(R.string.categories), onDismiss) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                state.categories.filter { !it.removed }.forEach { c ->
                    val editable = !c.builtin && !readOnly
                    Surface(
                        onClick = { onEdit(c) },
                        enabled = editable,
                        shape = MaterialTheme.shapes.large,
                        color = MaterialTheme.colorScheme.surfaceContainerHighest,
                        modifier = Modifier.testTag("category_chip_${c.id}"),
                    ) {
                        Row(Modifier.padding(start = 6.dp, end = 14.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            EmojiBadge(c.emoji, size = 32.dp, color = MaterialTheme.colorScheme.secondaryContainer)
                            Text(c.name, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                }
            }
            if (!readOnly) {
                Text(
                    stringResource(R.string.new_category),
                    style = MaterialTheme.typography.titleSmallEmphasized,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(top = 8.dp),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = emoji,
                        onValueChange = { emoji = it.take(16) },
                        label = { Text(stringResource(R.string.category_emoji)) },
                        placeholder = { Text("🏷️") },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        modifier = Modifier.width(96.dp).testTag("category_new_emoji"),
                    )
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(40) },
                        label = { Text(stringResource(R.string.category_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.weight(1f).testTag("category_new_name"),
                    )
                }
                Button(
                    onClick = {
                        onAdd(name.trim(), emoji.trim().ifBlank { "🏷️" })
                        name = ""
                        emoji = ""
                    },
                    enabled = name.isNotBlank(),
                    shapes = ButtonDefaults.shapes(),
                    modifier = Modifier.fillMaxWidth().testTag("category_new_add"),
                ) {
                    Icon(Icons.Outlined.Add, null, Modifier.padding(end = 8.dp))
                    Text(stringResource(R.string.add))
                }
            }
        }
    }
}

/** Downloads the export and hands it to the share sheet. Returns an error to show, or null. */
private suspend fun export(container: AppContainer, context: Context, state: LedgerState, type: String): String? {
    val result = container.online { it.export(state.id, "export.$type") }
    val bytes = result.getOrElse { return it.userMessage(context) }
    val safeName = state.name.replace(Regex("[^\\p{L}\\p{N} _-]+"), "").trim().ifBlank { "ledger" }
    val file = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "export").apply { mkdirs() }
        File(dir, "$safeName.$type").apply { writeBytes(bytes) }
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType(if (type == "csv") "text/csv" else "application/json")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .putExtra(Intent.EXTRA_SUBJECT, state.name)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, null))
    return null
}
