package au.com.tyrebiter.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.FinanceOfferView
import au.com.tyrebiter.app.data.OfferLink
import au.com.tyrebiter.app.data.OfferRow
import au.com.tyrebiter.app.data.SpecialOfferView
import coil3.compose.AsyncImage

/**
 * A business's special offer on its listing (migration 163), the reference site's way: what it is, under the price, and what
 * buyers get, its last day and who has to honour it when it's opened. Every word is the API's (specialView()); [ask] starts the
 * email to the business about it, while there's one to send.
 */
@Composable
fun SpecialOfferBox(offer: SpecialOfferView, modifier: Modifier = Modifier, ask: ((String) -> Unit)? = null) {
    var open by rememberSaveable(offer.title) { mutableStateOf(false) }
    val shape = RoundedCornerShape(Shape.soft)
    Filled(C.sun, modifier.fillMaxWidth().clip(shape).clickable(role = Role.Button, onClickLabel = "See the offer") { open = true }.testTag("special-offer"), gap = 4.dp) {
        Text(offer.tag, style = T.label)
        Text(offer.title, style = T.title)
        offer.subtitle?.let { Text(it, style = T.muted.copy(color = C.ink)) }
        Text(offer.see, style = T.strong, modifier = Modifier.padding(top = 4.dp))
    }
    if (open) SheetDialog(offer.title, { open = false }) { SpecialOfferPanel(offer, ask?.let { a -> { said -> open = false; a(said) } }) }
}

/** What a special offer says once it's opened (the screenshots draw it on its own). */
@Composable
fun SpecialOfferPanel(offer: SpecialOfferView, ask: ((String) -> Unit)? = null) {
    Column(Modifier.testTag("special-offer-panel"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        offer.subtitle?.let { Text(it, style = T.title) }
        // what's on it is said below too (the business is asked to), so it's a picture and nothing more
        offer.picture?.let { AsyncImage(it, contentDescription = null, contentScale = ContentScale.FillWidth, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp))) }
        Text(offer.body, style = T.body)
        Text(offer.until, style = T.strong)
        Text(offer.foot, style = T.muted)
        OutLink(offer.link)
        val said = offer.ask
        if (said != null && ask != null) PillButton(said.label, { ask(said.text) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 48.dp)
    }
}

/**
 * A business's finance offer (migration 163), in "Before you buy.": what it comes to a week on this price, its rate and its
 * comparison rate, a line each and none bigger than another, then what they're worked out on with the comparison rate's warning
 * (National Credit Code ss 160 to 164). The rest is a tap away. The API works it all out and says it (financeView()).
 */
@Composable
fun FinanceOfferPart(offer: FinanceOfferView, ask: (() -> Unit)? = null) {
    var open by rememberSaveable(offer.title) { mutableStateOf(false) }
    Column(Modifier.testTag("finance-offer"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(offer.tag, style = T.small.copy(fontWeight = FontWeight.SemiBold))
            Text(offer.title, style = T.title)
            offer.subtitle?.let { Text(it, style = T.muted.copy(color = C.ink)) }
        }
        Filled(C.card, Modifier.fillMaxWidth().testTag("finance-offer-figures"), round = 18.dp, pad = PaddingValues(horizontal = 16.dp, vertical = 4.dp), gap = 0.dp) {
            offer.figures.forEachIndexed { n, f -> FigureLine(f, last = n == offer.figures.lastIndex) }
        }
        Text(offer.note, style = T.small, modifier = Modifier.testTag("finance-offer-note"))
        TextLink(offer.see, { open = true })
        offer.ask?.let { if (ask != null) PillButton(it, ask, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 46.dp) }
    }
    if (open) SheetDialog(offer.about, { open = false }) { FinanceOfferPanel(offer, ask?.let { a -> { open = false; a() } }) }
}

/** One of the three figures: its name, then its value, which goes under it where the two don't fit side by side. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FigureLine(f: OfferRow, last: Boolean) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical = 11.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.SpaceBetween,
        verticalArrangement = Arrangement.spacedBy(2.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        Text(f.label, style = T.muted.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.padding(end = 14.dp))
        Text(f.value, style = T.h.copy(fontSize = 20.sp, lineHeight = 24.sp, letterSpacing = (-0.4).sp))
    }
    if (!last) HorizontalDivider(color = C.line)
}

/** "About this finance": every sum in it, the note again, its conditions, who lends it and who doesn't (the screenshots draw it
 *  on its own). */
@Composable
fun FinanceOfferPanel(offer: FinanceOfferView, ask: (() -> Unit)? = null) {
    Column(Modifier.testTag("finance-offer-panel"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("${offer.tag}: ${offer.title}", style = T.title, modifier = Modifier.semantics { heading() })
        Column { offer.rows.forEach { SumLine(it) } }
        Text(offer.note, style = T.small)
        offer.conditions?.let { Text(it, style = T.body) }
        offer.who.forEach { Text(it, style = T.muted.copy(color = C.ink)) }
        Text(offer.until, style = T.strong)
        OutLink(offer.link)
        offer.ask?.let { if (ask != null) PillButton(it, ask, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 48.dp) }
    }
}

/** One of the sums: its name, then how much, each in its own column. */
@Composable
private fun SumLine(r: OfferRow) {
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = 9.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(r.label, style = T.muted, modifier = Modifier.weight(2f))
            Text(r.value, style = T.strong.copy(fontSize = 15.sp), modifier = Modifier.weight(3f))
        }
        HorizontalDivider(color = C.line)
    }
}

/** A page on the business's own website, in the phone's browser. */
@Composable
private fun OutLink(link: OfferLink?) {
    val context = LocalContext.current
    if (link != null && link.opens) TextLink(link.label, { Browser.open(context, link.href) })
}
