package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.Stats
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.DateField
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.SectionTitle
import nl.staninna.splititer.ui.components.userMessage
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle

/** Expense stats from the server, drawn here: total, per category, per member and per month. */
@Composable
fun StatsTab(state: LedgerState, container: AppContainer) {
    val context = LocalContext.current
    var range by rememberSaveable { mutableStateOf("all") }
    // The website's free date range; either end may stay open.
    var customFrom by rememberSaveable { mutableStateOf<String?>(null) }
    var customTo by rememberSaveable { mutableStateOf<String?>(null) }
    val cacheKey = if (range == "custom") "custom:${customFrom.orEmpty()}:${customTo.orEmpty()}" else range
    val flow = remember(state.id, cacheKey) { container.stats(state.id, cacheKey) }
    val stats by flow.collectAsStateWithLifecycle(null)
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state.id, cacheKey, state.seq) {
        val today = LocalDate.now()
        val (from, to) = when (range) {
            "month" -> today.withDayOfMonth(1).toString() to null
            "year" -> today.withDayOfYear(1).toString() to null
            "custom" -> customFrom to customTo
            else -> null to null
        }
        error = container.refreshStats(state.id, cacheKey, from, to).exceptionOrNull()?.userMessage(context)
    }

    LazyColumn(Modifier.fillMaxSize()) {
        item {
            ConnectedChoice(
                options = listOf(
                    "all" to stringResource(R.string.stats_all),
                    "year" to stringResource(R.string.stats_year),
                    "month" to stringResource(R.string.stats_month),
                    "custom" to stringResource(R.string.stats_custom),
                ),
                selected = range,
                onSelect = { range = it },
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                tagPrefix = "stats_range",
            )
        }
        if (range == "custom") {
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DateField(customFrom, { customFrom = it }, stringResource(R.string.stats_from), Modifier.weight(1f), clearable = true)
                    DateField(customTo, { customTo = it }, stringResource(R.string.stats_to), Modifier.weight(1f), clearable = true)
                }
            }
        }
        error?.let { item { Notice(Icons.Outlined.CloudOff, it) } }
        val s = stats
        if (s == null) return@LazyColumn
        item { TotalCard(s) }
        if (s.total == 0L) {
            item { EmptyState(stringResource(R.string.stats_empty)) }
            return@LazyColumn
        }
        item { SectionTitle(stringResource(R.string.stats_by_category)) }
        item { CategoryBars(s) }
        item { SectionTitle(stringResource(R.string.stats_by_member)) }
        item { MemberBars(s) }
        if (s.byMonth.size > 1) {
            item { SectionTitle(stringResource(R.string.stats_by_month)) }
            item { MonthChart(s) }
        }
        item { Box(Modifier.padding(bottom = 32.dp)) }
    }
}

@Composable
private fun TotalCard(s: Stats) {
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(stringResource(R.string.stats_total), style = MaterialTheme.typography.labelLarge)
            Text(Money.format(s.total, s.currency), style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** A horizontal bar with its label above and amount at the end. */
@Composable
private fun Bar(label: String, amount: String, fraction: Float, color: Color) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Text(amount, style = MaterialTheme.typography.labelLarge)
        }
        val track = MaterialTheme.colorScheme.surfaceContainerHighest
        Canvas(Modifier.fillMaxWidth().height(12.dp).padding(top = 4.dp).clip(CircleShape)) {
            drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
            val w = size.width * fraction.coerceIn(0f, 1f)
            if (w > 0f) drawRoundRect(color, size = Size(maxOf(w, size.height), size.height), cornerRadius = CornerRadius(size.height / 2))
        }
    }
}

@Composable
private fun CategoryBars(s: Stats) {
    val max = s.byCategory.maxOfOrNull { it.amount }?.takeIf { it > 0 } ?: 1
    Column {
        s.byCategory.forEach { c ->
            Bar(
                label = "${c.emoji} ${c.name.ifBlank { stringResource(R.string.no_category) }}",
                amount = Money.format(c.amount, s.currency),
                fraction = c.amount.toFloat() / max,
                color = MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun MemberBars(s: Stats) {
    val max = s.byMember.maxOfOrNull { maxOf(it.paid, it.share) }?.takeIf { it > 0 } ?: 1
    Column {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Legend(MaterialTheme.colorScheme.primary, stringResource(R.string.stats_paid))
            Legend(MaterialTheme.colorScheme.tertiary, stringResource(R.string.stats_share))
        }
        s.byMember.forEach { m ->
            Bar(m.name, stringResource(R.string.stats_paid_amount, Money.format(m.paid, s.currency)), m.paid.toFloat() / max, MaterialTheme.colorScheme.primary)
            Bar("", stringResource(R.string.stats_share_amount, Money.format(m.share, s.currency)), m.share.toFloat() / max, MaterialTheme.colorScheme.tertiary)
        }
    }
}

@Composable
private fun Legend(color: Color, label: String) {
    Row(Modifier.padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(10.dp)) { drawCircle(color) }
        Text(label, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(start = 6.dp))
    }
}

@Composable
private fun MonthChart(s: Stats) {
    val months = s.byMonth.takeLast(12)
    val max = months.maxOfOrNull { it.amount }?.takeIf { it > 0 } ?: 1
    val color = MaterialTheme.colorScheme.primary
    val locale = LocalConfiguration.current.locales[0]
    val description = months.joinToString { "${it.month}: ${Money.format(it.amount, s.currency)}" }
    Column(Modifier.padding(horizontal = 16.dp)) {
        Canvas(Modifier.fillMaxWidth().height(160.dp).semantics { contentDescription = description }) {
            val slot = size.width / months.size
            val barWidth = slot * 0.6f
            months.forEachIndexed { i, m ->
                val h = size.height * (m.amount.toFloat() / max)
                drawRoundRect(
                    color,
                    topLeft = Offset(i * slot + (slot - barWidth) / 2, size.height - h),
                    size = Size(barWidth, h),
                    cornerRadius = CornerRadius(barWidth / 4),
                )
            }
        }
        Row(Modifier.fillMaxWidth()) {
            months.forEach { m ->
                val label = runCatching {
                    YearMonth.parse(m.month, DateTimeFormatter.ofPattern("yyyy-MM")).month.getDisplayName(TextStyle.SHORT, locale)
                }.getOrDefault(m.month)
                Text(label, style = MaterialTheme.typography.labelSmall, modifier = Modifier.weight(1f), maxLines = 1)
            }
        }
        Text(
            stringResource(R.string.stats_highest_month, Money.format(max, s.currency)),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 4.dp),
        )
    }
}
