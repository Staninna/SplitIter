package nl.staninna.splititer.ui.ledger

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.DateRange
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialShapes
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import nl.staninna.splititer.AppContainer
import nl.staninna.splititer.R
import nl.staninna.splititer.data.LedgerState
import nl.staninna.splititer.data.Stats
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.components.ConnectedChoice
import nl.staninna.splititer.ui.components.DateField
import nl.staninna.splititer.ui.components.EmojiBadge
import nl.staninna.splititer.ui.components.EmptyState
import nl.staninna.splititer.ui.components.HeroCard
import nl.staninna.splititer.ui.components.HeroChip
import nl.staninna.splititer.ui.components.Notice
import nl.staninna.splititer.ui.components.SectionHeader
import nl.staninna.splititer.ui.components.SegmentedRow
import nl.staninna.splititer.ui.components.ShapedAvatar
import nl.staninna.splititer.ui.components.Tone
import nl.staninna.splititer.ui.components.formatDate
import nl.staninna.splititer.ui.components.userMessage
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle

/** Expense stats from the server, drawn here: total, per category, per member and per month. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun StatsTab(state: LedgerState, container: AppContainer, onAddExpense: (() -> Unit)? = null) {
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
    val rangeLabel = when (range) {
        "month" -> stringResource(R.string.stats_month)
        "year" -> stringResource(R.string.stats_year)
        "custom" -> formatDate(customFrom).ifBlank { "…" } + " → " + formatDate(customTo).ifBlank { "…" }
        else -> stringResource(R.string.stats_all)
    }

    LazyColumn(Modifier.fillMaxSize().testTag("stats_list")) {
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
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                tagPrefix = "stats_range",
            )
        }
        if (range == "custom") {
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DateField(customFrom, { customFrom = it }, stringResource(R.string.stats_from), Modifier.weight(1f), clearable = true)
                    DateField(customTo, { customTo = it }, stringResource(R.string.stats_to), Modifier.weight(1f), clearable = true)
                }
            }
        }
        error?.let { item { Notice(Icons.Outlined.CloudOff, it) } }
        val s = stats ?: return@LazyColumn
        item { TotalCard(s, rangeLabel) }
        if (s.total == 0L) {
            // Another period may have some; with all time empty, the next step is a first expense.
            item {
                EmptyState(
                    stringResource(R.string.stats_empty),
                    icon = Icons.Outlined.BarChart,
                    title = stringResource(R.string.stats_empty_title),
                    action = when {
                        range != "all" -> stringResource(R.string.stats_show_all)
                        onAddExpense != null -> stringResource(R.string.add_expense)
                        else -> null
                    },
                    actionTag = if (range != "all") "stats_show_all" else "empty_add_entry",
                    onAction = { if (range != "all") range = "all" else onAddExpense?.invoke() },
                )
            }
            return@LazyColumn
        }
        item { SectionHeader(stringResource(R.string.stats_by_category)) }
        val maxCategory = s.byCategory.maxOfOrNull { it.amount }?.takeIf { it > 0 } ?: 1
        itemsIndexed(s.byCategory, key = { _, it -> "c:" + it.category }) { i, c ->
            SegmentedRow(
                index = i,
                count = s.byCategory.size,
                leading = { EmojiBadge(c.emoji.ifBlank { "🏷️" }, size = 44.dp, polygon = MaterialShapes.Cookie4Sided) },
                supporting = { Bar(c.amount.toFloat() / maxCategory, MaterialTheme.colorScheme.primary, Modifier.padding(top = 8.dp)) },
                trailing = { Text(Money.format(c.amount, s.currency), style = MaterialTheme.typography.titleMediumEmphasized) },
            ) {
                Text(
                    c.name.ifBlank { stringResource(R.string.no_category) },
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        item {
            SectionHeader(stringResource(R.string.stats_by_member)) {
                Legend(MaterialTheme.colorScheme.primary, stringResource(R.string.stats_paid))
                Legend(MaterialTheme.colorScheme.tertiary, stringResource(R.string.stats_share))
            }
        }
        val maxMember = s.byMember.maxOfOrNull { maxOf(it.paid, it.share) }?.takeIf { it > 0 } ?: 1
        itemsIndexed(s.byMember, key = { _, it -> "m:" + it.member }) { i, m ->
            SegmentedRow(
                index = i,
                count = s.byMember.size,
                leading = { ShapedAvatar(m.name, size = 44.dp) },
                supporting = {
                    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        LabelledBar(stringResource(R.string.stats_paid_amount, Money.format(m.paid, s.currency)), m.paid.toFloat() / maxMember, MaterialTheme.colorScheme.primary)
                        LabelledBar(stringResource(R.string.stats_share_amount, Money.format(m.share, s.currency)), m.share.toFloat() / maxMember, MaterialTheme.colorScheme.tertiary)
                    }
                },
            ) {
                Text(m.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (s.byMonth.size > 1) {
            item { SectionHeader(stringResource(R.string.stats_by_month)) }
            item { MonthChart(s) }
        }
        item { Spacer(Modifier.height(48.dp)) }
    }
}

/** What was spent in the period, large, on a tertiary card so it reads apart from your balance. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun TotalCard(s: Stats, range: String) {
    val c = MaterialTheme.colorScheme
    HeroCard(Tone(c.tertiaryContainer, c.onTertiaryContainer), Modifier.padding(vertical = 4.dp).testTag("stats_total"), decoration = MaterialShapes.Cookie12Sided) {
        Text(stringResource(R.string.stats_total), style = MaterialTheme.typography.titleMedium)
        Text(
            Money.format(s.total, s.currency),
            style = MaterialTheme.typography.displaySmallEmphasized,
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 20.sp, maxFontSize = MaterialTheme.typography.displaySmallEmphasized.fontSize),
        )
        HeroChip(range, Modifier.padding(top = 12.dp), icon = Icons.Outlined.DateRange)
    }
}

/** A thick rounded bar on a track, [fraction] of the way. */
@Composable
private fun Bar(fraction: Float, color: Color, modifier: Modifier = Modifier) {
    val track = MaterialTheme.colorScheme.surfaceContainerHighest
    Canvas(modifier.fillMaxWidth().height(10.dp).clip(MaterialTheme.shapes.extraLarge)) {
        drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
        val w = size.width * fraction.coerceIn(0f, 1f)
        if (w > 0f) drawRoundRect(color, size = Size(maxOf(w, size.height), size.height), cornerRadius = CornerRadius(size.height / 2))
    }
}

@Composable
private fun LabelledBar(label: String, fraction: Float, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Bar(fraction, color, Modifier.weight(1f))
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            maxLines = 1,
            textAlign = TextAlign.End,
            // At least as wide as most amounts, so the bars line up; wider with a large font
            // instead of cutting the amount off.
            modifier = Modifier.padding(start = 12.dp).widthIn(min = 112.dp),
        )
    }
}

@Composable
private fun Legend(color: Color, label: String) {
    Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(10.dp)) { drawCircle(color) }
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(start = 6.dp))
    }
}

/** Up to twelve months as pill-topped columns; the highest one in the tertiary colour. */
@Composable
private fun MonthChart(s: Stats) {
    val months = s.byMonth.takeLast(12)
    val max = months.maxOfOrNull { it.amount }?.takeIf { it > 0 } ?: 1
    val c = MaterialTheme.colorScheme
    val locale = LocalConfiguration.current.locales[0]
    val description = months.joinToString { "${it.month}: ${Money.format(it.amount, s.currency)}" }
    Card(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = c.surfaceContainer),
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(
                stringResource(R.string.stats_highest_month, Money.format(max, s.currency)),
                style = MaterialTheme.typography.titleSmall,
                color = c.onSurfaceVariant,
                modifier = Modifier.padding(bottom = 16.dp),
            )
            val track = c.surfaceContainerHighest
            Canvas(Modifier.fillMaxWidth().height(160.dp).semantics { contentDescription = description }) {
                val slot = size.width / months.size
                val barWidth = minOf(slot * 0.62f, 36.dp.toPx())
                months.forEachIndexed { i, m ->
                    val left = i * slot + (slot - barWidth) / 2
                    val radius = CornerRadius(barWidth / 2)
                    drawRoundRect(track, topLeft = Offset(left, 0f), size = Size(barWidth, size.height), cornerRadius = radius)
                    val h = maxOf(size.height * (m.amount.toFloat() / max), if (m.amount > 0) barWidth else 0f)
                    drawRoundRect(
                        if (m.amount == max) c.tertiary else c.primary,
                        topLeft = Offset(left, size.height - h),
                        size = Size(barWidth, h),
                        cornerRadius = radius,
                    )
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                months.forEach { m ->
                    val label = runCatching {
                        YearMonth.parse(m.month, DateTimeFormatter.ofPattern("yyyy-MM")).month.getDisplayName(TextStyle.SHORT, locale)
                    }.getOrDefault(m.month)
                    Text(
                        label,
                        style = MaterialTheme.typography.labelSmall,
                        color = c.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                    )
                }
            }
        }
    }
}
