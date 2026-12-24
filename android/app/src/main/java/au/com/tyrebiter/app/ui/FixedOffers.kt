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
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.FixedAsk
import au.com.tyrebiter.app.data.FixedOfferBrief
import au.com.tyrebiter.app.data.FixedOfferCheck
import au.com.tyrebiter.app.data.FixedOfferDoc
import au.com.tyrebiter.app.data.FixedOfferInput
import au.com.tyrebiter.app.data.FixedOfferSendView
import au.com.tyrebiter.app.data.FixedOfferView
import au.com.tyrebiter.app.data.FixedOffers
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.WordSet
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.Zone
import au.com.tyrebiter.app.data.acceptFixedOffer
import au.com.tyrebiter.app.data.askFixedOffer
import au.com.tyrebiter.app.data.declineFixedOffer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * A seller's Fixed Price Offer (migration 131), on the listing for a member it was sent to, as the website's
 * FixedOfferBox: what it is and until when (on the listing's clock), accepting it (how many, from a Buy Now listing's; how
 * they'll get it, as Buy Now asks; a purchase, so on to it) or saying no thanks (asked here first), and where it's up to
 * once it's answered, sold, withdrawn or ended. For a member who bid on or watched a listing that closed without selling,
 * asking its seller for one instead. Shows nothing otherwise. The rules are the database's (fixed_offer_answer(),
 * fixed_offer_ask()); the words the website's (shared.json "words.buy.fixedOffer"). It draws from the member's side the
 * bid model holds, and calls the API only when a button's pressed, so the screenshots never do.
 */
@Composable
fun FixedOfferBox(listing: Listing, model: BidModel, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val lot = listing.bundle.lot
    val w = shared.words.buy.fixedOffer
    val o = model.me?.fixedOffer
    val a = model.me?.fixedAsk
    var declining by remember(lot.id) { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Say?>(null) }
    /** How many they're accepting, while its step is open. */
    var accepting by remember(lot.id) { mutableStateOf<Int?>(null) }

    /** Does it, and reads their side again (the listing's sold, or has fewer left). */
    fun act(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        msg = null
        scope.launch {
            try {
                work()
                model.loadMe(member.signedIn)
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                msg = Say(false, member.words(x))
            } finally {
                busy = false
            }
        }
    }

    if (o != null) {
        val v = FixedOffers.lines(o, shared.zone(o.state ?: lot.state), w)
        Column(
            modifier.fillMaxWidth().background(if (v.open) C.sun else C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp).testTag("fixed-offer"),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(w["title"], style = T.title, modifier = Modifier.semantics { heading() })
            Text(v.line, style = T.strong, modifier = Modifier.testTag("fixed-offer-line"))
            Text(v.until, style = T.muted.copy(color = C.ink2))
            if (v.open) {
                Text(v.note, style = T.small.copy(color = C.ink2))
                if (declining) {
                    Column(
                        Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.6f), RoundedCornerShape(16.dp)).padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(w["declineAsk"], style = T.body)
                        PillButton(if (busy) "…" else w["declineYes"], {
                            act {
                                model.api.declineFixedOffer(lot.id)
                                declining = false
                            }
                        }, Modifier.fillMaxWidth().testTag("fixed-decline-yes"), kind = ButtonKind.Dark, enabled = !busy)
                        PillButton(w["keep"], { declining = false }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                    }
                } else {
                    PillButton(MemberWords.fill(w["accept"], mapOf("price" to Words.money(o.price))), {
                        msg = null
                        if (!member.signedIn) nav.signIn(Route.Listing(lot.id)) else accepting = 1
                    }, Modifier.fillMaxWidth().testTag("fixed-accept"), enabled = !busy)
                    PillButton(w["decline"], { declining = true }, Modifier.fillMaxWidth().testTag("fixed-decline"), kind = ButtonKind.White, enabled = !busy)
                }
            } else {
                v.done?.let { Text(it, style = T.strong, modifier = Modifier.testTag("fixed-offer-done")) }
                val invoice = o.invoiceId
                if (o.mine == "accepted" && invoice != null) {
                    PillButton(w["seePurchase"], { nav.push(Route.Purchase(invoice)) }, kind = ButtonKind.Dark, height = 44.dp)
                }
            }
            msg?.let { Notice(it.text, ok = it.ok) }
        }
    } else if (a != null && (a.asked || a.can)) {
        AskBox(a, w, busy, msg, modifier) { act { model.api.askFixedOffer(lot.id) } }
    }

    val start = accepting
    if (o != null && start != null) {
        FixedOfferAcceptDialog(lot.title, o, start, listing, model, shared, close = { accepting = null }) { quantity, delivery ->
            try {
                val id = model.api.acceptFixedOffer(lot.id, quantity, delivery)
                accepting = null
                model.loadMe(member.signedIn)
                if (id != null) nav.push(Route.Purchase(id))
                null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                model.loadMe(member.signedIn)
                member.words(x)
            }
        }
    }
}

/** Asking the seller for one, or that they've asked (the seller's told someone asked, never who). */
@Composable
private fun AskBox(a: FixedAsk, w: WordSet, busy: Boolean, msg: Say?, modifier: Modifier, ask: () -> Unit) {
    Column(
        modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (a.asked) {
            Text(w["asked"], style = T.body, modifier = Modifier.testTag("fixed-asked"))
        } else {
            Text(w["askLine"], style = T.muted)
            PillButton(if (busy) w["asking"] else w["ask"], ask, Modifier.fillMaxWidth().testTag("fixed-ask"), kind = ButtonKind.White, enabled = !busy)
        }
        msg?.let { Notice(it.text, ok = it.ok) }
    }
}

/**
 * Accepting a Fixed Price Offer, reviewed first (the website's step): what it buys, how many from a Buy Now listing's (as
 * many as are left), how they'll get it (as Buy Now asks), and what it comes to.
 */
@Composable
private fun FixedOfferAcceptDialog(
    title: String, offer: FixedOfferView, start: Int, listing: Listing, model: BidModel, shared: Shared, close: () -> Unit,
    /** An error message to show here, or nothing (bought), given how many and the way chosen. */
    accept: suspend (Int, Map<String, JsonElement>) -> String?,
) {
    val buy = shared.words.buy
    val w = buy.fixedOffer
    val scope = rememberCoroutineScope()
    val choices = listing.bundle.delivery
    val combine = model.me?.combine
    var quantity by remember { mutableIntStateOf(start.coerceIn(1, maxOf(offer.left, 1))) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf(DeliveryDraft().start(choices, model.me?.shipTo)) }
    val total = quantity * offer.price
    SheetDialog(MemberWords.fill(w["acceptTitle"], mapOf("price" to Words.money(total))), close) {
        Text(MemberWords.fill(w["acceptLead"], mapOf("title" to title)), style = T.body.copy(color = C.ink2))
        if (offer.buyOnly && offer.left > 1) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(w["howMany"], style = T.strong, modifier = Modifier.weight(1f))
                Step("−", buy.buyOnly["fewer"], quantity > 1) { quantity -= 1 }
                Text(
                    "$quantity", style = T.h.copy(fontSize = 22.sp, textAlign = TextAlign.Center),
                    modifier = Modifier.widthIn(min = 44.dp).semantics { contentDescription = "${w["howMany"]} $quantity" },
                )
                Step("+", buy.buyOnly["more"], quantity < offer.left) { quantity += 1 }
            }
        }
        if (choices.isNotEmpty()) DeliveryPicker(choices, draft, buy.delivery, quantity, combine = combine) { draft = it }
        DeliveryTotals(total, draft.chosen(choices), buy.delivery, quantity, buy.buyNow["pay"])
        error?.let { Notice(it) }
        PillButton(if (busy) w["accepting"] else w["acceptYes"], {
            val problem = draft.problem(choices, buy.delivery, combine)
            if (problem != null) {
                error = problem
            } else {
                busy = true
                scope.launch {
                    try {
                        error = accept(quantity, draft.body(choices))
                    } finally {
                        busy = false
                    }
                }
            }
        }, Modifier.fillMaxWidth().testTag("fixed-accept-yes"), enabled = !busy)
        PillButton(w["keep"], close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** One fewer, or one more: a square button with its words for TalkBack. */
@Composable
private fun Step(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).alpha(if (enabled) 1f else 0.35f).background(C.panel, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Text(glyph, style = T.h.copy(fontSize = 22.sp)) }
}

/**
 * Sending a Fixed Price Offer from My listing (migration 131), as the website's My listings: on an auction or a Buy Now
 * listing that closed without selling (or with some of it left), within 45 days. The price (each, and how many, for a Buy
 * Now listing's), how long members have to accept it, and who gets it (its bidders by the names its bid history shows
 * them by, and whether the members watching it do: never who they are); checked first, showing exactly what they'll get,
 * then sent. Once it's sent, how it's going, and withdrawing it (asked here first) until someone accepts it. Shows nothing
 * for a listing nobody bid on or watched. The calls go through [MineActions], so the screenshots never make them; the
 * words are shared.json's "words.mine.fixedOffer".
 */
@Composable
fun FixedOfferSendBox(l: MyListing, brief: FixedOfferBrief, shared: Shared, actions: MineActions, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.mine.fixedOffer
    val zone = shared.zone(l.state)
    var view by remember(l.id) { mutableStateOf<FixedOfferSendView?>(null) }
    var price by remember(l.id) { mutableStateOf("") }
    var quantity by remember(l.id) { mutableStateOf("1") }
    var days by remember(l.id) { mutableIntStateOf(3) }
    var picked by remember(l.id) { mutableStateOf<List<String>>(emptyList()) }
    var watchers by remember(l.id) { mutableStateOf(true) }
    var checked by remember(l.id) { mutableStateOf<FixedOfferCheck?>(null) }
    var busy by remember { mutableStateOf(false) }
    var withdrawing by remember(l.id) { mutableStateOf(false) }
    var error by remember(l.id) { mutableStateOf<String?>(null) }

    fun input() = FixedOfferInput(FixedOffers.priceOf(price), days, if (l.buyOnly) quantity.filter { it.isDigit() }.toIntOrNull() ?: 0 else 1, picked, watchers)

    /** Does it, saying what went wrong if it did. */
    fun act(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    val offer = brief.offer
    if (offer != null) {
        SentBox(offer, l, zone, w, busy, withdrawing, error, modifier, withdraw = { withdrawing = it }) {
            act {
                actions.withdrawFixedOffer(l.id)
                withdrawing = false
                actions.reload()
            }
        }
    } else if (brief.shown) {
        Column(
            modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp).testTag("fixed-send"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (brief.asks > 0) {
                Text(if (brief.asks == 1) w["askOne"] else MemberWords.fill(w["askMany"], mapOf("n" to "${brief.asks}")), style = T.strong)
            }
            val v = view
            if (v == null) {
                Text(if (l.buyOnly) w["ledeEach"] else w["lede"], style = T.muted)
                PillButton(if (busy) "…" else w["open"], {
                    act {
                        val got = actions.fixedOffer(l.id)
                        if (got != null) {
                            view = got
                            picked = got.bidders.map { it.key }
                            watchers = got.watchers > 0
                            quantity = "${maxOf(got.left, 1)}"
                            price = got.suggested?.let { "${Math.round(it)}" } ?: ""
                        }
                    }
                }, Modifier.fillMaxWidth().testTag("fixed-open"), enabled = !busy)
            } else {
                Text(w["title"], style = T.h, modifier = Modifier.semantics { heading() })
                Text("${if (l.buyOnly) w["ledeEach"] else w["lede"]} ${MemberWords.fill(w["until"], mapOf("day" to FixedOffers.whenLine(v.until, zone)))}", style = T.muted)
                if (!v.can) {
                    Notice(v.problem.orEmpty())
                } else if (v.bidders.isEmpty() && v.watchers == 0) {
                    Text(w["nobody"], style = T.muted)
                } else {
                    Field(if (l.buyOnly) w["priceEach"] else w["price"], price, { price = it; checked = null }, kind = FieldKind.Number)
                    if (l.buyOnly) {
                        Field(w["quantity"], quantity, { quantity = it; checked = null }, hint = MemberWords.fill(w["quantityHint"], mapOf("left" to "${v.left}")), kind = FieldKind.Number)
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(w["days"], style = T.label, modifier = Modifier.semantics { heading() })
                        FixedOffers.days.forEach { d ->
                            RadioRow(FixedOffers.dayLabel(d, w), days == d) {
                                days = d
                                checked = null
                            }
                        }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(w["who"], style = T.label, modifier = Modifier.semantics { heading() })
                        v.bidders.forEachIndexed { i, b ->
                            BidderTick(b.key, MemberWords.fill(if (b.highest) w["bidderHighest"] else w["bidder"], mapOf("top" to Words.money(b.top))), b.key in picked, i) {
                                picked = if (b.key in picked) picked - b.key else picked + b.key
                                checked = null
                            }
                        }
                        if (v.watchers > 0) {
                            CheckRow(if (v.watchers == 1) w["watcherOne"] else MemberWords.fill(w["watcherMany"], mapOf("n" to "${v.watchers}")), watchers) {
                                watchers = !watchers
                                checked = null
                            }
                            Text(w["watchersHint"], style = T.small)
                        }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        w.list("rules").forEach { Text("• $it", style = T.small) }
                    }
                    val c = checked
                    if (c != null) {
                        Column(
                            Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(Shape.field)).padding(14.dp).testTag("fixed-preview"),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(w["preview"], style = T.label.copy(color = C.muted))
                            Text(c.title, style = T.strong)
                            Text(c.body, style = T.body)
                        }
                        PillButton(if (busy) w["sending"] else if (c.to == 1) w["sendOne"] else MemberWords.fill(w["sendMany"], mapOf("n" to "${c.to}")), {
                            act {
                                actions.sendFixedOffer(l.id, input())
                                checked = null
                                view = null
                                actions.reload()
                            }
                        }, Modifier.fillMaxWidth().testTag("fixed-send-btn"), enabled = !busy)
                        PillButton(w["change"], { checked = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                    } else {
                        PillButton(if (busy) w["checking"] else w["check"], {
                            val problem = FixedOffers.priceProblem(price)
                            if (problem != null) error = problem else act { checked = actions.checkFixedOffer(l.id, input()) }
                        }, Modifier.fillMaxWidth().testTag("fixed-check"), enabled = !busy)
                    }
                }
            }
            error?.let { Notice(it) }
        }
    }
}

/** The offer once it's sent: who it went to, at what and until when, how it's going, and withdrawing it while it's open. */
@Composable
private fun SentBox(
    o: FixedOfferDoc, l: MyListing, zone: Zone, w: WordSet, busy: Boolean, withdrawing: Boolean,
    error: String?, modifier: Modifier, withdraw: (Boolean) -> Unit, confirm: () -> Unit,
) {
    val s = FixedOffers.sentLines(o, zone, l.buyOnly, w)
    Column(
        modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp).testTag("fixed-sent"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(w["title"], style = T.title, modifier = Modifier.semantics { heading() })
        Text(s.sent, style = T.body, modifier = Modifier.testTag("fixed-sent-line"))
        Text(s.progress, style = T.muted, modifier = Modifier.testTag("fixed-progress"))
        if (o.status == "open") {
            if (withdrawing) {
                Text(w["withdrawAsk"], style = T.body)
                PillButton(if (busy) "…" else w["withdrawYes"], confirm, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
                PillButton(w["keep"], { withdraw(false) }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
            } else {
                TextLink(w["withdraw"], { withdraw(true) })
            }
        }
        error?.let { Notice(it) }
    }
}

/**
 * One of a closed listing's bidders, to tick: the made-up name its bid history shows them by, blurred (never who they
 * are), and their highest bid. TalkBack hears "Bidder (name hidden)" and the bid.
 */
@Composable
private fun BidderTick(name: String, line: String, on: Boolean, index: Int, toggle: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(value = on, role = Role.Checkbox, onValueChange = { toggle() }).padding(vertical = 4.dp)
            .testTag("fixed-bidder-$index")
            .clearAndSetSemantics {
                contentDescription = "Bidder (name hidden), $line"
                stateDescription = if (on) "Ticked" else "Not ticked"
                role = Role.Checkbox
            },
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(22.dp).background(if (on) C.blue else Color.Transparent, RoundedCornerShape(6.dp)).border(2.dp, if (on) C.blue else C.line, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) { if (on) Glyph(Ico.Check, size = 14.dp, color = Color.White) }
        Text(name, style = T.body, modifier = Modifier.blur(4.dp))
        Text(line, style = T.muted)
    }
}
