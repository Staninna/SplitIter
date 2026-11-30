package nl.staninna.splititer.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItemColors
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedListItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.material3.toPath
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.graphics.shapes.Morph
import androidx.graphics.shapes.RoundedPolygon
import nl.staninna.splititer.R
import nl.staninna.splititer.domain.Money
import nl.staninna.splititer.ui.theme.LocalMoneyColors
import kotlin.math.abs
import kotlin.math.roundToInt

// Shared Material 3 Expressive pieces: shaped avatars, money pills, hero cards, segmented lists,
// empty and loading states. Colours always come from the theme's colour scheme, so accents and
// wallpaper colours carry through.

/** A container colour with the colour for text and icons on it. */
data class Tone(val container: Color, val content: Color)

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
private val AvatarPolygons: List<RoundedPolygon>
    get() = listOf(
        MaterialShapes.Cookie9Sided,
        MaterialShapes.Clover4Leaf,
        MaterialShapes.Cookie6Sided,
        MaterialShapes.Sunny,
        MaterialShapes.Cookie12Sided,
        MaterialShapes.SoftBurst,
        MaterialShapes.Cookie4Sided,
        MaterialShapes.Clover8Leaf,
    )

private fun bucket(key: String, salt: Int, n: Int): Int = Math.floorMod(key.hashCode() * 31 + salt, n)

/** The same shape for the same person or ledger, everywhere. */
fun avatarPolygon(key: String): RoundedPolygon = AvatarPolygons[bucket(key, 0, AvatarPolygons.size)]

/** One of the scheme's three accent containers, stable per [key]. */
@Composable
fun toneFor(key: String): Tone {
    val c = MaterialTheme.colorScheme
    return when (bucket(key, 7, 3)) {
        0 -> Tone(c.primaryContainer, c.onPrimaryContainer)
        1 -> Tone(c.tertiaryContainer, c.onTertiaryContainer)
        else -> Tone(c.secondaryContainer, c.onSecondaryContainer)
    }
}

/** Green for money coming back, the error colours for owing, neutral at zero. */
@Composable
fun moneyTone(amount: Long): Tone {
    val money = LocalMoneyColors.current
    val c = MaterialTheme.colorScheme
    return when {
        amount > 0 -> Tone(money.positiveContainer, money.onPositiveContainer)
        amount < 0 -> Tone(c.errorContainer, c.onErrorContainer)
        else -> Tone(c.surfaceContainerHighest, c.onSurfaceVariant)
    }
}

/** "A" for "Anna"; with [letters] 2, "ST" for "Ski trip" and "K" for "Kerkstraat 12". Emoji and accents stay whole. */
fun initials(name: String, letters: Int = 1): String {
    val all = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (all.isEmpty()) return "?"
    // Words that start with a letter make the initials; a house number or year does not.
    val words = all.filter { Character.isLetter(it.codePointAt(0)) }.ifEmpty { all }
    return words.take(letters).joinToString("") { String(Character.toChars(it.codePointAt(0))) }.uppercase()
}

/** Any content clipped to a shape on a colour: the base of every avatar and badge. */
@Composable
fun ShapedBadge(shape: Shape, color: Color, modifier: Modifier = Modifier, size: Dp = 48.dp, content: @Composable BoxScope.() -> Unit) {
    Box(modifier.size(size).clip(shape).background(color), contentAlignment = Alignment.Center, content = content)
}

private fun initialsStyle(size: Dp, typography: androidx.compose.material3.Typography): TextStyle = when {
    size >= 72.dp -> typography.headlineMedium
    size >= 52.dp -> typography.titleLarge
    size >= 40.dp -> typography.titleMedium
    else -> typography.labelLarge
}

/** Initials on a Material shape (cookie, clover, sunny…) in a tonal colour, both stable per [key]. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ShapedAvatar(
    name: String,
    modifier: Modifier = Modifier,
    key: String = name,
    size: Dp = 48.dp,
    letters: Int = 1,
    tone: Tone = toneFor(key),
) {
    ShapedBadge(avatarPolygon(key).toShape(), tone.container, modifier, size) {
        Text(initials(name, letters), style = initialsStyle(size, MaterialTheme.typography), color = tone.content, maxLines = 1)
    }
}

/** An emoji on a tonal shape, for categories and entry kinds. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun EmojiBadge(
    emoji: String,
    modifier: Modifier = Modifier,
    size: Dp = 48.dp,
    polygon: RoundedPolygon = MaterialShapes.Cookie4Sided,
    color: Color = MaterialTheme.colorScheme.secondaryContainer,
) {
    ShapedBadge(polygon.toShape(), color, modifier, size) {
        Text(emoji, style = if (size >= 64.dp) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.titleLarge)
    }
}

/** A [Shape] partway through a [Morph] between two Material shapes. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
class MorphShape(private val morph: Morph, private val progress: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val path = morph.toPath(progress)
        path.transform(Matrix().apply { scale(size.width, size.height) })
        val bounds = path.getBounds()
        path.translate(Offset(size.width / 2f, size.height / 2f) - bounds.center)
        return Outline.Generic(path)
    }
}

/**
 * A person to pick: their initials on a circle that morphs into their shape and fills with the
 * primary colour when [selected], with a check, and their name below. For payers, givers and
 * members of a new ledger.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AvatarToggle(
    name: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    key: String = name,
    role: Role = Role.Checkbox,
    size: Dp = 56.dp,
) {
    val morph = remember(key) { Morph(MaterialShapes.Circle, avatarPolygon(key)) }
    val progress by animateFloatAsState(if (selected) 1f else 0f, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "morph")
    val c = MaterialTheme.colorScheme
    val container by animateColorAsState(if (selected) c.primary else c.surfaceContainerHighest, MaterialTheme.motionScheme.defaultEffectsSpec(), label = "bg")
    val content by animateColorAsState(if (selected) c.onPrimary else c.onSurfaceVariant, MaterialTheme.motionScheme.defaultEffectsSpec(), label = "fg")
    Column(
        modifier
            .width(size + 20.dp)
            .clip(RoundedCornerShape(16.dp))
            .selectable(selected = selected, role = role, onClick = onClick)
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            ShapedBadge(MorphShape(morph, progress), container, size = size) {
                Text(initials(name), style = initialsStyle(size, MaterialTheme.typography), color = content)
            }
            if (selected) {
                Surface(
                    shape = CircleShape,
                    color = c.primaryContainer,
                    contentColor = c.onPrimaryContainer,
                    modifier = Modifier.align(Alignment.BottomEnd).offset(x = 4.dp, y = 2.dp).size(22.dp),
                ) {
                    Icon(Icons.Outlined.Check, null, Modifier.padding(3.dp))
                }
            }
        }
        Text(
            name,
            style = if (selected) MaterialTheme.typography.labelLargeEmphasized else MaterialTheme.typography.labelLarge,
            color = if (selected) c.onSurface else c.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** An icon on a Material shape in a tonal colour: the leading badge of action and setting rows. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun IconBadge(
    icon: ImageVector,
    modifier: Modifier = Modifier,
    tone: Tone = Tone(MaterialTheme.colorScheme.secondaryContainer, MaterialTheme.colorScheme.onSecondaryContainer),
    polygon: RoundedPolygon = MaterialShapes.Cookie4Sided,
    size: Dp = 44.dp,
) {
    ShapedBadge(polygon.toShape(), tone.container, modifier, size) {
        Icon(icon, null, Modifier.size(size * 0.5f), tint = tone.content)
    }
}

/**
 * One thing to do, as a row of its own: "Add member", "New group", "Pair another device". The
 * icon sits on a shape in the primary container colour, so it reads as an action, not as data.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ActionRow(
    text: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    supporting: String? = null,
    enabled: Boolean = true,
) {
    val c = MaterialTheme.colorScheme
    SegmentedRow(
        index = 0,
        count = 1,
        onClick = if (enabled) onClick else null,
        leading = { IconBadge(icon, tone = Tone(c.primaryContainer, c.onPrimaryContainer), polygon = MaterialShapes.Cookie6Sided) },
        supporting = supporting?.let { { Text(it) } },
        modifier = modifier,
    ) {
        Text(text, style = MaterialTheme.typography.titleMediumEmphasized, color = if (enabled) c.onSurface else c.onSurfaceVariant)
    }
}

/** A few people as overlapping avatars, for a group; "+3" when there are more than [max]. */
@Composable
fun AvatarStack(
    people: List<Pair<String, String>>,
    modifier: Modifier = Modifier,
    size: Dp = 32.dp,
    max: Int = 4,
    ring: Color = MaterialTheme.colorScheme.surfaceContainer,
) {
    val shown = people.take(max)
    val more = people.size - shown.size
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(-(size / 4))) {
        shown.forEach { (key, name) ->
            Box(Modifier.size(size).clip(CircleShape).background(ring).padding(2.dp)) {
                ShapedAvatar(name, key = key, size = size - 4.dp)
            }
        }
        if (more > 0) {
            Box(
                Modifier.size(size).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest),
                contentAlignment = Alignment.Center,
            ) {
                Text("+$more", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** A pill in the money colours: green when it comes back to you, red when you owe, grey at zero. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun MoneyPill(text: String, amount: Long, modifier: Modifier = Modifier, small: Boolean = false) {
    val tone = moneyTone(amount)
    val container by animateColorAsState(tone.container, MaterialTheme.motionScheme.defaultEffectsSpec(), label = "pill")
    Surface(shape = CircleShape, color = container, contentColor = tone.content, modifier = modifier) {
        Text(
            text,
            style = if (small) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLargeEmphasized,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = if (small) 8.dp else 12.dp, vertical = if (small) 3.dp else 6.dp),
        )
    }
}

/** A balance on the right of a row: the amount in a [MoneyPill], "you get" or "you owe" below. */
@Composable
fun BalanceBadge(amount: Long, currency: String, modifier: Modifier = Modifier) {
    Column(modifier, horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (amount == 0L) {
            MoneyPill("✓", 0)
        } else {
            MoneyPill(Money.format(abs(amount), currency), amount)
        }
        Text(
            stringResource(
                when {
                    amount > 0 -> R.string.balance_caption_get
                    amount < 0 -> R.string.balance_caption_owe
                    else -> R.string.balance_caption_settled
                },
            ),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(end = 4.dp),
        )
    }
}

/**
 * The big coloured card at the top of a screen, with two Material shapes as decoration in the
 * corner. Put the label, the amount in display type and chips or actions in [content].
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun HeroCard(
    tone: Tone,
    modifier: Modifier = Modifier,
    decoration: RoundedPolygon = MaterialShapes.SoftBurst,
    content: @Composable ColumnScope.() -> Unit,
) {
    val container by animateColorAsState(tone.container, MaterialTheme.motionScheme.slowEffectsSpec(), label = "hero")
    Card(
        modifier = modifier.fillMaxWidth().padding(horizontal = 16.dp),
        shape = MaterialTheme.shapes.extraLargeIncreased,
        colors = CardDefaults.cardColors(containerColor = container, contentColor = tone.content),
    ) {
        Box(Modifier.fillMaxWidth().clipToBounds()) {
            // The decoration fills the card without giving it a size; the text decides the height.
            Box(Modifier.matchParentSize()) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 72.dp, y = (-64).dp)
                        .size(220.dp)
                        .rotate(18f)
                        .clip(decoration.toShape())
                        .background(tone.content.copy(alpha = 0.07f)),
                )
                Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .offset(x = (-28).dp, y = 22.dp)
                        .size(64.dp)
                        .rotate(-12f)
                        .clip(MaterialShapes.Clover4Leaf.toShape())
                        .background(tone.content.copy(alpha = 0.06f)),
                )
            }
            Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 22.dp), content = content)
        }
    }
}

/** A small rounded chip on a hero card: an icon or nothing, and a short text. */
@Composable
fun HeroChip(text: String, modifier: Modifier = Modifier, icon: ImageVector? = null) {
    val color = androidx.compose.material3.LocalContentColor.current
    Surface(shape = CircleShape, color = color.copy(alpha = 0.1f), contentColor = color, modifier = modifier) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) Icon(icon, null, Modifier.size(18.dp).padding(end = 4.dp))
            Text(text, style = MaterialTheme.typography.labelLarge, maxLines = 1)
        }
    }
}

/** A small tonal label next to a name: "you", "guest", "admin". */
@Composable
fun TagPill(
    text: String,
    modifier: Modifier = Modifier,
    tone: Tone = Tone(MaterialTheme.colorScheme.secondaryContainer, MaterialTheme.colorScheme.onSecondaryContainer),
) {
    Surface(
        shape = CircleShape,
        color = tone.container,
        contentColor = tone.content,
        modifier = modifier,
    ) {
        Text(text, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
    }
}

/** A section heading over a group of rows, with an optional count or action on the right. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier, trailing: (@Composable RowScope.() -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 24.dp, end = 16.dp, top = 16.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            style = MaterialTheme.typography.titleMediumEmphasized,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.weight(1f),
        )
        trailing?.invoke(this)
    }
}

/**
 * One row of a segmented list: rounded at the ends of its group, a small gap between rows, and
 * a shape change on press (Material 3 Expressive). [index] and [count] place it in its group.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SegmentedRow(
    index: Int,
    count: Int,
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    overline: (@Composable () -> Unit)? = null,
    supporting: (@Composable () -> Unit)? = null,
    colors: ListItemColors = ListItemDefaults.segmentedColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    content: @Composable () -> Unit,
) {
    val outer = Modifier
        .padding(horizontal = 16.dp)
        .padding(bottom = if (index < count - 1) ListItemDefaults.SegmentedGap else 0.dp)
    val shapes = ListItemDefaults.segmentedShapes(index, count)
    if (onClick != null) {
        SegmentedListItem(
            onClick = onClick,
            shapes = shapes,
            modifier = outer.then(modifier),
            leadingContent = leading,
            trailingContent = trailing,
            overlineContent = overline,
            supportingContent = supporting,
            colors = colors,
            content = content,
        )
    } else {
        SegmentedListItem(
            shapes = shapes,
            modifier = outer.then(modifier),
            leadingContent = leading,
            trailingContent = trailing,
            overlineContent = overline,
            supportingContent = supporting,
            colors = colors,
            content = content,
        )
    }
}

/** A rounded card around one part of a form, with an optional heading. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun FormCard(
    modifier: Modifier = Modifier,
    title: String? = null,
    /** A compact [InfoHint] after the title. */
    hint: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (title != null) {
                Row(Modifier.heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        title,
                        style = MaterialTheme.typography.titleSmallEmphasized,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(start = 4.dp),
                    )
                    hint?.invoke()
                }
            }
            content()
        }
    }
}

/** The one big action at the bottom of a form, kept above the keyboard. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun BottomActionBar(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector = Icons.Outlined.Check,
) {
    Surface(color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxWidth()) {
        Button(
            onClick = onClick,
            enabled = enabled,
            shapes = ButtonDefaults.shapes(),
            contentPadding = ButtonDefaults.contentPaddingFor(ButtonDefaults.MediumContainerHeight),
            modifier = modifier
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .fillMaxWidth()
                .heightIn(min = ButtonDefaults.MediumContainerHeight),
        ) {
            Icon(icon, null, Modifier.size(ButtonDefaults.iconSizeFor(ButtonDefaults.MediumContainerHeight)))
            Text(text, Modifier.padding(start = 8.dp), style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight))
        }
    }
}

/** An empty list as a small composition of Material shapes around an icon, and a sentence. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun IllustratedEmpty(
    text: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    title: String? = null,
    action: String? = null,
    actionTag: String? = null,
    onAction: () -> Unit = {},
) {
    val c = MaterialTheme.colorScheme
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Box(Modifier.size(width = 176.dp, height = 140.dp)) {
            Box(
                Modifier.align(Alignment.TopStart).offset(x = 10.dp, y = 14.dp).size(44.dp).rotate(-14f)
                    .clip(MaterialShapes.Clover4Leaf.toShape()).background(c.tertiaryContainer),
            )
            Box(
                Modifier.align(Alignment.BottomEnd).offset(x = (-8).dp, y = (-6).dp).size(52.dp).rotate(20f)
                    .clip(MaterialShapes.Sunny.toShape()).background(c.secondaryContainer),
            )
            Box(
                Modifier.align(Alignment.TopEnd).offset(x = (-16).dp, y = 4.dp).size(18.dp)
                    .clip(CircleShape).background(c.primary.copy(alpha = 0.5f)),
            )
            ShapedBadge(MaterialShapes.Cookie12Sided.toShape(), c.primaryContainer, Modifier.align(Alignment.Center), size = 108.dp) {
                Icon(icon, null, Modifier.size(44.dp), tint = c.onPrimaryContainer)
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (title != null) Text(title, style = MaterialTheme.typography.titleLarge, color = c.onSurface, textAlign = TextAlign.Center)
            Text(text, style = MaterialTheme.typography.bodyLarge, color = c.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        if (action != null) {
            Button(onClick = onAction, shapes = ButtonDefaults.shapes(), modifier = Modifier.heightIn(min = 48.dp).then(if (actionTag != null) Modifier.testTag(actionTag) else Modifier)) {
                Text(action)
            }
        }
    }
}

/** A page still loading: the expressive loading indicator in the middle. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun LoadingState(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().testTag("loading"), contentAlignment = Alignment.Center) {
        ContainedLoadingIndicator()
    }
}

/**
 * A [header] that slides away as [content] scrolls up and comes back as it scrolls down, like a
 * collapsing app bar. Works with any scrolling content inside, lazy or not.
 */
@Composable
fun CollapsingHeader(
    header: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    pinned: @Composable () -> Unit = {},
    content: @Composable () -> Unit,
) {
    var height by rememberSaveable { mutableFloatStateOf(0f) }
    var offset by rememberSaveable { mutableFloatStateOf(0f) }
    val connection = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                // Scrolling up: the header goes first, then the list.
                if (available.y >= 0f) return Offset.Zero
                val next = (offset + available.y).coerceIn(-height, 0f)
                val used = next - offset
                offset = next
                return Offset(0f, used)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                // Scrolling down: the list first, the header comes back once the list is at its top.
                if (available.y <= 0f) return Offset.Zero
                val next = (offset + available.y).coerceIn(-height, 0f)
                val used = next - offset
                offset = next
                return Offset(0f, used)
            }
        }
    }
    Column(modifier.nestedScroll(connection)) {
        Box(
            Modifier.clipToBounds().layout { measurable, constraints ->
                val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = androidx.compose.ui.unit.Constraints.Infinity))
                height = placeable.height.toFloat()
                if (offset < -height) offset = -height
                val shown = (placeable.height + offset).roundToInt().coerceAtLeast(0)
                layout(placeable.width, shown) { placeable.place(0, offset.roundToInt()) }
            },
        ) { header() }
        pinned()
        Box(Modifier.weight(1f)) { content() }
    }
}

/**
 * Pull to refresh with the expressive loading indicator.
 *
 * It takes every downward drag its content leaves over, so a header that comes back on that
 * drag ([CollapsingHeader], a top app bar's scroll behavior) has to sit inside this box, nearer
 * the list. Put around it, the header never sees the drag and stays hidden.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun RefreshBox(isRefreshing: Boolean, onRefresh: () -> Unit, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val state = rememberPullToRefreshState()
    PullToRefreshBox(
        isRefreshing = isRefreshing,
        onRefresh = onRefresh,
        modifier = modifier,
        state = state,
        indicator = {
            PullToRefreshDefaults.LoadingIndicator(state = state, isRefreshing = isRefreshing, modifier = Modifier.align(Alignment.TopCenter))
        },
        content = content,
    )
}

/** Whether an extended FAB shows its label: it folds to its icon while the content scrolls up. */
class FabExpansion {
    var expanded by androidx.compose.runtime.mutableStateOf(true)
        private set

    val connection = object : NestedScrollConnection {
        override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
            if (available.y < -2f) expanded = false else if (available.y > 2f) expanded = true
            return Offset.Zero
        }
    }
}

@Composable
fun rememberFabExpansion(): FabExpansion = remember { FabExpansion() }

/** One item of an [OverflowMenu]. */
data class MenuAction(
    val label: String,
    val icon: ImageVector,
    val onClick: () -> Unit,
    val enabled: Boolean = true,
    val destructive: Boolean = false,
    val tag: String? = null,
)

/** The three dots on a row or app bar, opening a rounded menu whose items carry icons. */
@Composable
fun OverflowMenu(actions: List<MenuAction>, modifier: Modifier = Modifier, description: String = stringResource(R.string.more)) {
    var open by remember { androidx.compose.runtime.mutableStateOf(false) }
    Box {
        // The tag goes on the button itself: a row merges the semantics of what it holds.
        androidx.compose.material3.IconButton(onClick = { open = true }, modifier = modifier) {
            Icon(androidx.compose.material.icons.Icons.Outlined.MoreVert, description)
        }
        androidx.compose.material3.DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            shape = MaterialTheme.shapes.large,
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        ) {
            actions.forEach { a ->
                val color = if (a.destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
                androidx.compose.material3.DropdownMenuItem(
                    text = { Text(a.label) },
                    leadingIcon = { Icon(a.icon, null) },
                    enabled = a.enabled,
                    onClick = {
                        open = false
                        a.onClick()
                    },
                    colors = androidx.compose.material3.MenuDefaults.itemColors(textColor = color, leadingIconColor = color),
                    modifier = if (a.tag != null) Modifier.testTag(a.tag) else Modifier,
                )
            }
        }
    }
}
