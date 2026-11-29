package nl.staninna.splititer.ui.ledger

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.PrimaryScrollableTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.HttpError
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.QueuedEvent
import nl.staninna.splititer.ui.components.ConfirmDialog
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.TextInputDialog
import nl.staninna.splititer.ui.components.userMessage
import java.io.File

/** What the tabs can do to the ledger. Every write goes into the queue. */
class LedgerActions(
    val container: AppContainer,
    val ledgerId: String,
    val onEditEntry: (String) -> Unit,
    val onOpenEntry: (String) -> Unit,
    val onNewRule: () -> Unit,
    val onEditRule: (String) -> Unit,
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
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val flow = remember(ledgerId) { container.ledger(ledgerId) }
    val state by flow.collectAsStateWithLifecycle(null)
    val queueFlow = remember(ledgerId) { container.queue.map { all -> all.filter { it.ledgerId == ledgerId } } }
    val queue by queueFlow.collectAsStateWithLifecycle(emptyList())
    var loaded by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var archiving by remember { mutableStateOf(false) }

    val actions = remember(ledgerId) {
        LedgerActions(container, ledgerId, onEditEntry, onOpenEntry, onNewRule, onEditRule) { msg ->
            scope.launch { snackbar.showSnackbar(msg) }
        }
    }

    fun refresh() {
        refreshing = true
        scope.launch {
            error = container.refreshLedger(ledgerId).exceptionOrNull()?.let {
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
    val readOnly = s?.archived == true
    // A newer state came in (the upload worker refreshed it): whatever failed before is stale.
    LaunchedEffect(s?.seq) { if (loaded) error = null }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(s?.name.orEmpty()) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) } },
                actions = {
                    if (s != null) {
                        IconButton(onClick = { menu = true }, modifier = Modifier.testTag("ledger_menu")) {
                            Icon(Icons.Outlined.MoreVert, stringResource(R.string.more))
                        }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            if (s.kind == "group" && !readOnly) {
                                DropdownMenuItem(text = { Text(stringResource(R.string.rename)) }, onClick = {
                                    menu = false
                                    renaming = true
                                })
                            }
                            DropdownMenuItem(
                                text = { Text(stringResource(if (readOnly) R.string.unarchive else R.string.archive)) },
                                onClick = {
                                    menu = false
                                    if (readOnly) actions.post(Events.LEDGER_UNARCHIVED, Events.empty()) else archiving = true
                                },
                            )
                            DropdownMenuItem(text = { Text(stringResource(R.string.export_csv)) }, onClick = {
                                menu = false
                                scope.launch { export(container, context, s, "csv")?.let { actions.showMessage(it) } }
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.export_json)) }, onClick = {
                                menu = false
                                scope.launch { export(container, context, s, "json")?.let { actions.showMessage(it) } }
                            })
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (s != null && !readOnly && LedgerTab.entries[tab] == LedgerTab.ENTRIES) {
                ExtendedFloatingActionButton(
                    onClick = { onAddEntry("expense") },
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
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    if (refreshing || !loaded) LoadingIndicator() else EmptyState(error ?: stringResource(R.string.ledger_missing))
                }
                return@Column
            }
            PrimaryScrollableTabRow(selectedTabIndex = tab, edgePadding = 8.dp) {
                LedgerTab.entries.forEachIndexed { i, t ->
                    Tab(
                        selected = tab == i,
                        onClick = { tab = i },
                        text = { Text(stringResource(t.label)) },
                        modifier = Modifier.testTag("tab_${t.name.lowercase()}"),
                    )
                }
            }
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxSize()) {
                    error?.let { Notice(Icons.Outlined.CloudOff, it) }
                    if (readOnly) Notice(Icons.Outlined.Inventory2, stringResource(R.string.archived_notice))
                    when (LedgerTab.entries[tab]) {
                        LedgerTab.ENTRIES -> EntriesTab(s, queue, actions, readOnly)
                        LedgerTab.BALANCES -> BalancesTab(s, actions, readOnly)
                        LedgerTab.STATS -> StatsTab(s, container)
                        LedgerTab.RECURRING -> RecurringTab(s, actions, readOnly)
                        LedgerTab.MEMBERS -> MembersTab(s, actions, readOnly)
                        LedgerTab.ACTIVITY -> ActivityTab(s)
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
    if (archiving) {
        ConfirmDialog(
            title = stringResource(R.string.archive_title),
            text = stringResource(R.string.archive_text),
            confirm = stringResource(R.string.archive),
            onDismiss = { archiving = false },
            onConfirm = { actions.post(Events.LEDGER_ARCHIVED, Events.empty()) },
        )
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
