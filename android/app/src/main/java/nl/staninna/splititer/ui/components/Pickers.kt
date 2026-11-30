package nl.staninna.splititer.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import nl.staninna.splititer.R
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Currency

private val COMMON = listOf("EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "JPY")

/** ISO 4217 codes, the common European ones first. */
private val ALL_CURRENCIES: List<Currency> by lazy {
    val all = Currency.getAvailableCurrencies().filter { it.defaultFractionDigits >= 0 }
    all.filter { it.currencyCode in COMMON }.sortedBy { COMMON.indexOf(it.currencyCode) } +
        all.filter { it.currencyCode !in COMMON }.sortedBy { it.currencyCode }
}

/** A read-only field showing a currency code; tapping it opens a searchable list. */
@Composable
fun CurrencyField(value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, label: String = stringResource(R.string.currency)) {
    var open by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = {},
        readOnly = true,
        label = { Text(label) },
        trailingIcon = {
            IconButton(onClick = { open = true }, modifier = Modifier.testTag("currency_pick")) {
                Icon(Icons.Outlined.ArrowDropDown, stringResource(R.string.pick_currency))
            }
        },
        singleLine = true,
        modifier = modifier,
    )
    if (open) CurrencyDialog(onPick = onChange, onDismiss = { open = false })
}

/** The currency as a tonal pill with a drop-down arrow, for under a big amount. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun CurrencyPill(value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    var open by rememberSaveable { mutableStateOf(false) }
    FilledTonalButton(
        onClick = { open = true },
        shapes = ButtonDefaults.shapes(),
        contentPadding = PaddingValues(start = 20.dp, end = 12.dp),
        modifier = modifier.testTag("currency_pick"),
    ) {
        Text(value, style = MaterialTheme.typography.titleMedium)
        Icon(Icons.Outlined.ArrowDropDown, stringResource(R.string.pick_currency), Modifier.padding(start = 4.dp))
    }
    if (open) CurrencyDialog(onPick = onChange, onDismiss = { open = false })
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun CurrencyDialog(onPick: (String) -> Unit, onDismiss: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val locale = LocalConfiguration.current.locales[0]
    val shown = remember(query) {
        val q = query.trim().lowercase(locale)
        ALL_CURRENCIES.filter { q.isEmpty() || it.currencyCode.lowercase(locale).contains(q) || it.getDisplayName(locale).lowercase(locale).contains(q) }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.pick_currency)) },
        text = {
            androidx.compose.foundation.layout.Column {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    leadingIcon = { Icon(Icons.Outlined.Search, null) },
                    placeholder = { Text(stringResource(R.string.search)) },
                    singleLine = true,
                    shape = CircleShape,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                )
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(shown, key = { it.currencyCode }) { c ->
                        ListItem(
                            leadingContent = {
                                val tone = toneFor(c.currencyCode)
                                ShapedBadge(avatarPolygon(c.currencyCode).toShape(), tone.container, size = 40.dp) {
                                    Text(c.getSymbol(locale).take(3), style = MaterialTheme.typography.labelLarge, color = tone.content, maxLines = 1)
                                }
                            },
                            headlineContent = { Text(c.currencyCode, style = MaterialTheme.typography.titleMedium) },
                            supportingContent = { Text(c.getDisplayName(locale)) },
                            colors = ListItemDefaults.colors(containerColor = androidx.compose.ui.graphics.Color.Transparent),
                            modifier = Modifier.clip(MaterialTheme.shapes.large).clickable {
                                onPick(c.currencyCode)
                                onDismiss()
                            },
                        )
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { DialogDismissButton(stringResource(R.string.cancel), onDismiss) },
    )
}

/** A read-only date field ("2026-11-28" inside, the local format shown) with a date picker. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateField(
    value: String?,
    onChange: (String?) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    clearable: Boolean = false,
) {
    var open by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = formatDate(value),
        onValueChange = {},
        readOnly = true,
        label = { Text(label) },
        trailingIcon = {
            IconButton(onClick = { open = true }) { Icon(Icons.Outlined.CalendarMonth, stringResource(R.string.pick_date)) }
        },
        singleLine = true,
        modifier = modifier,
    )
    if (open) {
        val initial = value?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
        val state = rememberDatePickerState(initialSelectedDateMillis = initial.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
                    open = false
                }) { Text(stringResource(R.string.ok)) }
            },
            dismissButton = {
                if (clearable) {
                    TextButton(onClick = {
                        onChange(null)
                        open = false
                    }) { Text(stringResource(R.string.clear)) }
                } else {
                    TextButton(onClick = { open = false }) { Text(stringResource(R.string.cancel)) }
                }
            },
        ) { DatePicker(state) }
    }
}
