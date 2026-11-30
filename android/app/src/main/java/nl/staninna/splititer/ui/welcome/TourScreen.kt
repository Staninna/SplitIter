package nl.staninna.splititer.ui.welcome

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import nl.staninna.splititer.R
import nl.staninna.splititer.ui.components.ShapedBadge

/** One screen of the tour: what it shows, and the shape and colour its picture sits on. */
private class TourPage(val icon: ImageVector, val title: Int, val text: Int, val shape: @Composable () -> Shape, val tone: @Composable () -> Pair<Color, Color>)

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
private val PAGES = listOf(
    TourPage(Icons.Outlined.Groups, R.string.tour_groups_title, R.string.tour_groups, { MaterialShapes.Cookie12Sided.toShape() }) {
        MaterialTheme.colorScheme.primaryContainer to MaterialTheme.colorScheme.onPrimaryContainer
    },
    TourPage(Icons.AutoMirrored.Outlined.ReceiptLong, R.string.tour_add_title, R.string.tour_add, { MaterialShapes.Sunny.toShape() }) {
        MaterialTheme.colorScheme.tertiaryContainer to MaterialTheme.colorScheme.onTertiaryContainer
    },
    TourPage(Icons.Outlined.AccountBalanceWallet, R.string.tour_balances_title, R.string.tour_balances, { MaterialShapes.Cookie9Sided.toShape() }) {
        MaterialTheme.colorScheme.secondaryContainer to MaterialTheme.colorScheme.onSecondaryContainer
    },
    TourPage(Icons.Outlined.Payments, R.string.tour_pay_title, R.string.tour_pay, { MaterialShapes.Clover8Leaf.toShape() }) {
        MaterialTheme.colorScheme.primaryContainer to MaterialTheme.colorScheme.onPrimaryContainer
    },
)

/**
 * The first-run tour: four screens on groups, adding an expense, balances and paying back. Skip and
 * Get started both call [onDone]; swiping and Next go through the screens.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TourScreen(onDone: () -> Unit) {
    val pager = rememberPagerState { PAGES.size }
    val scope = rememberCoroutineScope()
    val last = pager.currentPage == PAGES.lastIndex
    Surface(Modifier.fillMaxSize().testTag("tour")) {
        Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            // Skip stays in the same place on every screen but the last, where Get started ends it.
            Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 8.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                if (!last) {
                    TextButton(onClick = onDone, shapes = ButtonDefaults.shapes(), modifier = Modifier.testTag("tour_skip")) {
                        Text(stringResource(R.string.tour_skip))
                    }
                }
            }
            HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth()) { i -> TourPageView(PAGES[i], Modifier.testTag("tour_page_$i")) }
            Dots(pager.currentPage, PAGES.size, Modifier.align(Alignment.CenterHorizontally).padding(bottom = 24.dp))
            Button(
                onClick = { if (last) onDone() else scope.launch { pager.animateScrollToPage(pager.currentPage + 1) } },
                shapes = ButtonDefaults.shapes(),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 24.dp, end = 24.dp, bottom = 24.dp)
                    .heightIn(min = ButtonDefaults.MediumContainerHeight)
                    .testTag(if (last) "tour_done" else "tour_next"),
            ) {
                Text(
                    stringResource(if (last) R.string.tour_done else R.string.tour_next),
                    style = ButtonDefaults.textStyleFor(ButtonDefaults.MediumContainerHeight),
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun TourPageView(page: TourPage, modifier: Modifier = Modifier) {
    val c = MaterialTheme.colorScheme
    val (container, content) = page.tone()
    Column(
        modifier.fillMaxSize().padding(horizontal = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // The empty states' composition of shapes, larger.
        Box(Modifier.size(width = 240.dp, height = 200.dp)) {
            Box(
                Modifier.align(Alignment.TopStart).offset(x = 14.dp, y = 18.dp).size(60.dp).rotate(-14f)
                    .clip(MaterialShapes.Clover4Leaf.toShape()).background(c.tertiaryContainer),
            )
            Box(
                Modifier.align(Alignment.BottomEnd).offset(x = (-10).dp, y = (-8).dp).size(72.dp).rotate(20f)
                    .clip(MaterialShapes.Sunny.toShape()).background(c.secondaryContainer),
            )
            Box(Modifier.align(Alignment.TopEnd).offset(x = (-22).dp, y = 6.dp).size(24.dp).clip(CircleShape).background(c.primary.copy(alpha = 0.5f)))
            ShapedBadge(page.shape(), container, Modifier.align(Alignment.Center), size = 152.dp) {
                Icon(page.icon, null, Modifier.size(64.dp), tint = content)
            }
        }
        Text(
            stringResource(page.title),
            Modifier.padding(top = 32.dp),
            style = MaterialTheme.typography.headlineMediumEmphasized,
            color = c.onSurface,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(page.text),
            Modifier.padding(top = 12.dp),
            style = MaterialTheme.typography.bodyLarge,
            color = c.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

/** Where in the tour you are: one dot per screen, the current one a wider pill. */
@Composable
private fun Dots(current: Int, count: Int, modifier: Modifier = Modifier) {
    val label = stringResource(R.string.tour_step, current + 1, count)
    Row(modifier.semantics { contentDescription = label }.testTag("tour_dots"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(count) { i ->
            val on = i == current
            val width by animateDpAsState(if (on) 24.dp else 8.dp, MaterialTheme.motionScheme.fastSpatialSpec(), label = "dot")
            val color by animateColorAsState(if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, MaterialTheme.motionScheme.fastEffectsSpec(), label = "dot")
            Box(Modifier.size(width = width, height = 8.dp).clip(CircleShape).background(color))
        }
    }
}
