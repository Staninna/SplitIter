package nl.staninna.splititer.ui.entry

import android.content.ActivityNotFoundException
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Category
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.launch
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.domain.EntryForm
import nl.staninna.splititer.domain.FormError
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.EditorMode
import nl.staninna.splititer.ui.components.AvatarToggle
import nl.staninna.splititer.ui.components.BottomActionBar
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.CurrencyPill
import nl.staninna.splititer.ui.components.DateField
import nl.staninna.splititer.ui.components.DialogConfirmButton
import nl.staninna.splititer.ui.components.DialogDismissButton
import nl.staninna.splititer.ui.components.DialogIcon
import nl.staninna.splititer.ui.components.FieldLabel
import nl.staninna.splititer.ui.components.FormCard
import nl.staninna.splititer.ui.components.InfoHint
import nl.staninna.splititer.ui.components.LoadingState
import nl.staninna.splititer.ui.components.ReceiptPhoto
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.kindLabel
import java.io.File
import java.text.DecimalFormatSymbols

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun EntryEditorScreen(
    container: AppContainer,
    ledgerId: String,
    entryId: String?,
    ruleId: String?,
    initialKind: String,
    mode: EditorMode,
    onDone: () -> Unit,
) {
    val vm = viewModel(key = "editor:$ledgerId:$entryId:$ruleId:$mode") {
        EntryEditorViewModel(container, ledgerId, entryId, ruleId, initialKind, mode)
    }
    val ledger by vm.ledger.collectAsStateWithLifecycle()
    val form by vm.form.collectAsStateWithLifecycle()
    val errors by vm.errors.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    val title = stringResource(
        when {
            mode == EditorMode.RULE && vm.isNew -> R.string.new_rule
            mode == EditorMode.RULE -> R.string.edit_rule
            // The title follows the kind picked below it.
            vm.isNew -> when (form.kind) {
                "income" -> R.string.new_income
                "transfer" -> R.string.new_transfer
                "payment" -> R.string.new_payment
                else -> R.string.new_entry
            }
            else -> when (form.kind) {
                "income" -> R.string.edit_income
                "transfer" -> R.string.edit_transfer
                "payment" -> R.string.edit_payment
                else -> R.string.edit_entry
            }
        },
    )
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = { IconButton(onClick = onDone) { Icon(Icons.Outlined.Close, stringResource(R.string.cancel)) } },
            )
        },
        bottomBar = {
            BottomActionBar(
                text = stringResource(R.string.save),
                onClick = { if (vm.save()) onDone() },
                enabled = ledger != null,
                modifier = Modifier.testTag("save_entry"),
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        val state = ledger
        if (state == null) {
            LoadingState(Modifier.padding(padding))
            return@Scaffold
        }
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            EditorFields(container, vm, state, form, errors, snackbar)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun EditorFields(
    container: AppContainer,
    vm: EntryEditorViewModel,
    state: LedgerState,
    form: EntryForm,
    errors: List<FormError>,
    snackbar: SnackbarHostState,
) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    val rateLoading by vm.rateLoading.collectAsStateWithLifecycle()
    val extra by vm.extraCategories.collectAsStateWithLifecycle()
    val schedule by vm.schedule.collectAsStateWithLifecycle()
    val members = vm.members(state)
    val decimal = KeyboardOptions(keyboardType = KeyboardType.Decimal)
    val rule = vm.mode == EditorMode.RULE

    val kinds = buildList {
        add("expense")
        add("income")
        add("transfer")
        if (!rule) add("payment")
    }
    ConnectedChoice(
        options = kinds.map { it to stringResource(kindLabel(it)) },
        selected = form.kind,
        onSelect = vm::setKind,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        tagPrefix = "kind",
    )

    AmountCard(
        amount = form.amount,
        onAmount = { a -> vm.edit { it.copy(amount = a.take(20)) } },
        currency = form.currency,
        onCurrency = { c -> vm.edit { it.copy(currency = c) } },
        error = FormError.AMOUNT in errors,
    ) {
        if (form.currency != state.currency) {
            OutlinedTextField(
                value = form.rate,
                onValueChange = vm::typeRate,
                label = { Text(stringResource(R.string.rate_label, form.currency, state.currency)) },
                isError = FormError.RATE in errors,
                supportingText = {
                    Text(
                        if (FormError.RATE in errors) stringResource(R.string.error_rate)
                        else stringResource(R.string.rate_hint, state.currency, form.currency),
                    )
                },
                trailingIcon = if (rateLoading) ({ LoadingIndicator(Modifier.size(24.dp)) }) else null,
                singleLine = true,
                keyboardOptions = decimal,
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp).testTag("entry_rate"),
            )
        }
    }

    FormCard {
        OutlinedTextField(
            value = form.title,
            onValueChange = { t -> vm.edit { it.copy(title = t.take(200)) } },
            label = { Text(stringResource(if (form.isTransfer) R.string.entry_title_optional else R.string.entry_title)) },
            isError = FormError.TITLE in errors,
            supportingText = if (FormError.TITLE in errors) ({ Text(stringResource(R.string.error_title)) }) else null,
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth().testTag("entry_title"),
        )
        DateField(
            value = form.date,
            onChange = { d -> if (d != null) vm.edit { it.copy(date = d) } },
            label = stringResource(if (rule) R.string.rule_start else R.string.date),
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        )
    }

    if (form.isTransfer) {
        FormCard(title = stringResource(R.string.transfer_from)) {
            MemberPicker(members.map { it.id to it.name }, selected = { it == form.from }, single = true, tagPrefix = "from") { id ->
                vm.edit { it.copy(from = id) }
            }
        }
        FormCard(title = stringResource(R.string.transfer_to)) {
            MemberPicker(members.map { it.id to it.name }, selected = { it == form.to }, single = true, tagPrefix = "to") { id ->
                vm.edit { it.copy(to = id) }
            }
            if (FormError.FROM_TO in errors) ErrorLine(stringResource(R.string.error_from_to))
            if (FormError.SAME_FROM_TO in errors) ErrorLine(stringResource(R.string.error_same_from_to))
        }
    } else {
        FormCard(title = stringResource(if (form.kind == "income") R.string.received_by else R.string.paid_by)) {
            MemberPicker(members.map { it.id to it.name }, selected = { it in form.payers }, single = false, tagPrefix = "payer") { id ->
                vm.edit { f ->
                    val on = id in f.payers
                    val next = if (on) f.payers - id else members.map { it.id }.filter { it in f.payers || it == id }
                    f.copy(payers = next)
                }
            }
            if (form.payers.size > 1) {
                form.payers.forEach { id ->
                    OutlinedTextField(
                        value = form.payerAmounts[id].orEmpty(),
                        onValueChange = { a -> vm.edit { it.copy(payerAmounts = it.payerAmounts + (id to a.take(20))) } },
                        label = { Text(stringResource(R.string.amount_of, state.memberName(id))) },
                        singleLine = true,
                        keyboardOptions = decimal,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                form.payerRemaining()?.let { left ->
                    if (left != 0L) RemainingLine(left, form.currency)
                }
            }
            if (FormError.PAYERS in errors) ErrorLine(stringResource(R.string.error_payers))
            if (FormError.PAYER_AMOUNTS in errors || FormError.PAYER_SUM in errors) ErrorLine(stringResource(R.string.error_payer_sum))
        }

        FormCard(
            title = stringResource(R.string.split),
            hint = { InfoHint("split", stringResource(R.string.hint_split_title), stringResource(R.string.hint_split), compact = true) },
        ) {
            ConnectedChoice(
                options = listOf(
                    "equal" to stringResource(R.string.split_equal),
                    "shares" to stringResource(R.string.split_shares),
                    "exact" to stringResource(R.string.split_exact),
                ),
                selected = form.splitMode,
                onSelect = { mode -> vm.edit { it.copy(splitMode = mode) } },
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                tagPrefix = "split",
            )
            members.forEach { m ->
                val on = m.id in form.participants
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 60.dp).clip(MaterialTheme.shapes.large).toggleable(on, role = Role.Checkbox) { checked ->
                        vm.edit { f ->
                            f.copy(participants = members.map { it.id }.filter { if (it == m.id) checked else it in f.participants })
                        }
                    }.padding(horizontal = 4.dp).testTag("participant_${m.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ShapedAvatar(m.name, size = 40.dp)
                    // Two lines at most: next to an amount field a long name would break mid-word.
                    Text(
                        m.name,
                        Modifier.weight(1f).padding(horizontal = 12.dp),
                        style = MaterialTheme.typography.bodyLarge,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (on && form.splitMode == "shares") {
                        OutlinedTextField(
                            value = form.shares[m.id] ?: "1",
                            onValueChange = { v -> vm.edit { it.copy(shares = it.shares + (m.id to v.filter(Char::isDigit).take(7))) } },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.width(80.dp).testTag("share_${m.id}"),
                        )
                    }
                    if (on && form.splitMode == "exact") {
                        OutlinedTextField(
                            value = form.exact[m.id].orEmpty(),
                            onValueChange = { v -> vm.edit { it.copy(exact = it.exact + (m.id to v.take(20))) } },
                            singleLine = true,
                            keyboardOptions = decimal,
                            modifier = Modifier.width(112.dp).testTag("exact_${m.id}"),
                        )
                    }
                    Checkbox(on, onCheckedChange = null, modifier = Modifier.padding(start = 8.dp))
                }
            }
            if (form.splitMode == "exact") form.exactRemaining()?.let { left -> if (left != 0L) RemainingLine(left, form.currency) }
            if (FormError.PARTICIPANTS in errors) ErrorLine(stringResource(R.string.error_participants))
            if (FormError.SHARES in errors) ErrorLine(stringResource(R.string.error_shares))
            if (FormError.EXACT_AMOUNTS in errors || FormError.EXACT_SUM in errors) ErrorLine(stringResource(R.string.error_exact_sum))
        }

        FormCard {
            CategoryPicker(state, extra, form.category, onPick = { c -> vm.edit { it.copy(category = c) } }, onAdd = vm::addCategory)
        }
    }

    FormCard {
        OutlinedTextField(
            value = form.note,
            onValueChange = { n -> vm.edit { it.copy(note = n.take(2000)) } },
            label = { Text(stringResource(R.string.note)) },
            minLines = 2,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth(),
        )

        if (!rule) {
            PhotoSection(container, form.photo, onPicked = { uri ->
                vm.importPhoto(uri) { scope.launch { snackbar.showSnackbar(resources.getString(R.string.photo_failed)) } }
            }, onRemove = vm::removePhoto, onNoCamera = {
                scope.launch { snackbar.showSnackbar(resources.getString(R.string.no_camera)) }
            })
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                FieldLabel(stringResource(R.string.rule_mode))
                InfoHint("rule", stringResource(R.string.hint_rule_title), stringResource(R.string.hint_rule), Modifier.padding(start = 4.dp, top = 8.dp), compact = true)
            }
            ConnectedChoice(
                options = listOf("confirm" to stringResource(R.string.rule_mode_confirm), "auto" to stringResource(R.string.rule_mode_auto)),
                selected = schedule.mode,
                onSelect = { m -> vm.setSchedule { it.copy(mode = m) } },
                modifier = Modifier.fillMaxWidth(),
                tagPrefix = "rule_mode",
            )
            FieldLabel(stringResource(R.string.rule_every))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = schedule.interval,
                    onValueChange = { v -> vm.setSchedule { it.copy(interval = v.filter(Char::isDigit).take(3)) } },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.width(80.dp),
                )
                ConnectedChoice(
                    options = listOf(
                        "week" to stringResource(R.string.unit_weeks),
                        "month" to stringResource(R.string.unit_months),
                        "year" to stringResource(R.string.unit_years),
                    ),
                    selected = schedule.every,
                    onSelect = { e -> vm.setSchedule { it.copy(every = e) } },
                    modifier = Modifier.weight(1f),
                    tagPrefix = "rule_every",
                )
            }
            DateField(
                value = schedule.end,
                onChange = { d -> vm.setSchedule { it.copy(end = d) } },
                label = stringResource(R.string.rule_end),
                clearable = true,
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            )
        }
    }
    Spacer(Modifier.height(24.dp))
}

/** The amount as the big number on the screen, the currency as a pill under it. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun AmountCard(
    amount: String,
    onAmount: (String) -> Unit,
    currency: String,
    onCurrency: (String) -> Unit,
    error: Boolean,
    extra: @Composable () -> Unit,
) {
    val c = MaterialTheme.colorScheme
    val label = stringResource(R.string.amount)
    val placeholder = remember { "0" + DecimalFormatSymbols.getInstance().decimalSeparator + "00" }
    val style = MaterialTheme.typography.displayLargeEmphasized.copy(textAlign = TextAlign.Center, color = if (error) c.error else c.onSurface)
    FormCard {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge,
            color = c.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
        )
        BasicTextField(
            value = amount,
            onValueChange = onAmount,
            textStyle = style,
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            cursorBrush = SolidColor(c.primary),
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).semantics { contentDescription = label }.testTag("entry_amount"),
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    if (amount.isEmpty()) Text(placeholder, style = style.copy(color = c.onSurfaceVariant.copy(alpha = 0.45f)))
                    inner()
                }
            },
        )
        CurrencyPill(currency, onCurrency, Modifier.align(Alignment.CenterHorizontally))
        if (error) {
            Text(
                stringResource(R.string.error_amount),
                color = c.error,
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            )
        }
        extra()
    }
}

/** Members as avatars to tap; one at a time for a giver or receiver, several for payers. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MemberPicker(
    members: List<Pair<String, String>>,
    selected: (String) -> Boolean,
    single: Boolean,
    tagPrefix: String,
    onToggle: (String) -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        members.forEach { (id, name) ->
            AvatarToggle(
                name = name,
                selected = selected(id),
                onClick = { onToggle(id) },
                role = if (single) Role.RadioButton else Role.Checkbox,
                modifier = Modifier.testTag("${tagPrefix}_$id"),
            )
        }
    }
}

@Composable
private fun ErrorLine(text: String) {
    Text(text, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
}

@Composable
private fun RemainingLine(left: Long, currency: String) {
    Text(
        if (left > 0) stringResource(R.string.remaining, Money.format(left, currency))
        else stringResource(R.string.too_much, Money.format(-left, currency)),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 4.dp),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CategoryPicker(
    state: LedgerState,
    extra: List<nl.staninna.splititer.data.Category>,
    selected: String?,
    onPick: (String?) -> Unit,
    onAdd: (String, String) -> Unit,
) {
    var adding by rememberSaveable { mutableStateOf(false) }
    FieldLabel(stringResource(R.string.category))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // A removed category stays only on the entry that has it.
        (state.categories + extra.filter { e -> state.categories.none { it.id == e.id } }).filter { !it.removed || it.id == selected }.forEach { c ->
            FilterChip(
                selected = selected == c.id,
                onClick = { onPick(if (selected == c.id) null else c.id) },
                label = { Text("${c.emoji} ${c.name}") },
                modifier = Modifier.testTag("category_${c.id}"),
            )
        }
        FilterChip(
            selected = false,
            onClick = { adding = true },
            label = { Text(stringResource(R.string.new_category)) },
            leadingIcon = { Icon(Icons.Outlined.Add, null) },
        )
    }
    if (adding) {
        var name by rememberSaveable { mutableStateOf("") }
        var emoji by rememberSaveable { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { adding = false },
            icon = { DialogIcon(Icons.Outlined.Category) },
            title = { Text(stringResource(R.string.new_category)) },
            text = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = emoji,
                        onValueChange = { emoji = it.take(16) },
                        label = { Text(stringResource(R.string.category_emoji)) },
                        placeholder = { Text("🏷️") },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        modifier = Modifier.width(96.dp),
                    )
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it.take(40) },
                        label = { Text(stringResource(R.string.category_name)) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.large,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.weight(1f),
                    )
                }
            },
            confirmButton = {
                DialogConfirmButton(stringResource(R.string.add), onClick = {
                    onAdd(name, emoji)
                    adding = false
                }, enabled = name.isNotBlank())
            },
            dismissButton = { DialogDismissButton(stringResource(R.string.cancel), { adding = false }) },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PhotoSection(
    container: AppContainer,
    photo: String?,
    onPicked: (Uri) -> Unit,
    onRemove: () -> Unit,
    onNoCamera: () -> Unit,
) {
    val context = LocalContext.current
    val resources = LocalResources.current
    var cameraUri by rememberSaveable { mutableStateOf<String?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let(onPicked) }
    val take = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri
        if (ok && uri != null) onPicked(uri.toUri())
    }
    FieldLabel(stringResource(R.string.photo))
    if (photo != null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ReceiptPhoto(container, photo, Modifier.size(120.dp), crop = true)
            TextButton(onClick = onRemove, modifier = Modifier.padding(start = 8.dp)) {
                Icon(Icons.Outlined.Delete, null)
                Text(stringResource(R.string.photo_remove), Modifier.padding(start = 8.dp))
            }
        }
    } else {
        // Whole buttons wrap to the next line with a large font, instead of their labels.
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) {
                Icon(Icons.Outlined.PhotoLibrary, null)
                Text(stringResource(R.string.photo_pick), Modifier.padding(start = 8.dp))
            }
            OutlinedButton(onClick = {
                val dir = File(context.cacheDir, "camera").apply { mkdirs() }
                val file = File(dir, "shot.jpg")
                val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
                cameraUri = uri.toString()
                try {
                    take.launch(uri)
                } catch (_: ActivityNotFoundException) {
                    onNoCamera()
                }
            }) {
                Icon(Icons.Outlined.PhotoCamera, null)
                Text(stringResource(R.string.photo_take), Modifier.padding(start = 8.dp))
            }
        }
    }
}
