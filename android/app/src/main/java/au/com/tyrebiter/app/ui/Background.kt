package au.com.tyrebiter.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.Background
import au.com.tyrebiter.app.data.BackgroundLook
import au.com.tyrebiter.app.data.BackgroundRow
import au.com.tyrebiter.app.data.BackgroundWords
import au.com.tyrebiter.app.data.SaleBackground
import au.com.tyrebiter.app.data.SellerBackground
import au.com.tyrebiter.app.data.ServiceWays
import au.com.tyrebiter.app.data.Shared
import kotlinx.coroutines.launch

// A vehicle's background check (migration 157; register section 111), as the website shows it: the four lines on a listing, a
// short one where a buyer's about to bid or buy, its seller's side on My listing, and before it's paid for on a purchase.
// Every word is the website's (shared.json "words.background"); the lines are put together by BackgroundWords.

/** How a line of a check looks: a tick, an exclamation mark, a cross, or a dash when there's nothing to go on (decoration:
 *  the words beside it say it all). */
@Composable
fun RecordMark(look: BackgroundLook, modifier: Modifier = Modifier) {
    val fill = when (look) {
        BackgroundLook.OK -> C.mint
        BackgroundLook.NOTE -> C.sun
        BackgroundLook.BAD -> C.badFill
        BackgroundLook.NONE -> C.panel2
    }
    val ink = if (look == BackgroundLook.BAD) Color.White else C.on(fill)
    Box(modifier.size(26.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(14.dp)) {
            val unit = size.width / 14f
            fun line(vararg at: Pair<Float, Float>) = at.toList().zipWithNext { (x1, y1), (x2, y2) ->
                drawLine(ink, Offset(x1 * unit, y1 * unit), Offset(x2 * unit, y2 * unit), strokeWidth = 2.4f * unit, cap = StrokeCap.Round)
            }
            when (look) {
                BackgroundLook.OK -> line(2.5f to 7.5f, 5.7f to 10.5f, 11.5f to 4f)
                BackgroundLook.NOTE -> { line(7f to 2.5f, 7f to 7.7f); line(7f to 11.3f, 7f to 11.4f) }
                BackgroundLook.BAD -> { line(3.5f to 3.5f, 10.5f to 10.5f); line(10.5f to 3.5f, 3.5f to 10.5f) }
                BackgroundLook.NONE -> line(3.5f to 7f, 10.5f to 7f)
            }
        }
    }
}

/**
 * A check: whether it's recorded as stolen, written off, registered, and whether money owing is recorded on it, each with
 * what that means for a buyer; or, in a sentence, why there's no check. Under it, when the records were read, the end of the
 * VIN they're for, and where to search the PPSR themselves.
 */
@Composable
fun BackgroundCheck(
    check: Background, shared: Shared, nav: Nav, modifier: Modifier = Modifier,
    /** What's said under a line instead of the buyer's help (its seller's side), by its key; "" says nothing. */
    notes: Map<String, String> = emptyMap(),
    /** What's said under it, and where to search the PPSR and read about checks (left off for its seller). */
    links: Boolean = true,
    /** On a purchase, where searching the PPSR is said above it. */
    sale: Boolean = false,
) {
    val w = shared.words.background
    val context = LocalContext.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        w.whyNot(check)?.let { Text(it, style = T.body, modifier = Modifier.testTag("background-why")) }
        val rows = w.rows(check)
        if (rows.isNotEmpty()) CardGrid(min = 270.dp, gap = 28.dp, rows = 18.dp) { rows.forEach { CheckLine(it, notes[it.key] ?: it.help) } }
        if (links) {
            val foot = w.foot(check, sale)
            if (foot.isNotEmpty()) {
                Column(Modifier.widthIn(max = Spread.Page.max), verticalArrangement = Arrangement.spacedBy(4.dp)) { foot.forEach { Text(it, style = T.small) } }
            }
            if (check.state != "waiting") Column {
                TextLink(w["ppsr"], { Browser.open(context, w["ppsrLink"]) }, Modifier.testTag("background-ppsr"))
                TextLink(w["about"], { nav.go(Route.Help(w["aboutAnchor"])) })
            }
        }
    }
}

@Composable
private fun CheckLine(r: BackgroundRow, help: String?) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.testTag("background-${r.key}"),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top,
    ) {
        RecordMark(r.look, Modifier.padding(top = 2.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(r.label, style = T.small)
            Text(r.text, style = T.strong)
            if (!help.isNullOrEmpty()) Text(help, style = T.muted.copy(color = C.ink))
        }
    }
}

/** What a check says in a line, where a buyer's about to bid or buy: tapped, it's down to the check itself. */
@Composable
fun BackgroundLine(check: Background, shared: Shared, modifier: Modifier = Modifier, see: () -> Unit) {
    val w = shared.words.background
    Filled(
        C.panel,
        modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).clickable(role = Role.Button, onClick = see)
            .semantics(mergeDescendants = true) {}.testTag("lot-check"),
        round = 18.dp, pad = PaddingValues(16.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            RecordMark(w.lookOf(check))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(w["title"], style = T.small)
                Text(w.briefOf(check), style = T.strong)
                Text(w.brief("see"), style = T.label.copy(color = C.blue))
            }
        }
    }
}

/** Recorded as stolen: in place of every way to bid on it, buy it or reach its seller; or, on a purchase, of how to pay. */
@Composable
fun StolenBox(text: String, shared: Shared, modifier: Modifier = Modifier, more: @Composable ColumnScope.() -> Unit = {}) {
    Filled(C.badBg, modifier.fillMaxWidth().testTag("lot-stolen"), gap = 8.dp) {
        Text(shared.words.background["stolenYes"], style = T.title.copy(color = C.badInk), modifier = Modifier.semantics { heading() })
        Text(text, style = T.body.copy(color = C.badInk))
        more()
    }
}

/**
 * One of a seller's vehicles' check on its page in My listings, as the website's SellerBackgroundBox: in a few words, opened
 * to what buyers see and, line by line, what the seller can do about it (put a record right, say what a wrong plate belongs
 * to, add a money owing check). Another check is bought here, never given (migration 159): its price on the button, then how
 * to pay. Open from the start when there's something to do.
 */
@Composable
fun SellerBackgroundBox(
    lotId: Long, view: SellerBackground, shared: Shared, nav: Nav, actions: MineActions, modifier: Modifier = Modifier,
    /** What they can pay for another with, once it's known (the screenshots give it). */
    ways: ServiceWays? = null,
    /** They'd like a money owing check: the plan picker, where it's an extra. */
    add: () -> Unit,
) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.background
    // opened or closed by the seller; until then it's open when there's something to do
    var opened by rememberSaveable(lotId) { mutableStateOf<Boolean?>(null) }
    // what the API answered when they bought another, until My listing is read again
    var asked by remember(view) { mutableStateOf<SellerBackground?>(null) }
    var buying by rememberSaveable(lotId) { mutableStateOf(ways != null) }
    var bought by remember(lotId) { mutableStateOf(false) }
    val pay = remember(lotId) { ServicePayState(member, scope).apply { ways?.let(::show) } }
    val open = opened ?: (BackgroundWords.needsLook(view) || bought || ways != null)
    val s = asked ?: view

    Filled(C.panel, modifier.fillMaxWidth().testTag("mine-background"), gap = 14.dp) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { opened = !open }.semantics { stateDescription = if (open) "Open" else "Closed" },
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(w["title"], style = T.title, modifier = Modifier.semantics { heading() })
                Text(w.briefOf(s.check), style = T.muted)
            }
            Glyph(Ico.Chevron, Modifier.padding(top = 5.dp).rotate(if (open) 270f else 90f), size = 14.dp, color = C.muted)
        }
        if (open) {
            val lines = w.lines(s)
            val another = w.another(s)
            if (s.check.state == "done") Text(w.seller("lead"), style = T.muted)
            val whole = lines.filter { it.key.isEmpty() }
            // what buyers see, unless what they read isn't for its seller ("Ask the seller for its VIN")
            if (whole.isEmpty()) BackgroundCheck(s.check, shared, nav, notes = lines.associate { it.key to it.text }, links = false)
            whole.forEach { Text(it.text, style = T.body) }
            if (s.canAddOwing) {
                PillButton(w.seller("owingAddGo"), add, Modifier.fillMaxWidth().testTag("background-add"), kind = ButtonKind.Soft, height = 48.dp)
            }
            val price = another.price
            another.go?.let { go ->
                PillButton(go, { buying = !buying }, Modifier.fillMaxWidth().testTag("background-buy"), kind = ButtonKind.Soft, height = 48.dp)
            }
            if (buying && price != null) {
                Text(w.seller("buyNote"), style = T.muted)
                ServicePay(pay, price, shared, nav, buy = { actions.buyCheck(lotId, it) }) { done ->
                    asked = done.background ?: asked
                    buying = false
                    bought = true
                    scope.launch { actions.reload() }
                }
            }
            if (bought) Notice(w.seller("bought"), ok = true) else another.why?.let { Text(it, style = T.muted) }
        }
    }
}

/** On a purchase, before it's paid for: search the PPSR with its VIN, and what its background check says. One recorded as
 *  stolen isn't to be paid for: that's said instead, and how to pay isn't shown. */
@Composable
fun PurchaseBackground(background: SaleBackground, shared: Shared, nav: Nav) {
    val w = shared.words.background
    val context = LocalContext.current
    val check = background.check
    if (check.isStolen) {
        // the link in the box's own ink: blue can't be read on it
        StolenBox(w.sale("stolen"), shared) { TextLink("${w.sale("contact")} ›", { nav.web("/contact") }, colour = C.badInk) }
    }
    Filled(C.panel, Modifier.fillMaxWidth().testTag("purchase-background"), pad = PaddingValues(20.dp), gap = 14.dp) {
        Text(if (check.isStolen) w["title"] else w.sale("title"), style = T.h, modifier = Modifier.semantics { heading() })
        if (!check.isStolen) Text(w.sale("lead"), style = T.body)
        val vin = background.vin.orEmpty()
        if (vin.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(w.sale("vin"), style = T.small)
                    SelectionContainer { Text(vin, style = T.strong, modifier = Modifier.testTag("purchase-vin")) }
                }
                CopyButton(vin, w.sale("vin"))
            }
        } else if (!check.isStolen) {
            Text(w.sale("noVin"), style = T.body)
        }
        if (check.state == "none") {
            TextLink(w["ppsr"], { Browser.open(context, w["ppsrLink"]) }, Modifier.testTag("background-ppsr"))
        } else {
            BackgroundCheck(check, shared, nav, notes = if (check.isStolen) mapOf("stolen" to "") else emptyMap(), sale = true)
        }
    }
}
