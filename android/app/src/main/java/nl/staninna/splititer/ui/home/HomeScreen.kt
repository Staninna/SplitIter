package nl.staninna.splititer.ui.home

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.SouthWest
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MediumExtendedFloatingActionButton
import androidx.compose.material3.MediumFlexibleTopAppBar
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import nl.staninna.splititer.data.Total
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.BalanceBadge
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.RefreshBox
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.moneyColor
import nl.staninna.splititer.ui.components.rememberFabExpansion
import nl.staninna.splititer.ui.components.userMessage
import kotlin.math.abs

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
    val totals by container.totals.collectAsStateWithLifecycle(null)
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

    // A new account has nothing to add up yet: the empty state says what a group is for, with the
    // one button to start one in the middle, in place of the floating button and a hero of zeros.
    val nothing = ledgers?.isEmpty() == true && queue.none { it.type == Events.LEDGER_CREATED }
    val scroll = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val fab = rememberFabExpansion()
    Scaffold(
        modifier = Modifier.nestedScroll(fab.connection),
        topBar = {
            MediumFlexibleTopAppBar(
                title = { Text(stringResource(R.string.app_name)) },
                subtitle = { Text(session.name) },
                actions = {
                    // Only admins see the way to the accounts; the server refuses everyone else anyway.
                    if (me?.admin == true) {
                        IconButton(onClick = onAdmin, modifier = Modifier.testTag("admin")) {
                            Icon(Icons.Outlined.AdminPanelSettings, stringResource(R.string.admin_title))
                        }
                    }
                    val profile = stringResource(R.string.profile)
                    IconButton(
                        onClick = onProfile,
                        modifier = Modifier.padding(end = 4.dp).semantics { contentDescription = profile }.testTag("profile"),
                    ) {
                        ShapedAvatar(session.name, size = 36.dp)
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(scrolledContainerColor = MaterialTheme.colorScheme.surfaceContainer),
                scrollBehavior = scroll,
                modifier = Modifier.testTag("home_bar"),
            )
        },
        floatingActionButton = {
            if (!nothing) {
                MediumExtendedFloatingActionButton(
                    onClick = onNewLedger,
                    expanded = fab.expanded,
                    icon = { Icon(Icons.Outlined.Add, null) },
                    text = { Text(stringResource(R.string.new_ledger)) },
                    modifier = Modifier.testTag("new_ledger"),
                )
            }
        },
    ) { padding ->
        RefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            val all = ledgers.orEmpty()
            val active = all.filter { !it.archived }
            val archived = all.filter { it.archived }
            val known = all.map { it.id }.toSet()
            val pendingLedgers = queue.filter { it.type == Events.LEDGER_CREATED && it.ledgerId !in known }
            val owing = people.orEmpty()
            // The app bar listens inside the refresh, not around it: see RefreshBox.
            LazyColumn(Modifier.fillMaxSize().nestedScroll(scroll.nestedScrollConnection).testTag("home_list")) {
                item { SyncNotice(queue) }
                error?.let { item { Notice(Icons.Outlined.CloudOff, it, action = stringResource(R.string.retry), onAction = ::refresh) } }
                if (nothing) {
                    item(key = "empty") {
                        EmptyState(
                            stringResource(R.string.no_ledgers),
                            Modifier.padding(top = 32.dp),
                            icon = Icons.Outlined.Groups,
                            title = stringResource(R.string.no_ledgers_title),
                            action = stringResource(R.string.no_ledgers_button),
                            actionTag = "new_ledger",
                            onAction = onNewLedger,
                        )
                    }
                    return@LazyColumn
                }
                item(key = "hero") { HomeHero(totals, people, Modifier.padding(top = 4.dp, bottom = 8.dp)) }
                if (owing.isNotEmpty()) {
                    item(key = "people_title") { SectionHeader(stringResource(R.string.people)) }
                    item(key = "people") {
                        LazyRow(
                            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            items(owing, key = { "p:" + it.key }) { PersonCard(it) }
                        }
                    }
                }
                item(key = "ledgers_title") { SectionHeader(stringResource(R.string.ledgers)) }
                val count = pendingLedgers.size + active.size
                if (ledgers == null && refreshing) {
                    item { Row(Modifier.fillMaxWidth().padding(32.dp), horizontalArrangement = Arrangement.Center) { LoadingIndicator() } }
                } else if (count == 0) {
                    // Only archived groups: the floating button starts a new one.
                    item { EmptyState(stringResource(R.string.no_ledgers), icon = Icons.Outlined.Groups, title = stringResource(R.string.no_ledgers_title)) }
                }
                itemsIndexed(pendingLedgers, key = { _, it -> "q:" + it.seq }) { i, it ->
                    PendingLedgerRow(it, i, count, onOpen = { onOpenLedger(it.ledgerId) })
                }
                itemsIndexed(active, key = { _, it -> it.id }) { i, it ->
                    LedgerRow(it, pendingLedgers.size + i, count, onClick = { onOpenLedger(it.id) })
                }
                if (archived.isNotEmpty()) {
                    val shown = if (showArchived) archived.size else 0
                    item(key = "archived_toggle") {
                        val turn by animateFloatAsState(if (showArchived) 180f else 0f, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "chevron")
                        SegmentedRow(
                            index = 0,
                            count = 1 + shown,
                            onClick = { showArchived = !showArchived },
                            leading = {
                                IconBadge(
                                    Icons.Outlined.Inventory2,
                                    tone = Tone(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.colorScheme.onSurfaceVariant),
                                )
                            },
                            trailing = { Icon(Icons.Outlined.ExpandMore, null, Modifier.rotate(turn)) },
                            modifier = Modifier.padding(top = 16.dp).testTag("archived_toggle"),
                        ) { Text(stringResource(R.string.archived_count, archived.size), style = MaterialTheme.typography.titleMedium) }
                    }
                    if (showArchived) {
                        itemsIndexed(archived, key = { _, it -> it.id }) { i, it -> LedgerRow(it, 1 + i, 1 + shown, onClick = { onOpenLedger(it.id) }) }
                    }
                }
                item { Spacer(Modifier.height(136.dp)) }
            }
        }
    }
}

/** Your net balance over everyone, per currency, in display type, as the server added it up. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class, ExperimentalLayoutApi::class)
@Composable
private fun HomeHero(totals: List<Total>?, people: List<Person>?, modifier: Modifier = Modifier) {
    val c = MaterialTheme.colorScheme
    val owedBy = people.orEmpty().count { p -> p.totals.any { it.amount > 0 } }
    val owedTo = people.orEmpty().count { p -> p.totals.any { it.amount < 0 } }
    HeroCard(Tone(c.primaryContainer, c.onPrimaryContainer), modifier.testTag("home_hero")) {
        if (totals == null) {
            LoadingIndicator(Modifier.padding(vertical = 24.dp))
            return@HeroCard
        }
        val main = totals.firstOrNull()
        Text(
            stringResource(
                when {
                    main == null -> R.string.hero_all_settled
                    main.amount > 0 -> R.string.hero_get_back
                    else -> R.string.hero_owe
                },
            ),
            style = if (main == null) MaterialTheme.typography.headlineLargeEmphasized else MaterialTheme.typography.titleMedium,
        )
        if (main != null) {
            Text(
                Money.format(abs(main.amount), main.currency),
                style = MaterialTheme.typography.displayMediumEmphasized,
                maxLines = 1,
                autoSize = TextAutoSize.StepBased(minFontSize = 20.sp, maxFontSize = MaterialTheme.typography.displayMediumEmphasized.fontSize),
            )
            totals.drop(1).forEach { other ->
                Text(
                    (if (other.amount > 0) "+" else "-") + Money.format(abs(other.amount), other.currency),
                    style = MaterialTheme.typography.titleLarge,
                )
            }
        }
        if (owedBy + owedTo > 0) {
            FlowRow(
                Modifier.padding(top = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (owedBy > 0) HeroChip(pluralStringResource(R.plurals.hero_owe_you, owedBy, owedBy), icon = Icons.Outlined.SouthWest)
                if (owedTo > 0) HeroChip(pluralStringResource(R.plurals.hero_you_owe, owedTo, owedTo), icon = Icons.Outlined.NorthEast)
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

/** One person you settle with: their avatar, name and what is open between you, per currency. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun PersonCard(person: Person) {
    val first = person.totals.firstOrNull()?.amount ?: 0L
    val oneSign = person.totals.all { (it.amount > 0) == (first > 0) }
    // Read out as sentences ("Bea owes you €12.00"), not as the card's separate pieces.
    val spoken = person.totals.map { total ->
        val amount = Money.format(abs(total.amount), total.currency)
        if (total.amount > 0) stringResource(R.string.person_owes_you, person.name, amount)
        else stringResource(R.string.you_owe_person, person.name, amount)
    }.joinToString(". ")
    Surface(
        shape = MaterialTheme.shapes.extraLarge,
        color = MaterialTheme.colorScheme.surfaceContainer,
        modifier = Modifier.width(148.dp).clearAndSetSemantics { contentDescription = spoken }.testTag("person_${person.key}"),
    ) {
        Column(Modifier.padding(16.dp)) {
            ShapedAvatar(person.name, size = 56.dp)
            Text(
                person.name,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 12.dp),
            )
            person.totals.forEach { total ->
                Text(
                    Money.format(abs(total.amount), total.currency),
                    style = MaterialTheme.typography.titleLargeEmphasized,
                    color = moneyColor(total.amount),
                    maxLines = 1,
                    // Smaller with a large font, instead of losing the last digits at the card's edge.
                    autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = MaterialTheme.typography.titleLargeEmphasized.fontSize),
                )
            }
            if (oneSign && first != 0L) {
                Text(
                    stringResource(if (first > 0) R.string.person_caption_owes_you else R.string.person_caption_you_owe),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun LedgerRow(ledger: LedgerSummary, index: Int, count: Int, onClick: () -> Unit) {
    val direct = ledger.kind == "direct"
    val c = MaterialTheme.colorScheme
    SegmentedRow(
        index = index,
        count = count,
        onClick = onClick,
        leading = {
            val key = if (direct) ledger.name else ledger.id
            // Archived ledgers keep their shape but lose their colour.
            if (ledger.archived) ShapedAvatar(ledger.name, key = key, letters = if (direct) 1 else 2, tone = Tone(c.surfaceContainerHighest, c.onSurfaceVariant))
            else ShapedAvatar(ledger.name, key = key, letters = if (direct) 1 else 2)
        },
        supporting = {
            Text(
                if (direct) stringResource(R.string.direct_ledger)
                else pluralStringResource(R.plurals.members_count, ledger.members, ledger.members),
                // Next to a wide balance with a large font: a phrase may wrap, a count is cut short.
                maxLines = if (direct) 2 else 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        trailing = { BalanceBadge(ledger.balance, ledger.currency) },
        modifier = Modifier.testTag("ledger_${ledger.id}"),
    ) {
        Text(
            ledger.name,
            style = MaterialTheme.typography.titleMedium,
            color = if (ledger.archived) c.onSurfaceVariant else c.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun PendingLedgerRow(event: QueuedEvent, index: Int, count: Int, onOpen: () -> Unit) {
    val data = remember(event.data) { runCatching { ApiJson.parseToJsonElement(event.data).jsonObject }.getOrNull() }
    val direct = data?.get("kind")?.jsonPrimitive?.contentOrNull == "direct"
    val name = data?.get("name")?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: stringResource(R.string.direct_ledger)
    SegmentedRow(
        index = index,
        count = count,
        onClick = onOpen,
        leading = { ShapedAvatar(name, key = event.ledgerId, letters = if (direct) 1 else 2) },
        supporting = {
            Text(
                if (event.failed) event.error ?: stringResource(R.string.sync_failed) else stringResource(R.string.not_synced),
                color = if (event.failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        },
        trailing = { Icon(Icons.Outlined.CloudUpload, stringResource(R.string.not_synced)) },
    ) {
        Text(name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
