package nl.staninna.splititer.ui.newledger

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.CurrencyField
import nl.staninna.splititer.ui.components.FieldLabel
import nl.staninna.splititer.ui.components.NobodyToPick
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.userMessage
import java.util.UUID

/** A new group (a name, any members) or direct ledger (me and one other person). */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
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
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        ) {
            ConnectedChoice(
                options = listOf("group" to stringResource(R.string.kind_group), "direct" to stringResource(R.string.kind_direct)),
                selected = kind,
                onSelect = { kind = it },
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                tagPrefix = "ledger_kind",
            )
            Text(
                stringResource(if (kind == "group") R.string.group_explain else R.string.direct_explain),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (kind == "group") {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(100) },
                    label = { Text(stringResource(R.string.ledger_name)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("ledger_name"),
                )
            }
            CurrencyField(currency, { currency = it }, Modifier.fillMaxWidth().padding(top = 8.dp))

            usersError?.let { Notice(Icons.Outlined.CloudOff, stringResource(R.string.users_offline)) }

            if (kind == "group") {
                FieldLabel(stringResource(R.string.members))
                Text(stringResource(R.string.you_are_member, session.name), style = MaterialTheme.typography.bodyMedium)
                if (nobody) NobodyToPick(Modifier.padding(top = 8.dp))
                others.forEach { user ->
                    val checked = user.id in picked
                    Row(
                        Modifier.fillMaxWidth().toggleable(checked, role = Role.Checkbox) { if (it) picked += user.id else picked -= user.id },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked, onCheckedChange = null, modifier = Modifier.padding(12.dp))
                        Text(user.name)
                    }
                }
                FieldLabel(stringResource(R.string.guests))
                Text(stringResource(R.string.guests_explain), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    guests.forEach { g ->
                        InputChip(
                            selected = false,
                            onClick = { guests -= g },
                            label = { Text(g) },
                            trailingIcon = { Icon(Icons.Outlined.Close, stringResource(R.string.remove)) },
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = guestName,
                        onValueChange = { guestName = it.take(60) },
                        label = { Text(stringResource(R.string.guest_name)) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { addGuest() }),
                        modifier = Modifier.weight(1f).testTag("guest_name"),
                    )
                    IconButton(onClick = ::addGuest, enabled = guestName.isNotBlank(), modifier = Modifier.testTag("add_guest")) {
                        Icon(Icons.Outlined.Add, stringResource(R.string.add_guest))
                    }
                }
            } else {
                FieldLabel(stringResource(R.string.direct_with))
                if (nobody) NobodyToPick(Modifier.padding(bottom = 8.dp))
                others.forEach { user ->
                    Row(
                        Modifier.fillMaxWidth().toggleable(directWith == user.id, role = Role.RadioButton) {
                            directWith = user.id
                            directGuest = ""
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(directWith == user.id, onClick = null, modifier = Modifier.padding(12.dp))
                        Text(user.name)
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
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Button(
                onClick = ::create,
                enabled = valid && !saving,
                modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp).testTag("create_ledger"),
            ) { Text(stringResource(R.string.create)) }
        }
    }
}
