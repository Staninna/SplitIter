package nl.staninna.splititer.ui

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Session
import nl.staninna.splititer.domain.parseInvite
import nl.staninna.splititer.ui.admin.AdminGroupScreen
import nl.staninna.splititer.ui.admin.AdminScreen
import nl.staninna.splititer.ui.admin.AdminUserScreen
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.entry.EntryEditorScreen
import nl.staninna.splititer.ui.entry.EntryHistoryScreen
import nl.staninna.splititer.ui.home.HomeScreen
import nl.staninna.splititer.ui.ledger.LedgerScreen
import nl.staninna.splititer.ui.newledger.NewLedgerScreen
import nl.staninna.splititer.ui.profile.ProfileScreen
import nl.staninna.splititer.ui.welcome.TourScreen

/** What the entry editor opens with. */
enum class EditorMode { ENTRY, RULE }

/**
 * A ledger a notification opens: on its balances tab for paying back, and with the Not received
 * dialog of [notReceived], a repayment, when that was the button tapped.
 */
data class OpenLedger(val id: String, val balances: Boolean = false, val notReceived: String? = null) {
    fun route(): String = buildString {
        append("ledger/").append(id)
        if (balances) append("?tab=balances")
        if (notReceived != null) append(if (balances) "&" else "?").append("notreceived=").append(notReceived)
    }
}

@Composable
fun SplitIterNavHost(
    container: AppContainer,
    session: Session,
    openLedger: MutableStateFlow<OpenLedger?>,
    invite: String?,
    onInviteHandled: () -> Unit,
) {
    val nav = rememberNavController()
    val ledgerToOpen by openLedger.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    LaunchedEffect(ledgerToOpen) {
        val open = ledgerToOpen ?: return@LaunchedEffect
        openLedger.value = null
        nav.navigate(open.route()) { launchSingleTop = true }
    }

    // A pairing link opened on a phone that is already paired: switch only when asked to.
    if (invite != null) {
        val parsed = parseInvite(invite)
        AlertDialog(
            onDismissRequest = onInviteHandled,
            icon = { DialogIcon(Icons.Outlined.Link) },
            title = { Text(stringResource(R.string.repair_title)) },
            text = {
                Text(
                    if (parsed == null) stringResource(R.string.pair_invalid_link)
                    else stringResource(R.string.repair_text, session.name, parsed.baseUrl),
                )
            },
            confirmButton = {
                if (parsed != null) {
                    DialogConfirmButton(stringResource(R.string.repair_switch), onClick = { scope.launch { container.signOut(revoked = false) } })
                }
            },
            dismissButton = { DialogDismissButton(stringResource(R.string.repair_keep), onInviteHandled) },
        )
    }

    // Shared-axis motion on the theme's expressive springs: forward slides in from the right.
    val slide = MaterialTheme.motionScheme.defaultSpatialSpec<IntOffset>()
    val fade = MaterialTheme.motionScheme.defaultEffectsSpec<Float>()
    NavHost(
        nav,
        startDestination = "home",
        enterTransition = { slideInHorizontally(slide) { it / 4 } + fadeIn(fade) },
        exitTransition = { slideOutHorizontally(slide) { -it / 8 } + fadeOut(fade) },
        popEnterTransition = { slideInHorizontally(slide) { -it / 8 } + fadeIn(fade) },
        popExitTransition = { slideOutHorizontally(slide) { it / 4 } + fadeOut(fade) },
    ) {
        composable("home") {
            HomeScreen(
                container = container,
                session = session,
                onOpenLedger = { nav.navigate("ledger/$it") },
                onNewLedger = { nav.navigate("new") },
                onProfile = { nav.navigate("profile") },
                onAdmin = { nav.navigate("admin") },
            )
        }
        composable("new") {
            NewLedgerScreen(
                container = container,
                session = session,
                onBack = { nav.popBackStack() },
                onCreated = { id -> nav.navigate("ledger/$id") { popUpTo("home") } },
            )
        }
        composable(
            "ledger/{id}?tab={tab}&notreceived={notreceived}",
            arguments = listOf(
                navArgument("id") { type = NavType.StringType },
                navArgument("tab") { type = NavType.StringType; nullable = true },
                navArgument("notreceived") { type = NavType.StringType; nullable = true },
            ),
        ) { entry ->
            val id = entry.arguments?.getString("id").orEmpty()
            LedgerScreen(
                container = container,
                ledgerId = id,
                onBack = { nav.popBackStack() },
                onAddEntry = { kind -> nav.navigate("ledger/$id/edit?kind=$kind") },
                onEditEntry = { entryId -> nav.navigate("ledger/$id/edit?entry=$entryId") },
                onOpenEntry = { entryId -> nav.navigate("ledger/$id/entry/$entryId") },
                onNewRule = { nav.navigate("ledger/$id/edit?mode=${EditorMode.RULE.name}") },
                onEditRule = { ruleId -> nav.navigate("ledger/$id/edit?mode=${EditorMode.RULE.name}&rule=$ruleId") },
                initialTab = entry.arguments?.getString("tab"),
                notReceived = entry.arguments?.getString("notreceived"),
            )
        }
        composable(
            "ledger/{id}/edit?entry={entry}&rule={rule}&kind={kind}&mode={mode}",
            arguments = listOf(
                navArgument("id") { type = NavType.StringType },
                navArgument("entry") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("rule") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("kind") { type = NavType.StringType; defaultValue = "expense" },
                navArgument("mode") { type = NavType.StringType; defaultValue = EditorMode.ENTRY.name },
            ),
        ) { entry ->
            val args = entry.arguments
            EntryEditorScreen(
                container = container,
                ledgerId = args?.getString("id").orEmpty(),
                entryId = args?.getString("entry"),
                ruleId = args?.getString("rule"),
                initialKind = args?.getString("kind") ?: "expense",
                mode = EditorMode.valueOf(args?.getString("mode") ?: EditorMode.ENTRY.name),
                onDone = { nav.popBackStack() },
            )
        }
        composable(
            "ledger/{id}/entry/{entry}",
            arguments = listOf(navArgument("id") { type = NavType.StringType }, navArgument("entry") { type = NavType.StringType }),
        ) { entry ->
            val id = entry.arguments?.getString("id").orEmpty()
            val entryId = entry.arguments?.getString("entry").orEmpty()
            EntryHistoryScreen(
                container = container,
                ledgerId = id,
                entryId = entryId,
                onBack = { nav.popBackStack() },
                onEdit = { nav.navigate("ledger/$id/edit?entry=$entryId") },
            )
        }
        composable("profile") {
            ProfileScreen(container = container, session = session, onBack = { nav.popBackStack() }, onTour = { nav.navigate("tour") })
        }
        // The tour again, from the profile; it ends back there and changes nothing on the server.
        composable("tour") {
            TourScreen(onDone = { nav.popBackStack() })
        }
        composable("admin") {
            AdminScreen(
                container = container,
                onBack = { nav.popBackStack() },
                onOpenUser = { nav.navigate("admin/$it") },
                onOpenGroup = { nav.navigate("admin/group/$it") },
            )
        }
        composable("admin/group/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
            AdminGroupScreen(
                container = container,
                groupId = entry.arguments?.getString("id").orEmpty(),
                onBack = { nav.popBackStack() },
            )
        }
        composable("admin/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
            AdminUserScreen(
                container = container,
                userId = entry.arguments?.getString("id").orEmpty(),
                myId = session.userId,
                onBack = { nav.popBackStack() },
            )
        }
    }
}
