package nl.staninna.splititer.ui.newledger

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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Events
import nl.staninna.splititer.data.NewMember
import nl.staninna.splititer.data.Session
import nl.staninna.splititer.ui.components.AvatarToggle
import nl.staninna.splititer.ui.components.BottomActionBar
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.CurrencyPill
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.IconBadge
import nl.staninna.splititer.ui.components.NobodyToPick
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.userMessage
import java.util.UUID

/** A new group (a name, any members) or direct ledger (me and one other person). */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun NewLedgerScreen(container: AppContainer, session: Session, onBack: () -> Unit, onCreated: (String) -> Unit) {
    val context = LocalContext.current
    val users by container.users.collectAsStateWithLifecycle(null)
    var usersError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { usersError = container.refreshUsers().exceptionOrNull()?.userMessage(context) }

    var kind by rememberSaveable { mutableStateOf("group") }
    var name by rememberSaveable { mutableStateOf("") }
    var currency by rememberSaveable { mutableStateOf("EUR") }
    val picked = remember { mutableStateListOf<String>() }
    val guests = remember { mutableStateListOf<String>() }
    var guestName by rememberSaveable { mutableStateOf("") }
    var directWith by rememberSaveable { mutableStateOf<String?>(null) }
    var directGuest by rememberSaveable { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }

    val others = users.orEmpty().filter { it.id != session.userId }
    // The server only lists people who share a group with you; with none, say how to get some.
    val nobody = users != null && usersError == null && others.isEmpty()
    val valid = when (kind) {
        "group" -> name.isNotBlank()
        else -> directWith != null || directGuest.isNotBlank()
    }

    fun addGuest() {
        val n = guestName.trim()
        if (n.isNotEmpty() && n !in guests) guests += n
        guestName = ""
    }

    fun create() {
        if (!valid || saving) return
        saving = true
        val me = NewMember(UUID.randomUUID().toString(), session.name.ifBlank { "?" }, session.userId)
        val members = buildList {
            add(me)
            if (kind == "group") {
                others.filter { it.id in picked }.forEach { add(NewMember(UUID.randomUUID().toString(), it.name, it.id)) }
                guests.forEach { add(NewMember(UUID.randomUUID().toString(), it.take(60), null)) }
            } else {
                val user = others.firstOrNull { it.id == directWith }
                if (user != null) add(NewMember(UUID.randomUUID().toString(), user.name, user.id))
                else add(NewMember(UUID.randomUUID().toString(), directGuest.trim().take(60), null))
            }
        }
        val id = UUID.randomUUID().toString()
        // Queued on the app's scope; the ledger screen shows it from the queue until it syncs.
        container.scope.launch {
            container.enqueue(id, Events.LEDGER_CREATED, Events.ledgerCreated(kind, name.trim().take(100), currency, members))
        }
        onCreated(id)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.new_ledger)) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) }
                },
            )
        },
        bottomBar = {
            BottomActionBar(
                text = stringResource(R.string.create),
                onClick = ::create,
                enabled = valid && !saving,
                icon = Icons.Outlined.Add,
                modifier = Modifier.testTag("create_ledger"),
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            ConnectedChoice(
                options = listOf("group" to stringResource(R.string.kind_group), "direct" to stringResource(R.string.kind_direct)),
                selected = kind,
                onSelect = { kind = it },
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                tagPrefix = "ledger_kind",
            )

            // What it will look like on the home screen: its shape and initials, its name, its currency.
            FormCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val c = MaterialTheme.colorScheme
                    if (kind == "group" && name.isNotBlank()) {
                        ShapedAvatar(name, key = name.trim(), size = 64.dp, letters = 2)
                    } else {
                        IconBadge(
                            if (kind == "group") Icons.Outlined.Groups else Icons.Outlined.Person,
                            tone = Tone(c.primaryContainer, c.onPrimaryContainer),
                            polygon = MaterialShapes.Cookie9Sided,
                            size = 64.dp,
                        )
                    }
                    Text(
                        stringResource(if (kind == "group") R.string.group_explain else R.string.direct_explain),
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.onSurfaceVariant,
                        modifier = Modifier.padding(start = 16.dp).weight(1f),
                    )
                }
                if (kind == "group") {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(100) },
                        label = { Text(stringResource(R.string.ledger_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp).testTag("ledger_name"),
                    )
                }
                Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        stringResource(R.string.currency),
                        style = MaterialTheme.typography.titleSmallEmphasized,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f).padding(start = 4.dp),
                    )
                    CurrencyPill(currency, { currency = it })
                }
            }

            usersError?.let { Notice(Icons.Outlined.CloudOff, stringResource(R.string.users_offline)) }

            if (kind == "group") {
                FormCard(title = stringResource(R.string.members)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        // You are always in it.
                        AvatarToggle(name = session.name, selected = true, onClick = {}, key = session.name)
                        others.forEach { user ->
                            val checked = user.id in picked
                            AvatarToggle(
                                name = user.name,
                                selected = checked,
                                onClick = { if (checked) picked -= user.id else picked += user.id },
                                modifier = Modifier.testTag("newmember_${user.id}"),
                            )
                        }
                        guests.forEach { g ->
                            AvatarToggle(name = g, selected = true, onClick = { guests -= g }, modifier = Modifier.testTag("newguest_$g"))
                        }
                    }
                    if (nobody) NobodyToPick(Modifier.padding(top = 4.dp))
                }
                FormCard(title = stringResource(R.string.guests)) {
                    Text(
                        stringResource(R.string.guests_explain),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 4.dp),
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = guestName,
                            onValueChange = { guestName = it.take(60) },
                            label = { Text(stringResource(R.string.guest_name)) },
                            singleLine = true,
                            shape = MaterialTheme.shapes.large,
                            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { addGuest() }),
                            modifier = Modifier.weight(1f).testTag("guest_name"),
                        )
                        FilledTonalIconButton(
                            onClick = ::addGuest,
                            enabled = guestName.isNotBlank(),
                            shapes = IconButtonDefaults.shapes(),
                            modifier = Modifier.size(56.dp).testTag("add_guest"),
                        ) {
                            Icon(Icons.Outlined.Add, stringResource(R.string.add_guest))
                        }
                    }
                }
            } else {
                FormCard(title = stringResource(R.string.direct_with)) {
                    if (nobody) NobodyToPick(Modifier.padding(bottom = 4.dp))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        others.forEach { user ->
                            AvatarToggle(
                                name = user.name,
                                selected = directWith == user.id,
                                role = Role.RadioButton,
                                onClick = {
                                    directWith = user.id
                                    directGuest = ""
                                },
                                modifier = Modifier.testTag("direct_${user.id}"),
                            )
                        }
                    }
                    OutlinedTextField(
                        value = directGuest,
                        onValueChange = {
                            directGuest = it.take(60)
                            if (it.isNotBlank()) directWith = null
                        },
                        label = { Text(stringResource(R.string.direct_guest)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
