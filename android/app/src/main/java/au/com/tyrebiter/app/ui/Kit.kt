package au.com.tyrebiter.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.ServerClock
import au.com.tyrebiter.app.data.Words
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.delay

/** One of the shared line icons, tinted (a watched heart keeps its own colours). */
@Composable
fun Glyph(ico: Ico, modifier: Modifier = Modifier, size: Dp = 22.dp, color: Color = C.ink) {
    Icon(painterResource(ico.res), contentDescription = null, tint = if (ico.tint) color else Color.Unspecified, modifier = modifier.size(size))
}

/** Every switch's colours: blue with a white knob when it's on; off, grey with a knob and an edge dark enough to see (the
 *  theme's outline, which they'd take otherwise, is a hairline's). */
@Composable
fun switchColours() = SwitchDefaults.colors(
    checkedTrackColor = C.blueFill, checkedThumbColor = Color.White,
    uncheckedTrackColor = C.panel2, uncheckedThumbColor = C.muted, uncheckedBorderColor = C.muted,
)

/** A silhouette's shape (its drawing's own), for one drawn as wide as it's given in a wide window. */
const val ART = 150f / 55f

/** The silhouette for a kind of listing, as the website draws it when there's no photo yet. */
@Composable
fun CarArt(type: String?, modifier: Modifier = Modifier) {
    Image(painterResource(artResource(type)), contentDescription = null, contentScale = ContentScale.Fit, modifier = modifier)
}

/** The logo's ring of six colours (the website's LogoMark). */
@Composable
fun LogoMark(size: Dp = 26.dp) {
    val colours = listOf(C.tangerine, C.sun, C.lime, C.sky, C.grape, C.berry)
    Canvas(Modifier.size(size)) {
        val unit = this.size.width / 26f
        val stroke = 5f * unit
        val r = 10f * unit
        colours.forEachIndexed { i, colour ->
            drawArc(
                color = colour, startAngle = 60f * i, sweepAngle = 54.26f, useCenter = false,
                topLeft = Offset(center.x - r, center.y - r), size = Size(2 * r, 2 * r), style = Stroke(width = stroke),
            )
        }
    }
}

@Composable
fun Wordmark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = "Tyrebiter" }) {
        LogoMark()
        Text("tyrebiter", style = T.h.copy(fontSize = 22.sp, letterSpacing = (-0.8).sp))
    }
}

/** A small rounded label on a photo: "Featured", "No reserve", the time left. */
@Composable
fun Tag(label: String, colour: Color, modifier: Modifier = Modifier, ink: Color = C.on(colour)) {
    Box(modifier.background(colour, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp)) {
        Text(label, style = T.label.copy(fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.ExtraBold, color = ink))
    }
}

enum class ButtonKind { Blue, Soft, White, Danger, Dark }

/** A button, as tall as its words need. One that can't be pressed yet is grey with quiet words, as the website's, so it can still be read. */
@Composable
fun PillButton(
    title: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: ButtonKind = ButtonKind.Blue, icon: Ico? = null,
    enabled: Boolean = true, height: Dp = 52.dp,
) {
    val (bg, ink) = when (kind) {
        ButtonKind.Blue -> C.blueFill to Color.White
        ButtonKind.Soft -> C.soft to C.ink
        ButtonKind.White -> C.card to C.ink
        ButtonKind.Danger -> C.badFill to Color.White
        ButtonKind.Dark -> C.ink to C.onInk
    }
    val fg = if (enabled) ink else C.muted
    Button(
        onClick = onClick, modifier = modifier.heightIn(min = height), shape = RoundedCornerShape(50), enabled = enabled,
        colors = ButtonDefaults.buttonColors(containerColor = bg, contentColor = fg, disabledContainerColor = C.panel2, disabledContentColor = fg),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
    ) {
        if (icon != null) Glyph(icon, size = 18.dp, color = fg, modifier = Modifier.padding(end = 6.dp))
        Text(title, style = T.strong.copy(color = fg), textAlign = TextAlign.Center)
    }
}

/** The clock the screens read: ours, not the device's ([ServerClock]), so a countdown ends when the auction does (fixed in
 *  screenshots, so they never change with the time of day). */
val LocalNow = staticCompositionLocalOf<() -> Instant> { { Instant.now() } }

/** The phone's own time zone, for times shown "in your time zone" (fixed in screenshots, so the build machine's never shows). */
val LocalZone = staticCompositionLocalOf<ZoneId> { ZoneId.systemDefault() }

/** The time left, drawn again as each second begins by our clock: "6d 01h 13m". */
@Composable
fun rememberCountdown(endsAt: String?): String {
    val now = LocalNow.current
    val text by produceState(Words.countdown(endsAt, now()), endsAt, now) {
        while (true) {
            value = Words.countdown(endsAt, now())
            delay(ServerClock.untilNext(now()))
        }
    }
    return text
}

@Composable
fun Loading(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = C.blue, strokeWidth = 3.dp, modifier = Modifier.size(32.dp))
    }
}

/** An empty or failed state: what happened, and what to do next. */
@Composable
fun Empty(title: String, sub: String, modifier: Modifier = Modifier, actions: @Composable () -> Unit = {}) {
    Filled(C.panel, modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(24.dp), gap = 12.dp) {
        Text(title, style = T.h)
        if (sub.isNotEmpty()) Text(sub, style = T.muted)
        actions()
    }
}

@Composable
fun CantReach(onRetry: () -> Unit, modifier: Modifier = Modifier) {
    // and by itself, once it can be
    OnBack(onRetry)
    Empty("Can't reach Tyrebiter.", "Check your connection, then try again.", modifier) {
        PillButton("Try again", onRetry)
    }
}

/**
 * Boxes side by side, each as wide as the next and as tall as the tallest, whichever has more to say. [across]: as wide as if
 * there were that many (the last row of a grid). Each is measured at the very width it's drawn, so no word is ever cut; for
 * somebody whose words are big they go one under the other, unless they're short enough to stay ([always]).
 */
@Composable
fun EqualRow(modifier: Modifier = Modifier, across: Int = 1, gap: Dp = 8.dp, always: Boolean = false, content: @Composable () -> Unit) {
    val big = bigWords
    Layout(content, modifier.fillMaxWidth()) { boxes, limits ->
        // or a word of one of them is longer than its share
        val share = (limits.maxWidth - gap.roundToPx() * (maxOf(across, boxes.size) - 1)) / maxOf(across, boxes.size, 1)
        if (!always && (big || boxes.any { it.minIntrinsicWidth(Constraints.Infinity) > share })) {
            val drawn = boxes.map { it.measure(Constraints.fixedWidth(limits.maxWidth)) }
            val between = gap.roundToPx()
            return@Layout layout(limits.maxWidth, drawn.sumOf { it.height } + between * (drawn.size - 1).coerceAtLeast(0)) {
                var y = 0
                drawn.forEach { it.placeRelative(0, y); y += it.height + between }
            }
        }
        val n = maxOf(across, boxes.size)
        val space = gap.roundToPx()
        val wide = (limits.maxWidth - space * (n - 1)) / n
        val tall = boxes.maxOfOrNull { it.maxIntrinsicHeight(wide) } ?: 0
        val drawn = boxes.map { it.measure(Constraints.fixed(wide, tall)) }
        layout(limits.maxWidth, tall) { drawn.forEachIndexed { i, box -> box.placeRelative(i * (wide + space), 0) } }
    }
}

/**
 * Two things on a line, one at each end: what it is, and how much. Where there isn't room for both, the longer one goes on to
 * more lines; and where that would leave one of them too little to be read in, the second goes under the first.
 */
@Composable
fun Ends(
    modifier: Modifier = Modifier, gap: Dp = 12.dp, align: Alignment.Vertical = Alignment.Top, first: @Composable () -> Unit, second: @Composable () -> Unit,
) {
    Layout({ Box { first() }; Box { second() } }, modifier.fillMaxWidth()) { (one, two), room ->
        val space = gap.roundToPx()
        val wide = room.maxWidth - space
        val (a, b) = listOf(one, two).map { it.maxIntrinsicWidth(Constraints.Infinity) }
        // how wide each is: both as they'd like, else the first has what it likes and the second the rest, else the other way about
        val split = when {
            a + b <= wide -> a to b
            wide - a >= maxOf(two.minIntrinsicWidth(Constraints.Infinity), wide * 9 / 20) -> a to wide - a
            wide - b >= maxOf(one.minIntrinsicWidth(Constraints.Infinity), wide * 2 / 5) -> wide - b to b
            else -> null
        }
        val loose = Constraints(maxWidth = room.maxWidth)
        val left = one.measure(split?.let { Constraints(maxWidth = it.first) } ?: loose)
        val right = two.measure(split?.let { Constraints(maxWidth = it.second) } ?: loose)
        val tall = if (split != null) maxOf(left.height, right.height) else left.height + right.height
        layout(room.maxWidth, tall) {
            left.placeRelative(0, if (split != null) align.align(left.height, tall) else 0)
            right.placeRelative(if (split != null) room.maxWidth - right.width else 0, if (split != null) align.align(right.height, tall) else left.height)
        }
    }
}

/** How many lines words may take where there's only so much room for them: [usual], or as many as they need for somebody whose words are big. */
@Composable
@ReadOnlyComposable
fun lines(usual: Int): Int = if (LocalDensity.current.fontScale >= 1.3f) Int.MAX_VALUE else usual

/** A section heading with its "See all ›" link. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SectionHead(title: String, more: String? = null, onMore: (() -> Unit)? = null) {
    // a long link goes under its heading, rather than onto two lines beside it
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = T.d3, modifier = Modifier.padding(end = 12.dp).align(Alignment.Bottom))
        if (more != null && onMore != null) {
            Text(more, style = T.strong.copy(color = C.blue), modifier = Modifier.align(Alignment.Bottom).clickableNoRipple(onMore))
        }
    }
}
