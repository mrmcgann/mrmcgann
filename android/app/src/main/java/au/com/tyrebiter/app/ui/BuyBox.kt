package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.BuyWords
import au.com.tyrebiter.app.data.CombineWith
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipTo
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** What opens over a Buy Now only listing: confirming a purchase of so many, what's left before buying, the new Terms. */
private sealed interface BuySheet {
    data class Buying(val quantity: Int) : BuySheet
    data object Gate : BuySheet
    data object Terms : BuySheet
}

/**
 * A Buy Now only listing's box (migration 89; Trade Me's multiple-quantity listings, for parts and accessories), as the
 * website's BuyBox: its price each, how many are left, how many the member wants (as many as are left), and Buy Now,
 * reviewed before it's bought. Each purchase is a sale of its own, paid to the seller directly; what's left stays current
 * from the edge's copy of the listing (the bid model's), and it closes once they've all sold. The rules are the
 * database's (buy_now()); the words the website's (shared.json "words.buy.buyOnly", and "buyNow" for paying).
 */
@Composable
fun BuyBox(listing: Listing, model: BidModel, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val lot = listing.bundle.lot
    val buy = shared.words.buy
    val w = buy.buyOnly
    val v = model.box.live
    val price = lot.buyNowPrice ?: lot.startPrice ?: 0.0
    val left = v.left
    val ended = model.ended || left <= 0
    val payList = BuyLines.paymentLines(listing.trade.payMethods, listing.trade.payNote, shared.words.pay)
    val missing = (member.me?.missing ?: emptyList()).filter { it in 2..4 }
    var qty by remember { mutableIntStateOf(1) }
    var sheet by remember { mutableStateOf<BuySheet?>(null) }
    var msg by remember { mutableStateOf<Say?>(null) }
    var watchError by remember { mutableStateOf<String?>(null) }
    // never more than are left
    LaunchedEffect(left) { if (qty > maxOf(left, 1)) qty = maxOf(left, 1) }

    /** Signed out, not set up, suspended or the Terms have changed: say so (or send them to log in) and stop. */
    fun needsSetup(): Boolean {
        val me = member.me
        if (!member.signedIn || me == null) {
            nav.signIn(Route.Listing(lot.id))
            return true
        }
        if (me.profile?.suspended == true) {
            msg = Say(false, buy.bid["suspended"])
            return true
        }
        if (missing.isNotEmpty()) {
            sheet = BuySheet.Gate
            return true
        }
        if (me.profile?.termsCurrent == false) {
            sheet = BuySheet.Terms
            return true
        }
        return false
    }

    /** Their side read again, and who they are (the watched hearts, the steps). */
    suspend fun changed() {
        model.loadMe(member.signedIn)
        member.load()
    }

    fun open() {
        msg = null
        if (needsSetup()) return
        if (model.me?.isSeller == true) {
            msg = Say(false, w["own"])
            return
        }
        sheet = BuySheet.Buying(qty.coerceIn(1, maxOf(left, 1)))
    }

    Column(
        modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(if (v.quantity > 1) "${w["label"]} · ${w["each"]}" else w["label"], style = T.small)
                Text(Words.money(price), style = T.d2.copy(fontSize = 34.sp))
            }
            if (!ended) {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(w["quantity"], style = T.small)
                    Text(BuyLines.availableLine(left), style = T.h.copy(fontSize = 22.sp))
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (v.quantitySold > 0) Text(BuyLines.soldCountLine(v.quantitySold), style = T.small)
            if (!ended && v.endsAt != null) {
                Text(Words.closesLine(v.endsAt, shared.zone(lot.state)), style = T.strong)
                Text(rememberCountdownTo(model.box.endsAt), style = T.strong.copy(color = C.urgent))
            }
            if (ended) Text("Closed", style = T.strong)
        }

        val bought = model.me?.bought ?: 0
        if (bought > 0) {
            Column(
                Modifier.fillMaxWidth().background(C.mint, RoundedCornerShape(Shape.field)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(BuyLines.boughtLine(bought), style = T.body)
                TextLink("${w["seeAll"]} ›", { nav.push(Route.Purchases) })
            }
        }

        if (!ended) {
            Column(
                Modifier.fillMaxWidth().background(C.lime, RoundedCornerShape(18.dp)).padding(horizontal = 18.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (left > 1) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(w["quantity"], style = T.strong, modifier = Modifier.weight(1f))
                        StepButton("−", w["fewer"], qty > 1) { qty -= 1 }
                        Text(
                            "$qty", style = T.h.copy(fontSize = 22.sp, textAlign = TextAlign.Center),
                            modifier = Modifier.widthIn(min = 44.dp).semantics { contentDescription = "${w["quantity"]} $qty" },
                        )
                        StepButton("+", w["more"], qty < left) { qty += 1 }
                    }
                }
                PillButton(w["buy"], ::open, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 52.dp)
            }
            msg?.let { Notice(it.text, ok = it.ok) }
            HorizontalDivider(color = C.line)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(w["pay"], style = T.strong, modifier = Modifier.weight(1f))
                    Text(Words.money(qty * price), style = T.price)
                }
                Text(BuyLines.payWays(payList, listing.trade.gstStatus == "inc", buy.bid["noFees"]), style = T.small)
                Text(
                    BuyLines.deliveryLines(
                        listing.trade.pickup, listing.trade.shipping, listing.trade.shipArrange, lot.suburb, lot.state,
                        listing.trade.shipFree, listing.trade.shipPer, lot.method, lot.quantity.toDouble(), listing.trade.shipCombine,
                        listing.trade.shipHandling, listing.trade.shipCutoff, listing.trade.shipTimes.orEmpty(), shared.zone(lot.state).name,
                    ).joinToString(". ") + ".",
                    style = T.small,
                )
            }
        } else {
            Column(
                Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val lines = when {
                    v.status == "cancelled" -> buy.closed.list("withdrawn")
                    left <= 0 -> listOf(w["soldOut"], w["soldOutLine"])
                    else -> listOf(w["closed"], w["closedLine"])
                }
                Text(lines.getOrElse(0) { "" }, style = T.strong)
                Text(lines.getOrElse(1) { "" }, style = T.muted)
            }
        }

        val watching = lot.id in member.watched
        PillButton(buy.lot[if (watching) "watching" else "watch"], {
            if (!member.signedIn) nav.signIn(Route.Listing(lot.id)) else scope.launch { watchError = member.toggleWatch(lot.id) }
        }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = if (watching) Ico.HeartOn else Ico.Heart)
        watchError?.let { Notice(it) }
        if (!member.signedIn) Text(shared.words.authFree, style = T.small)
    }

    when (val s = sheet) {
        is BuySheet.Buying -> BuyOnlyDialog(
            lot.title, listing.trade.sellerType, s.quantity, price, payList, buy, nav, close = { sheet = null },
            choices = listing.bundle.delivery, last = model.me?.shipTo, combine = model.me?.combine,
        ) { delivery ->
            try {
                val id = model.api.buyNow(lot.id, s.quantity, delivery)
                sheet = null
                changed()
                nav.push(Route.Purchase(id))
                null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                if (x is ApiFailure && x.status == 409) {
                    sheet = BuySheet.Terms
                    null
                } else {
                    model.sync()
                    member.words(x)
                }
            }
        }
        BuySheet.Gate -> GateDialog(missing, buy, go = {
            sheet = null
            missing.firstOrNull()?.let { nav.go(Route.Join(it)) }
        }, close = { sheet = null })
        BuySheet.Terms -> TermsDialog(buy, nav, close = { sheet = null }) {
            try {
                model.api.acceptTerms()
                sheet = null
                msg = Say(true, w["termsThanks"])
                changed()
                null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                member.words(x)
            }
        }
        null -> {}
    }
}

/** One fewer, or one more: a square button with its words for TalkBack. */
@Composable
private fun StepButton(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).alpha(if (enabled) 1f else 0.35f).background(Color.White, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Text(glyph, style = T.h.copy(fontSize = 22.sp)) }
}

/**
 * Buying so many from a Buy Now only listing, reviewed first (the website's BuyBox modal): what it comes to, the buyer's
 * rights, how the seller takes payment, and the Terms ticked.
 */
@Composable
fun BuyOnlyDialog(
    title: String, sellerType: String?, quantity: Int, price: Double, payList: List<String>, buy: BuyWords, nav: Nav, close: () -> Unit,
    /** How they can get it (migration 90), and the address they last sent one to. */
    choices: List<DeliveryChoice> = emptyList(),
    last: ShipTo? = null,
    /** Their other purchase from the seller combined shipping would go with (migration 92). */
    combine: CombineWith? = null,
    /** An error message to show here, or nothing (bought), given the way chosen and where it goes. */
    confirm: suspend (Map<String, JsonElement>) -> String?,
) {
    val w = buy.buyOnly
    val scope = rememberCoroutineScope()
    var ack by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf(DeliveryDraft().start(choices, last)) }
    val total = quantity * price
    SheetDialog(BuyLines.buyOnlyTitle(quantity, total), close) {
        Text(BuyLines.buyOnlyLead(title, quantity), style = T.body.copy(color = C.ink2))
        Text(linked(listOf(buy.rightsFor(sellerType) + " ", "Your rights ›")) { nav.web("/terms#m-rights") }, style = T.small)
        if (choices.isNotEmpty()) DeliveryPicker(choices, draft, buy.delivery, quantity, combine = combine) { draft = it }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            DeliveryTotals(total, draft.chosen(choices), buy.delivery, quantity, w["pay"])
            Text(BuyLines.buyNowNote(payList), style = T.small)
        }
        TickRow(ack, { ack = it }, linked(buy.buyNow.list("ack")) { nav.web("/terms") })
        error?.let { Notice(it) }
        PillButton(if (busy) w["buying"] else w["confirm"], {
            val problem = draft.problem(choices, buy.delivery, combine)
            if (problem != null) {
                error = problem
            } else {
                busy = true
                scope.launch {
                    try {
                        error = confirm(draft.body(choices))
                    } finally {
                        busy = false
                    }
                }
            }
        }, Modifier.fillMaxWidth(), enabled = !busy && ack)
        PillButton("Cancel", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}
