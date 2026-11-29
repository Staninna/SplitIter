package nl.staninna.splititer.ui.home

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.ApiJson
import nl.staninna.splititer.data.AppLocale
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.LedgerSummary
import nl.staninna.splititer.data.Person
import nl.staninna.splititer.data.QueuedEvent
import nl.staninna.splititer.data.Session
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.balancePhrase
import nl.staninna.splititer.ui.components.moneyColor
import nl.staninna.splititer.ui.components.userMessage

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun HomeScreen(
    container: AppContainer,
    session: Session,
    onOpenLedger: (String) -> Unit,
    onNewLedger: () -> Unit,
    onProfile: () -> Unit,
    onAdmin: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ledgers by container.ledgers.collectAsStateWithLifecycle(null)
    val people by container.people.collectAsStateWithLifecycle(null)
    val queue by container.queue.collectAsStateWithLifecycle(emptyList())
    val me by container.me.collectAsStateWithLifecycle(null)
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var showArchived by rememberSaveable { mutableStateOf(false) }

    fun refresh() {
        refreshing = true
        scope.launch {
            error = container.refreshHome().exceptionOrNull()?.userMessage(context)
            refreshing = false
        }
    }
    LaunchedEffect(Unit) { refresh() }

    // The language picked in the profile, on any device, wins over the phone's.
    LaunchedEffect(me?.locale) {
        val locale = me?.locale ?: return@LaunchedEffect
        AppLocale.set(context as? android.app.Activity, context, locale)
    }

    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        topBar = {
            LargeFlexibleTopAppBar(
                title = { Text(stringResource(R.string.app_name)) },
                subtitle = { Text(session.name) },
                actions = {
                    // Only admins see the way to the accounts; the server refuses everyone else anyway.
                    if (me?.admin == true) {
                        IconButton(onClick = onAdmin, modifier = Modifier.testTag("admin")) {
                            Icon(Icons.Outlined.AdminPanelSettings, stringResource(R.string.admin_title))
                        }
                    }
                    IconButton(onClick = onProfile, modifier = Modifier.testTag("profile")) {
                        Icon(Icons.Outlined.AccountCircle, stringResource(R.string.profile))
                    }
                },
                scrollBehavior = scroll,
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onNewLedger,
                icon = { Icon(Icons.Outlined.Add, null) },
                text = { Text(stringResource(R.string.new_ledger)) },
                modifier = Modifier.testTag("new_ledger"),
            )
        },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            val all = ledgers.orEmpty()
            val active = all.filter { !it.archived }
            val archived = all.filter { it.archived }
            val known = all.map { it.id }.toSet()
            val pendingLedgers = queue.filter { it.type == Events.LEDGER_CREATED && it.ledgerId !in known }
            LazyColumn(Modifier.fillMaxSize()) {
                item { SyncNotice(queue) }
                error?.let { item { Notice(Icons.Outlined.CloudOff, it, action = stringResource(R.string.retry), onAction = ::refresh) } }
                val owing = people.orEmpty()
                if (owing.isNotEmpty()) {
                    item { SectionTitle(stringResource(R.string.people)) }
                    items(owing, key = { "p:" + it.key }) { PersonRow(it) }
                }
                item { SectionTitle(stringResource(R.string.ledgers)) }
                if (active.isEmpty() && pendingLedgers.isEmpty() && ledgers != null) {
                    item { EmptyState(stringResource(R.string.no_ledgers)) }
                }
                items(pendingLedgers, key = { "q:" + it.seq }) { PendingLedgerRow(it, onOpen = { onOpenLedger(it.ledgerId) }) }
                items(active, key = { it.id }) { LedgerRow(it, onClick = { onOpenLedger(it.id) }) }
                if (archived.isNotEmpty()) {
                    item {
                        ListItem(
                            headlineContent = { Text(stringResource(R.string.archived_count, archived.size)) },
                            trailingContent = { Icon(if (showArchived) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null) },
                            modifier = Modifier.clickable { showArchived = !showArchived }.testTag("archived_toggle"),
                        )
                    }
                    if (showArchived) items(archived, key = { it.id }) { LedgerRow(it, onClick = { onOpenLedger(it.id) }) }
                }
                item { Column(Modifier.padding(bottom = 96.dp)) {} }
            }
        }
    }
}

@Composable
private fun SyncNotice(queue: List<QueuedEvent>) {
    val failed = queue.count { it.failed }
    val waiting = queue.size - failed
    if (failed > 0) {
        Notice(Icons.Outlined.ErrorOutline, pluralStringResource(R.plurals.queue_failed, failed, failed), error = true)
    }
    if (waiting > 0) {
        Notice(Icons.Outlined.CloudUpload, pluralStringResource(R.plurals.queue_waiting, waiting, waiting))
    }
}

@Composable
private fun PersonRow(person: Person) {
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
        person.totals.forEach { total ->
            val amount = Money.format(kotlin.math.abs(total.amount), total.currency)
            Text(
                if (total.amount > 0) stringResource(R.string.person_owes_you, person.name, amount)
                else stringResource(R.string.you_owe_person, person.name, amount),
                style = MaterialTheme.typography.bodyLarge,
                color = moneyColor(total.amount),
            )
        }
    }
}

@Composable
private fun LedgerRow(ledger: LedgerSummary, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(ledger.name, fontWeight = FontWeight.Medium) },
        supportingContent = {
            Text(
                if (ledger.kind == "direct") stringResource(R.string.direct_ledger)
                else pluralStringResource(R.plurals.members_count, ledger.members, ledger.members),
            )
        },
        leadingContent = { Icon(if (ledger.kind == "direct") Icons.Outlined.Person else Icons.Outlined.Groups, null) },
        trailingContent = {
            Text(balancePhrase(ledger.balance, ledger.currency), color = moneyColor(ledger.balance), style = MaterialTheme.typography.labelLarge)
        },
        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.clickable(onClick = onClick).testTag("ledger_${ledger.id}"),
    )
}

@Composable
private fun PendingLedgerRow(event: QueuedEvent, onOpen: () -> Unit) {
    val data = remember(event.data) { runCatching { ApiJson.parseToJsonElement(event.data).jsonObject }.getOrNull() }
    val direct = data?.get("kind")?.jsonPrimitive?.contentOrNull == "direct"
    val name = data?.get("name")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: stringResource(R.string.direct_ledger)
    ListItem(
        headlineContent = { Text(name, fontWeight = FontWeight.Medium) },
        supportingContent = {
            Text(
                if (event.failed) event.error ?: stringResource(R.string.sync_failed) else stringResource(R.string.not_synced),
                color = if (event.failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        },
        leadingContent = { Icon(if (direct) Icons.Outlined.Person else Icons.Outlined.Groups, null) },
        trailingContent = { Icon(Icons.Outlined.CloudUpload, stringResource(R.string.not_synced)) },
        modifier = Modifier.clickable(onClick = onOpen),
    )
}
