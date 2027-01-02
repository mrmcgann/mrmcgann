package au.com.tyrebiter.app.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.launch

/**
 * The room the app has, by its own window, never the device: a phone either way up, a tablet, a folding phone opened out, or a
 * window on a Chromebook dragged to any shape. [pane] is how wide a screen has it, once what's beside it (the side menu, My
 * Tyrebiter's) has had its share, so a screen goes by what it really gets. The widths are Layouts.kt's, the iPhone app's too.
 */
@Immutable
data class AppWindow(val width: Dp, val height: Dp, val pane: Dp = width) {
    /** The tabs go down the side. */
    val side: Boolean get() = width >= Layouts.side
    /** And have their names beside them. */
    val named: Boolean get() = width >= Layouts.named && height >= Layouts.namedTall
    /** A screen has room for two columns. */
    val two: Boolean get() = pane >= Layouts.two
    /** A listing's photos and its price go side by side: with room for two columns, or in a window that's wider than it's
     *  tall, where a photo right across would be all there was to see (a phone on its side, a folding one opened out). */
    val paired: Boolean get() = two || (pane >= Layouts.side && width > height)
    /** Too low for the logo over the side menu's tabs: a phone on its side. */
    val low: Boolean get() = height < Layouts.low
}

val LocalAppWindow = compositionLocalOf { AppWindow(412.dp, 915.dp) }

/** How wide a column of the page is, where it has more than one. */
private val LocalColumn = compositionLocalOf<Dp?> { null }

/** One of a page's columns: what's in it goes by how [wide] that is ([bigWords]). */
@Composable
fun InColumn(wide: Dp, content: @Composable () -> Unit) = CompositionLocalProvider(LocalColumn provides wide, content = content)

/** Somebody's words are so big for the room there is that two things side by side go one under the other ([Beside]). */
val bigWords: Boolean
    @Composable @ReadOnlyComposable get() = (LocalColumn.current ?: LocalAppWindow.current.pane) / LocalDensity.current.fontScale < Layouts.beside

/** How much wider a box with words in it needs to be for somebody whose words are bigger than most people's. */
val wordsReach: Float @Composable @ReadOnlyComposable get() = LocalDensity.current.fontScale.coerceIn(1f, 1.6f)

/** How wide a card is in a row that goes on past the edge ([Shelf]): [usual], or wider for somebody whose words are big, with the next one still looking in. */
@Composable
@ReadOnlyComposable
fun shelfCard(usual: Dp): Dp = minOf(usual * wordsReach, LocalAppWindow.current.pane - Shape.gutter * 2 - 40.dp).coerceAtLeast(usual)

/** Words with only so much room, whatever size somebody has theirs (a tab's name, with three more beside it): at [most] times their usual size. */
@Composable
fun NoBigger(most: Float, content: @Composable () -> Unit) {
    val given = LocalDensity.current
    val room = most.coerceAtLeast(1f)
    CompositionLocalProvider(LocalDensity provides if (given.fontScale <= room) given else Density(given.density, room), content = content)
}

/** What's in a [Beside]: its share of the row, or the whole width once they're one under the other. */
interface BesideScope {
    fun Modifier.share(of: Float = 1f, fill: Boolean = true): Modifier
}

private object Under : BesideScope {
    override fun Modifier.share(of: Float, fill: Boolean): Modifier = if (fill) fillMaxWidth() else this
}

private class Across(private val row: RowScope) : BesideScope {
    override fun Modifier.share(of: Float, fill: Boolean): Modifier = with(row) { this@share.weight(of, fill) }
}

/** Things side by side (two boxes to fill in, a line and its button), or one under the other for somebody whose words are big. */
@Composable
fun Beside(
    modifier: Modifier = Modifier, gap: Dp = 10.dp, align: Alignment.Vertical = Alignment.CenterVertically, under: Dp = gap, content: @Composable BesideScope.() -> Unit,
) {
    if (bigWords) {
        Column(modifier, verticalArrangement = Arrangement.spacedBy(under)) { Under.content() }
    } else {
        Row(modifier, horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = align) { remember(this) { Across(this) }.content() }
    }
}

/** The page's margin, each side ([Shape.gutter]): a phone's, or what's left over once a wide window's page has its width. */
val LocalGutter = compositionLocalOf { Layouts.gutter }

/** Whether My Tyrebiter's menu is beside the page: then its first screen is the overview alone, and the ones the menu opens need no way back. */
val LocalMenuBeside = compositionLocalOf { false }

/** Whether a screen shows its way back: not one the menu beside it opened. */
val LocalWayBack = compositionLocalOf { true }

/**
 * The app's frame: the four tabs along the bottom on a phone, down the side in a wider window, with [top] above every screen
 * (the banner while Tyrebiter can't be reached) and [tray] at its foot (the listings picked to compare). The screen is in the
 * same place in both, so it keeps what it's doing as the phone turns or the window's dragged. What's being typed stays above
 * the keyboard.
 */
@Composable
fun AppFrame(
    tab: Tab, unread: Int, list: String, onTab: (Tab) -> Unit, onList: () -> Unit,
    top: @Composable () -> Unit = {}, tray: @Composable () -> Unit = {}, content: @Composable () -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxSize().background(C.bg)) {
        val window = AppWindow(maxWidth, maxHeight)
        // the edges the phone or tablet keeps for itself (its bars, a camera's cut-out); the side menu sees to its own side
        val edges = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        Row(Modifier.fillMaxSize()) {
            if (window.side) SideMenu(tab, unread, window, list, onTab, onList)
            Scaffold(
                Modifier.weight(1f),
                containerColor = C.bg,
                topBar = top,
                bottomBar = {
                    Column(if (window.side) Modifier.fillMaxWidth().navigationBarsPadding() else Modifier, horizontalAlignment = Alignment.CenterHorizontally) {
                        tray()
                        if (!window.side) TabBar(tab, unread, window.width, onTab)
                    }
                },
                contentWindowInsets = if (window.side) edges.only(WindowInsetsSides.Vertical + WindowInsetsSides.End) else edges,
            ) { padding ->
                BoxWithConstraints(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
                    CompositionLocalProvider(LocalAppWindow provides window.copy(pane = maxWidth), content = content)
                }
            }
        }
    }
}

/**
 * One screen in the room it gets: its margin grows until its words and boxes are as wide as they should be ([spread]), in the
 * middle, and the page still scrolls from anywhere across it.
 */
@Composable
fun Pane(spread: Spread, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val window = LocalAppWindow.current
    BoxWithConstraints(modifier.fillMaxHeight()) {
        val margin = if (window.side) Layouts.gutterWide else Layouts.gutter
        CompositionLocalProvider(
            LocalAppWindow provides window.copy(pane = maxWidth),
            LocalGutter provides maxOf(margin, (maxWidth - spread.max) / 2),
            content = content,
        )
    }
}

/** The tabs down the side: icons over their names, or beside them in a big window, then starting a listing. */
@Composable
private fun SideMenu(current: Tab, unread: Int, window: AppWindow, list: String, onTab: (Tab) -> Unit, onList: () -> Unit) {
    val named = window.named
    // wider for somebody whose words are big, and the longest name as big as that lets it be
    val wide = if (named) Layouts.menuNamed * LocalDensity.current.fontScale.coerceIn(1f, 1.5f) else Layouts.menu * LocalDensity.current.fontScale.coerceIn(1f, 1.8f)
    Row(Modifier.fillMaxHeight()) {
        Column(
            Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Vertical + WindowInsetsSides.Start))
                .width(wide).fillMaxHeight().verticalScroll(rememberScrollState())
                .padding(horizontal = if (named) 16.dp else 8.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(if (named) 4.dp else 8.dp),
            horizontalAlignment = if (named) Alignment.Start else Alignment.CenterHorizontally,
        ) {
            // the logo, where a window's tall enough for it (a phone on its side isn't)
            if (!window.low) {
                Box(
                    Modifier.clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button, onClickLabel = Tab.Discover.title) { onTab(Tab.Discover) }
                        .padding(horizontal = 12.dp, vertical = 10.dp).semantics { contentDescription = "Tyrebiter" },
                ) { if (named) Wordmark() else LogoMark(34.dp) }
                Box(Modifier.size(8.dp))
            }
            Column(
                Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(if (named) 4.dp else 8.dp),
                horizontalAlignment = if (named) Alignment.Start else Alignment.CenterHorizontally,
            ) {
                Tab.entries.forEach { t -> SideTab(t, t == current, if (t == Tab.Notifications) unread else 0, named, wide) { onTab(t) } }
            }
            Box(Modifier.size(8.dp))
            if (named) {
                PillButton(list, onList, Modifier.fillMaxWidth(), icon = Ico.Plus)
            } else {
                Box(
                    Modifier.size(52.dp).clip(CircleShape).background(C.blueFill).clickable(role = Role.Button, onClickLabel = list, onClick = onList)
                        .semantics { contentDescription = list },
                    contentAlignment = Alignment.Center,
                ) { Glyph(Ico.Plus, color = Color.White) }
            }
        }
        VerticalDivider(color = C.line)
    }
}

@Composable
private fun SideTab(t: Tab, on: Boolean, unread: Int, named: Boolean, wide: Dp, pick: () -> Unit) {
    val ink = if (on) C.ink else C.muted
    val icon = @Composable {
        if (unread > 0) {
            BadgedBox(badge = { Badge(containerColor = C.berry) { Text(Words.count(unread), style = T.small.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold, color = C.on(C.berry))) } }) {
                Glyph(t.icon, color = ink)
            }
        } else {
            Glyph(t.icon, color = ink)
        }
    }
    if (named) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(50)).background(if (on) C.panel else Color.Transparent)
                .selectable(on, role = Role.Tab, onClick = pick).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            icon()
            Text(t.title, style = T.strong.copy(color = ink), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    } else {
        Column(
            Modifier.width(wide - 12.dp).clip(RoundedCornerShape(16.dp)).selectable(on, role = Role.Tab, onClick = pick).padding(vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp), horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.size(56.dp, 32.dp).background(if (on) C.panel2 else Color.Transparent, RoundedCornerShape(50)), contentAlignment = Alignment.Center) { icon() }
            NoBigger((wide - 14.dp) / 70.dp) {
                Text(t.title, style = T.small.copy(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold, color = ink), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
            }
        }
    }
}

/**
 * A page of a [first] part, a [side] (what it costs and what to do about it) and the [rest]: one above the other on a phone,
 * or with room for two columns the side down the right, each column scrolled on its own so the price is there however far down
 * the rest goes. The parts are the same ones either way (a message half written stays written when the tablet's turned).
 * [looking]: the side's something to look at (a spin), so it's down the left and the wider of the two, with what's said and
 * done about it beside it.
 */
@Composable
fun TwoColumns(
    scroll: ScrollState, first: @Composable () -> Unit, side: @Composable () -> Unit, rest: @Composable () -> Unit,
    modifier: Modifier = Modifier, gap: Dp = 20.dp, looking: Boolean = false,
) {
    val window = LocalAppWindow.current
    val firstNow by rememberUpdatedState(first)
    val sideNow by rememberUpdatedState(side)
    val restNow by rememberUpdatedState(rest)
    val one = remember { movableContentOf { firstNow() } }
    val beside = remember { movableContentOf { sideNow() } }
    val more = remember { movableContentOf { restNow() } }
    val space = Arrangement.spacedBy(gap)
    if (window.paired) {
        val gutter = Shape.gutter
        val width = minOf(Layouts.price, window.pane * 0.46f - gutter)
        val main = window.pane - width - gutter * 2 - Layouts.between
        // the page's margin is each column's own, so a finger or a wheel anywhere across the page scrolls the one it's over
        Row(modifier.fillMaxSize()) {
            CompositionLocalProvider(LocalGutter provides 0.dp) {
                val aside = rememberScrollState()
                if (looking) {
                    Column(
                        Modifier.weight(0.56f).fillMaxHeight().verticalScroll(aside).padding(start = gutter, end = Layouts.between / 2, bottom = 32.dp),
                        verticalArrangement = space,
                    ) { InColumn(window.pane * 0.56f - gutter) { beside() } }
                }
                Column(
                    Modifier.weight(if (looking) 0.44f else 1f).fillMaxHeight().verticalScroll(scroll)
                        .padding(start = if (looking) Layouts.between / 2 else gutter, end = if (looking) gutter else Layouts.between / 2, bottom = 32.dp),
                    verticalArrangement = space,
                ) { InColumn(if (looking) window.pane * 0.44f - gutter else main) { one(); more() } }
                if (!looking) {
                    Column(
                        Modifier.width(width + gutter + Layouts.between / 2).fillMaxHeight().verticalScroll(aside)
                            .padding(start = Layouts.between / 2, end = gutter, bottom = 32.dp),
                        verticalArrangement = space,
                    ) { InColumn(width) { beside() } }
                }
            }
        }
    } else {
        Column(modifier.fillMaxSize().verticalScroll(scroll).padding(bottom = 32.dp), verticalArrangement = space) { one(); beside(); more() }
    }
}

/** How many of [min] or wider go side by side across [width]. */
fun across(width: Dp, min: Dp = Layouts.card, gap: Dp = 18.dp): Int = ((width + gap) / (min + gap)).toInt().coerceAtLeast(1)

/** Something right across a grid's columns: a heading, an empty state, an advert. */
fun LazyGridScope.across(key: Any? = null, content: @Composable LazyGridItemScope.() -> Unit) = item(key, span = { GridItemSpan(maxLineSpan) }, content = content)

/**
 * Boxes in as many columns as fit, each as wide as the next (a phone's one column, a tablet's two or more), line by line and
 * each its own height (wider, and so fewer, for somebody whose words are big); [even]: as tall as the tallest on its line, for boxes with an edge; [packed]: each under the shortest
 * column so far, for boxes nobody reads in order; [most]: never more than that many across.
 */
@Composable
fun CardGrid(
    modifier: Modifier = Modifier, min: Dp = Layouts.card, gap: Dp = 18.dp, rows: Dp = gap, even: Boolean = false, packed: Boolean = false,
    most: Int = Int.MAX_VALUE, content: @Composable () -> Unit,
) {
    val least = min * wordsReach
    Layout(content, modifier.fillMaxWidth()) { boxes, limits ->
        val space = gap.roundToPx()
        val under = rows.roundToPx()
        val n = ((limits.maxWidth + space) / (least.roundToPx() + space)).coerceAtLeast(1).coerceAtMost(most)
        val wide = (limits.maxWidth - space * (n - 1)) / n
        if (packed && n > 1) {
            val foot = IntArray(n)
            val put = boxes.map { box ->
                val at = foot.indices.minBy { foot[it] }
                val drawn = box.measure(Constraints.fixedWidth(wide))
                Triple(drawn, at * (wide + space), foot[at]).also { foot[at] += drawn.height + under }
            }
            return@Layout layout(limits.maxWidth, (foot.max() - under).coerceAtLeast(0)) { put.forEach { (box, x, y) -> box.placeRelative(x, y) } }
        }
        val drawn = boxes.chunked(n).flatMap { line ->
            val tall = if (even && n > 1) line.maxOf { it.maxIntrinsicHeight(wide) } else 0
            line.map { it.measure(Constraints.fixedWidth(wide).copy(minHeight = tall)) }
        }
        val lines = drawn.chunked(n)
        val tall = lines.sumOf { line -> line.maxOf { it.height } } + under * (lines.size - 1).coerceAtLeast(0)
        layout(limits.maxWidth, tall) {
            var y = 0
            lines.forEach { line ->
                line.forEachIndexed { i, box -> box.placeRelative(i * (wide + space), y) }
                y += line.maxOf { it.height } + under
            }
        }
    }
}

/**
 * A row that goes on past the edge of the page. On a phone it's swiped; in a wider window it has arrows too, because a mouse
 * can't swipe.
 */
@Composable
fun <V> Shelf(list: List<V>, key: (V) -> Any, modifier: Modifier = Modifier, gap: Dp = 14.dp, item: @Composable (V) -> Unit) {
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val arrows = LocalAppWindow.current.side
    Box(modifier) {
        LazyRow(state = state, contentPadding = PaddingValues(horizontal = Shape.gutter), horizontalArrangement = Arrangement.spacedBy(gap)) {
            items(list, key = key) { item(it) }
        }
        if (arrows) {
            val turn = { way: Int ->
                scope.launch { state.animateScrollBy(way * state.layoutInfo.viewportSize.width * 0.8f) }
                Unit
            }
            if (state.canScrollBackward) ArrowButton("Back", back = true, Modifier.align(BiasAlignment(-1f, -0.4f)).padding(start = 8.dp)) { turn(-1) }
            if (state.canScrollForward) ArrowButton("More", back = false, Modifier.align(BiasAlignment(1f, -0.4f)).padding(end = 8.dp)) { turn(1) }
        }
    }
}

/** A row that's swiped along on a phone, with arrows over its ends in a wider window ([Shelf], for a row that isn't a list). */
@Composable
fun Sideways(state: ScrollState, modifier: Modifier = Modifier, row: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    val step = with(LocalDensity.current) { 480.dp.toPx() }
    Box(modifier) {
        row()
        if (LocalAppWindow.current.side) {
            if (state.canScrollBackward) ArrowButton("Back", back = true, Modifier.align(Alignment.CenterStart).padding(start = 8.dp)) { scope.launch { state.animateScrollBy(-step) } }
            if (state.canScrollForward) ArrowButton("More", back = false, Modifier.align(Alignment.CenterEnd).padding(end = 8.dp)) { scope.launch { state.animateScrollBy(step) } }
        }
    }
}

/** An arrow over a row or a photo, for a mouse. */
@Composable
fun ArrowButton(label: String, back: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier.size(44.dp).shadow(6.dp, CircleShape).background(C.card, CircleShape).clip(CircleShape)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Glyph(if (back) Ico.Back else Ico.Chevron, size = 18.dp) }
}
