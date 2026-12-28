package au.com.tyrebiter.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.RatingsView
import au.com.tyrebiter.app.data.Shared

// A car's safety and fuel ratings on its listing (migration 158; register section 112), as the website shows them. Every
// word is the website's (shared.json "words.carRatings"); the lines are put together by CarRatingsWords.

/** Stars out of five (decoration: the words beside them say how many, and what they're for). */
@Composable
fun Stars(stars: Int, modifier: Modifier = Modifier) {
    val (on, off, edge, quiet) = listOf(C.sun, C.panel2, if (C.look.dark) C.sun else C.ink, C.muted)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        for (i in 1..5) Canvas(Modifier.size(20.dp)) {
            val unit = size.width / 24f
            val star = Path().apply {
                STAR.forEachIndexed { n, (x, y) -> if (n == 0) moveTo(x * unit, y * unit) else lineTo(x * unit, y * unit) }
                close()
            }
            drawPath(star, if (i <= stars) on else off)
            drawPath(star, if (i <= stars) edge else quiet, style = Stroke(1.4f * unit, join = StrokeJoin.Round))
        }
    }
}

/** The website's own star, in a box of 24. */
private val STAR = listOf(12f to 2.6f, 14.9f to 8.5f, 21.4f to 9.4f, 16.7f to 14f, 17.8f to 20.5f, 12f to 17.4f, 6.2f to 20.5f, 7.3f to 14f, 2.6f to 9.4f, 9.1f to 8.5f)

/**
 * Its stars, each with what they're for, the model and years they were worked out for and where they come from; then what it
 * uses and what a year of it costs, once there's a figure.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CarRatingsBox(view: RatingsView, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.carRatings
    val context = LocalContext.current
    Column(modifier.widthIn(max = Spread.Page.max), verticalArrangement = Arrangement.spacedBy(24.dp)) {
        view.safety?.let { s ->
            Column(Modifier.testTag("ratings-safety"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (view.fuel != null) Text(w["safety"], style = T.title, modifier = Modifier.semantics { heading() })
                s.of?.let { Text(it, style = T.strong) }
                s.lead?.let { Text(it, style = T.body, modifier = Modifier.testTag("ratings-lead")) }
                s.lines.forEachIndexed { i, l ->
                    // the words go under the stars when there isn't room beside them
                    FlowRow(Modifier.semantics(mergeDescendants = true) {}.testTag("ratings-stars-$i"), horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                        Stars(l.stars)
                        // the one it leads with stands out; two models it could be are the same as each other
                        Text(l.line, style = if (i == 0 && s.lead == null) T.strong else T.body, modifier = Modifier.weight(1f, fill = false).widthIn(min = 200.dp))
                    }
                }
                s.pick?.let { Filled(C.mint) { Text(it, style = T.strong, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) } }
                if (s.foot.isNotEmpty()) Text(s.foot, style = T.small)
                Column {
                    TextLink(s.link, { Browser.open(context, s.href) }, Modifier.testTag("ratings-look"))
                    TextLink(w["about"], { nav.go(Route.Help(w.helpAnchor)) })
                }
            }
        }
        view.fuel?.let { f ->
            Column(Modifier.testTag("ratings-fuel"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (view.safety != null) Text(w["fuel"], style = T.title, modifier = Modifier.semantics { heading() })
                f.lines.forEachIndexed { i, l -> Text(l, style = if (i == 0) T.strong else T.body) }
                Text(f.foot, style = T.small)
            }
        }
    }
}
