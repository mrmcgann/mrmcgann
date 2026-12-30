package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.AlertStep
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.BuyWords
import au.com.tyrebiter.app.data.CombineWith
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.ListingOffers
import au.com.tyrebiter.app.data.MakeOffer
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.MyOfferLines
import au.com.tyrebiter.app.data.OfferSide
import au.com.tyrebiter.app.data.OfferToAnswer
import au.com.tyrebiter.app.data.PriceOffer
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipTo
import au.com.tyrebiter.app.data.WordSet
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.makeOffer
import au.com.tyrebiter.app.data.now
import au.com.tyrebiter.app.data.replyToOffer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** What opens over a listing from its offer box: making one, accepting a counter-offer, what's left before they can, the
 *  new Terms. */
private enum class OfferSheet { Making, Accepting, Gate, Terms }

/** What's asked in the box before it's done: taking their offer back, or saying no to a counter-offer. */
private enum class OfferAsk { TakeBack, Decline }

/** How often a waiting offer is asked about while it's on screen. */
private const val LOOK_EVERY = 30_000L

/**
 * Making an offer on a private seller's open listing that takes them (migration 150), the reference site's way, as the website's
 * OfferBox: how much (each, and how many, from a Buy Now only listing), how they'd get it, as Buy Now asks, and sent once
 * they've ticked that it's a purchase if the seller accepts. Then where their latest is up to: with the seller (they can
 * take it back), a counter-offer to accept or say no to, or how it ended, with another offer while they've some left. An
 * auction says to everyone that it could sell this way before it closes. The rules are the database's (price_offer_make(),
 * price_offer_reply()); the words the website's (shared.json "words.buy.makeOffer"). It draws from the member's side the
 * bid model holds, and calls the API only when a button's pressed or an offer's waiting, so the screenshots never do.
 * Shows nothing on a listing that doesn't take offers.
 */
@Composable
fun OfferBox(listing: Listing, model: BidModel, shared: Shared, nav: Nav, modifier: Modifier = Modifier, reload: () -> Unit = {}) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val clock = LocalNow.current
    val buy = shared.words.buy
    val w = buy.makeOffer
    val id = listing.bundle.lot.id
    val zone = shared.zone(listing.bundle.lot.state)
    /** The listing with its price and bids as they are now. */
    val lot = listing.bundle.lot.now(model.box.live)
    val mine = model.me?.priceOffer
    val offer = mine?.offer
    // open to one from this visitor: what the listing says, then (once it's read) what the database says of this member
    val taking = MakeOffer.takes(lot, clock()) && (model.me == null || mine?.can == true)
    // whether its records are read again first as an offer on it is accepted, which its price paid for (migration 159)
    val checks = shared.words.background
    val check = listing.bundle.background
    var asking by remember(id) { mutableStateOf<OfferAsk?>(null) }
    var sheet by remember(id) { mutableStateOf<OfferSheet?>(null) }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Say?>(null) }
    // how they'd pay: into the seller's account, or (an asking price) the way the two of them agree
    val payNote = if (lot.isAsking) w["arrange"] else BuyLines.buyNowNote(BuyLines.paymentLines(listing.trade.payMethods, listing.trade.payNote, shared.words.pay))

    /** Someone who can't yet is asked for what's missing, or told why. */
    fun stopped(): Boolean {
        msg = null
        when (member.buyStop) {
            null -> return false
            BuyStop.SignIn -> nav.signIn(Route.Listing(id))
            BuyStop.Suspended -> msg = Say(false, buy.bid["suspended"])
            BuyStop.Setup -> sheet = OfferSheet.Gate
            BuyStop.Terms -> sheet = OfferSheet.Terms
        }
        return true
    }

    fun open(which: OfferSheet) {
        if (stopped()) return
        asking = null
        sheet = which
    }

    /** Their side of it, and who they are again (the watchlist it's on now, the counts). */
    suspend fun changed() {
        model.loadMe(member.signedIn)
        member.load()
    }

    /** Whether the other of them has answered: their side of it again, and the listing once it's sold to them. */
    suspend fun look() {
        val was = model.me?.priceOffer?.offer?.status
        model.loadMe(member.signedIn)
        if (was != "accepted" && model.me?.priceOffer?.offer?.status == "accepted") reload()
    }

    /** Their offer taken back, or the counter-offer turned down. */
    fun reply(op: String) {
        if (busy) return
        busy = true
        msg = null
        scope.launch {
            try {
                model.api.replyToOffer(id, op)
                changed()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                msg = Say(false, member.words(x))
                model.loadMe(member.signedIn)
            } finally {
                asking = null
                busy = false
            }
        }
    }

    // an offer waiting on either of them is looked at again while it's on screen, and when they come back to the app
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val still by rememberUpdatedState(!busy && sheet == null)
    val looking by rememberUpdatedState(::look)
    LaunchedEffect(id, offer?.waiting == true) {
        if (offer?.waiting != true) return@LaunchedEffect
        var back = false
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (back && still) looking()
            back = true
            while (true) {
                delay(LOOK_EVERY)
                if (still) looking()
            }
        }
    }

    // a counter-offer's answer, asked for from its alert
    LaunchedEffect(model.asked) {
        val step = model.asked
        if ((step != AlertPress.Accept && step != AlertPress.Decline) || offer?.status != "countered") return@LaunchedEffect
        model.asked = null
        if (step == AlertPress.Accept) open(OfferSheet.Accepting) else asking = OfferAsk.Decline
    }

    val v = mine?.let { MakeOffer.mine(it, zone, w) }
    if (offer != null && v != null) {
        val counter = MakeOffer.money(offer.counter ?: 0.0, offer.quantity)
        OfferPanel(
            v.title, modifier.testTag("my-offer"),
            fill = if (v.act == MyOfferLines.Act.Answer) C.sun else if (offer.status == "accepted") C.mint else C.panel,
        ) {
            Text(v.line, style = T.strong, modifier = Modifier.testTag("my-offer-line"))
            v.until?.let { Text(it, style = T.muted.copy(color = C.ink2)) }
            when (v.act) {
                MyOfferLines.Act.Answer -> if (asking == OfferAsk.Decline) {
                    AskFirst(MemberWords.fill(w["declineAsk"], mapOf("counter" to counter)), w["declineYes"], w["cancel"], busy, { asking = null }) { reply("decline") }
                } else {
                    PillButton(MemberWords.fill(w["accept"], mapOf("counter" to counter)), { open(OfferSheet.Accepting) }, Modifier.fillMaxWidth().testTag("counter-accept"), enabled = !busy)
                    PillButton(w["decline"], { asking = OfferAsk.Decline }, Modifier.fillMaxWidth().testTag("counter-decline"), kind = ButtonKind.White, enabled = !busy)
                }
                MyOfferLines.Act.TakeBack -> if (asking == OfferAsk.TakeBack) {
                    AskFirst(MemberWords.fill(w["takeBackAsk"], mapOf("most" to "${MakeOffer.MOST}")), w["takeBackYes"], w["keep"], busy, { asking = null }) { reply("withdraw") }
                } else {
                    TextLink(w["takeBack"], { if (!busy) asking = OfferAsk.TakeBack }, Modifier.testTag("offer-take-back"))
                }
                null -> {}
            }
            val invoice = offer.invoiceId
            if (offer.status == "accepted" && invoice != null) {
                PillButton(w["seePurchase"], { nav.push(Route.Purchase(invoice)) }, kind = ButtonKind.Dark, height = 44.dp)
            }
            v.again?.let { Text(it, style = T.small.copy(color = C.ink2)) }
            if (mine.can) PillButton(w["again"], { open(OfferSheet.Making) }, Modifier.testTag("make-offer-again"), kind = ButtonKind.White, enabled = !busy, height = 44.dp)
            msg?.let { Notice(it.text, ok = it.ok) }
        }
    } else if (taking) {
        OfferPanel(w["title"], modifier.testTag("make-offer")) {
            Text(w["lead"], style = T.muted)
            if (!lot.isAsking && !lot.isBuyOnly) Text(w["auction"], style = T.muted)
            PillButton(w["open"], { open(OfferSheet.Making) }, Modifier.fillMaxWidth().testTag("make-offer-btn"), kind = ButtonKind.Dark)
            msg?.let { Notice(it.text, ok = it.ok) }
        }
    }

    when (sheet) {
        OfferSheet.Making -> SheetDialog(w["title"], { sheet = null }) {
            MakeOfferForm(
                lot.title, listing.trade.sellerType, MakeOffer.range(lot), if (lot.isBuyOnly) maxOf(lot.left, 1) else 1, payNote,
                // making another while a counter-offer waits answers it, so the step says so
                offer?.takeIf { it.status == "countered" }?.let { MemberWords.fill(w["replaces"], mapOf("counter" to MakeOffer.money(it.counter ?: 0.0, it.quantity))) },
                buy, nav, close = { sheet = null }, choices = listing.bundle.delivery, last = model.me?.shipTo, combine = model.me?.combine, checked = checks.offerLine(check, OfferSide.Buyer),
            ) { amount, quantity, delivery ->
                try {
                    model.api.makeOffer(id, amount, quantity, delivery)
                    sheet = null
                    changed()
                    null
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    if (x is ApiFailure && x.status == 409) {
                        sheet = OfferSheet.Terms
                        null
                    } else {
                        model.loadMe(member.signedIn)
                        member.words(x)
                    }
                }
            }
        }
        OfferSheet.Accepting -> if (offer != null) {
            val total = (offer.counter ?: 0.0) * offer.quantity
            SheetDialog(MemberWords.fill(w["acceptTitle"], mapOf("counter" to Words.money(total))), { sheet = null }) {
                CounterOfferForm(
                    lot.title, listing.trade.sellerType, offer, payNote, buy, nav,
                    checks.offerLine(check, OfferSide.Accept), checks.offer("checking").takeIf { check?.recheck == true }, close = { sheet = null },
                ) {
                    try {
                        val done = model.api.replyToOffer(id, "accept")
                        sheet = null
                        changed()
                        reload()
                        done.invoiceId?.let { nav.push(Route.Purchase(it)) }
                        null
                    } catch (c: CancellationException) {
                        throw c
                    } catch (x: Exception) {
                        when {
                            x is ApiFailure && x.status == 409 -> {
                                sheet = OfferSheet.Terms
                                null
                            }
                            // checking it again turned something up (migration 157), so it isn't sold: why, and the listing as it is now
                            x is ApiFailure && x.code == "background" -> {
                                sheet = null
                                msg = Say(false, x.message)
                                changed()
                                reload()
                                null
                            }
                            else -> {
                                model.loadMe(member.signedIn)
                                member.words(x)
                            }
                        }
                    }
                }
            }
        }
        OfferSheet.Gate -> GateDialog(member.leftToJoin, buy, go = {
            sheet = null
            member.leftToJoin.firstOrNull()?.let { nav.go(Route.Join(it)) }
        }, close = { sheet = null })
        OfferSheet.Terms -> TermsDialog(buy, nav, close = { sheet = null }) {
            try {
                model.api.acceptTerms()
                sheet = null
                msg = Say(true, buy.buyOnly["termsThanks"])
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

/** A soft box with its heading: the offer box, and the seller's. */
@Composable
private fun OfferPanel(title: String, modifier: Modifier, fill: Color = C.panel, content: @Composable () -> Unit) {
    Filled(fill, modifier.fillMaxWidth()) {
        Text(title, style = T.title, modifier = Modifier.semantics { heading() })
        content()
    }
}

/** Asked in the box before it's done, never a pop-up. */
@Composable
private fun AskFirst(question: String, yes: String, no: String, busy: Boolean, cancel: () -> Unit, confirm: () -> Unit) {
    Filled(C.card, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(14.dp)) {
        Text(question, style = T.body)
        PillButton(if (busy) "…" else yes, confirm, Modifier.fillMaxWidth().testTag("offer-reply-yes"), kind = ButtonKind.Dark, enabled = !busy)
        PillButton(no, cancel, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
    }
}

/**
 * An offer's step (the website's): how much, for each and how many from a Buy Now only listing's; how they'd get it, as Buy
 * Now asks; what it comes to and how they'd pay; how long the seller has; their rights; and the tick that it's a purchase
 * if the seller accepts. `start` fills in an amount (the screenshots').
 */
@Composable
fun MakeOfferForm(
    title: String, sellerType: String?,
    /** What it has to be between, as the bidding is now. */
    range: MakeOffer.Range,
    stock: Int, payNote: String, replaces: String?, buy: BuyWords, nav: Nav, close: () -> Unit,
    choices: List<DeliveryChoice> = emptyList(), last: ShipTo? = null, combine: CombineWith? = null, start: String = "",
    /** What happens to its background check if the seller accepts: read again first, or last read when. */
    checked: String? = null,
    /** An error message to show here, or nothing (sent), given how much for each, how many and the way chosen. */
    send: suspend (Double, Int, Map<String, JsonElement>) -> String?,
) {
    val w = buy.makeOffer
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf(start) }
    var quantity by remember { mutableIntStateOf(1) }
    var ack by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf(DeliveryDraft().start(choices, last)) }
    val typed = MakeOffer.amount(text)
    // never more than are left
    LaunchedEffect(stock) { if (quantity > stock) quantity = maxOf(stock, 1) }

    fun go() {
        val problem = MakeOffer.problem(text, range.min, range.max, w) ?: draft.problem(choices, buy.delivery, combine)
        if (problem != null || typed == null) {
            error = problem
            return
        }
        busy = true
        scope.launch {
            try {
                error = send(typed, quantity, draft.body(choices))
            } finally {
                busy = false
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(title, style = T.body.copy(color = C.ink2))
        replaces?.let { Notice(it) }
        MoneyField(w[if (stock > 1) "amountEach" else "amount"], text, { text = it }, Modifier.testTag("offer-price"), hint = MakeOffer.hint(range.min, range.max, w))
        if (stock > 1) HowMany(buy.buyOnly["quantity"], quantity, stock, buy.buyOnly) { quantity = it }
        if (choices.isNotEmpty()) DeliveryPicker(choices, draft, buy.delivery, quantity, combine = combine) { draft = it }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            // what they'd pay, once there's an amount
            typed?.takeIf { it > 0 }?.let { DeliveryTotals(quantity * it, draft.chosen(choices), buy.delivery, quantity, w["pay"]) }
            Text(payNote, style = T.small)
        }
        Text(MemberWords.fill(w["rules"], mapOf("most" to "${MakeOffer.MOST}")), style = T.small)
        checked?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
        Text(linked(listOf(buy.rightsFor(sellerType) + " ", "Your rights ›")) { nav.web("/terms#m-rights") }, style = T.small)
        TickRow(ack, { ack = it }, linked(w.list("ack")) { nav.web("/terms") })
        error?.let { Notice(it) }
        PillButton(
            if (busy) w["sending"] else if (typed != null) MemberWords.fill(w["send"], mapOf("price" to Words.money(typed * quantity))) else w["open"],
            ::go, Modifier.fillMaxWidth().testTag("offer-send"), enabled = !busy && ack,
        )
        PillButton(w["cancel"], close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** Accepting the seller's counter-offer, reviewed first: what it buys, what it comes to with the way they said they'd get
 *  it, how they'd pay, and their rights. */
@Composable
private fun CounterOfferForm(
    title: String, sellerType: String?, offer: PriceOffer, payNote: String, buy: BuyWords, nav: Nav,
    /** What happens to its background check as they accept, and what's said while it's read again (or nothing). */
    checked: String?, checking: String?, close: () -> Unit,
    /** An error message to show here, or nothing (bought). */
    accept: suspend () -> String?,
) {
    val w = buy.makeOffer
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(MemberWords.fill(w["acceptLead"], mapOf("title" to title)), style = T.body.copy(color = C.ink2))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            DeliveryTotals((offer.counter ?: 0.0) * offer.quantity, offer.delivery, buy.delivery, offer.quantity, w["pay"])
            Text(payNote, style = T.small)
        }
        checked?.let { Text(it, style = T.small) }
        Text(linked(listOf(buy.rightsFor(sellerType) + " ", "Your rights ›")) { nav.web("/terms#m-rights") }, style = T.small)
        error?.let { Notice(it) }
        PillButton(if (busy) checking ?: w["accepting"] else w["acceptYes"], {
            busy = true
            scope.launch {
                try {
                    error = accept()
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth().testTag("counter-accept-yes"), enabled = !busy)
        PillButton(w["cancel"], close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** How many, from a listing with several: one fewer, how many now, and one more, up to as many as are left
 *  (`words`: BuyWords.buyOnly). */
@Composable
fun HowMany(label: String, quantity: Int, most: Int, words: WordSet, change: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, style = T.strong, modifier = Modifier.weight(1f))
        Step("−", words["fewer"], quantity > 1) { change(quantity - 1) }
        Text(
            "$quantity", style = T.h.copy(fontSize = 22.sp, textAlign = TextAlign.Center),
            modifier = Modifier.widthIn(min = 44.dp).semantics { contentDescription = "$label $quantity" },
        )
        Step("+", words["more"], quantity < most) { change(quantity + 1) }
    }
}

/** One fewer, or one more: a square button with its words for TalkBack. */
@Composable
private fun Step(glyph: String, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).alpha(if (enabled) 1f else 0.35f).background(C.soft, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Text(glyph, style = T.h.copy(fontSize = 22.sp)) }
}

// ---- the seller's side

/** What's being asked about one of the seller's offers. */
private enum class SellerAsk { Accept, Decline, Counter, Back }

/**
 * The offers on one of a private seller's listings (migration 150), on its own page in My listings, as the website's
 * SellerOffersBox: whether it takes them, changed any time; each waiting offer, with who it's from by their member name and
 * feedback, how much, how they'd get it and until when, accepted, declined or answered with one counter-offer (each asked
 * here first); a counter-offer they can take back; and the earlier ones, with how each ended. Accepting one is a sale. The
 * calls go through [MineActions], so the screenshots never make them; the rules are the database's (price_offer_answer()),
 * the words the website's (shared.json "words.mine.offers").
 */
@Composable
fun SellerOffersBox(
    l: MyListing, offers: ListingOffers, shared: Shared, nav: Nav, actions: MineActions, modifier: Modifier = Modifier,
    /** An offer's answer asked for from its alert (migration 174): asked here once, and [taken]. */
    asked: AlertStep? = null, taken: () -> Unit = {},
) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.mine.offers
    val zone = shared.zone(l.state)
    // how many are left of a Buy Now only listing (one for anything else): accepting some leaves the rest listed
    val left = if (l.buyOnly) l.left else 1
    // whether its records are read again first as an offer on it is accepted, which its price paid for (migration 159)
    val checks = shared.words.background
    val check = l.background?.check
    var step by remember(l.id) { mutableStateOf<Pair<Long, SellerAsk>?>(null) }
    var amount by remember(l.id) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    /** What went wrong, by the offer it was about (0: whether the listing takes them). */
    var problem by remember(l.id) { mutableStateOf<Pair<Long, String>?>(null) }
    var earlier by remember(l.id) { mutableStateOf(false) }

    /** Does it, then reads the listing again either way: a refusal usually means the offer has moved on. */
    fun act(id: Long, work: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                try {
                    work()
                    step = null
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    problem = id to member.words(x)
                }
                actions.reload()
            } finally {
                busy = false
            }
        }
    }

    fun start(o: PriceOffer, what: SellerAsk) {
        problem = null
        amount = ""
        step = o.id to what
    }

    // the offer an alert's button was for, with that answer asked: nothing when it's been answered or has run out since
    LaunchedEffect(asked) {
        val step = asked ?: return@LaunchedEffect
        taken()
        val o = offers.open.firstOrNull { it.id == step.offer && it.status == "open" } ?: return@LaunchedEffect
        when (step.press) {
            AlertPress.Accept -> start(o, SellerAsk.Accept)
            AlertPress.Decline -> start(o, SellerAsk.Decline)
            AlertPress.Counter -> if (offers.max == null || offers.max > o.amount) start(o, SellerAsk.Counter)
            else -> Unit
        }
    }

    OfferPanel(if (offers.open.isEmpty()) w["title"] else "${w["title"]} (${offers.open.size})", modifier.testTag("seller-offers")) {
        if (offers.can) {
            val now = MakeOffer.nowLine(offers.on, offers.problem, w)
            Text(if (offers.on) now else "$now ${if (offers.open.isEmpty()) w["takeHint"] else w["offNote"]}", style = T.muted)
            TextLink(w[if (offers.on) "turnOff" else "turnOn"], { act(0) { actions.takeOffers(l.id, !offers.on) } }, Modifier.testTag("offers-switch"))
        }
        if (offers.open.isEmpty() && offers.on && offers.can) Text(w["none"], style = T.muted)
        offers.open.forEach { o ->
            val v = MakeOffer.seller(o, zone, w)
            val name = o.from?.takeIf { it.isNotEmpty() }
            Filled(C.card, Modifier.fillMaxWidth().testTag("offer-${o.id}"), round = 18.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
                Text(v.price, style = T.h.copy(fontSize = 22.sp, letterSpacing = (-0.5).sp))
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = if (name != null) C.blue else C.ink, fontWeight = FontWeight.Bold)) { append(v.who) }
                        withStyle(SpanStyle(color = C.muted)) { append(" · ${v.feedback}") }
                    },
                    style = T.body,
                    modifier = if (name != null) Modifier.clickable(role = Role.Button) { nav.push(Route.Member(name)) } else Modifier,
                )
                Text(v.how, style = T.muted)
                Text(v.until, style = T.muted.copy(color = C.ink2))
                val asked = step?.takeIf { it.first == o.id }?.second
                when {
                    asked == SellerAsk.Counter -> {
                        MoneyField(
                            w[if (o.quantity > 1) "counterLabelEach" else "counterLabel"], amount, { amount = it }, Modifier.testTag("counter-amount"),
                            hint = MakeOffer.counterHint(o.amount, offers.max, w),
                        )
                        PillButton(if (busy) w["counterSending"] else w["counterSend"], {
                            val wrong = MakeOffer.counterProblem(amount, o.amount, offers.max, w)
                            if (wrong != null) problem = o.id to wrong else act(o.id) { actions.answerOffer(o.id, "counter", MakeOffer.amount(amount)) }
                        }, Modifier.fillMaxWidth().testTag("counter-send"), kind = ButtonKind.Dark, enabled = !busy)
                        PillButton(w["cancel"], { step = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
                    }
                    asked != null -> {
                        val question = when (asked) {
                            SellerAsk.Accept -> MakeOffer.acceptAsk(o, left, w)
                            SellerAsk.Decline -> MemberWords.fill(w["declineAsk"], mapOf("price" to v.price))
                            else -> MemberWords.fill(w["takeBackAsk"], mapOf("counter" to MakeOffer.money(o.counter ?: 0.0, o.quantity)))
                        }
                        Text(question, style = T.body)
                        if (asked == SellerAsk.Accept) checks.offerLine(check, OfferSide.Seller)?.let { Text(it, style = T.muted) }
                        PillButton(
                            when (asked) {
                                SellerAsk.Accept -> if (!busy) w["acceptYes"] else if (check?.recheck == true) checks.offer("checking") else w["accepting"]
                                SellerAsk.Decline -> w["declineYes"]
                                else -> w["takeBackYes"]
                            },
                            { act(o.id) { actions.answerOffer(o.id, when (asked) { SellerAsk.Accept -> "accept"; SellerAsk.Decline -> "decline"; else -> "take-back" }, null) } },
                            Modifier.fillMaxWidth().testTag("offer-yes"), kind = if (asked == SellerAsk.Accept) ButtonKind.Blue else ButtonKind.Dark, enabled = !busy,
                        )
                        PillButton(w[if (asked == SellerAsk.Accept) "cancel" else "keep"], { step = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
                    }
                    o.status == "open" -> {
                        // one under the other: side by side, "Counter-offer" doesn't fit on a phone
                        PillButton(w["accept"], { start(o, SellerAsk.Accept) }, Modifier.fillMaxWidth().testTag("offer-accept"), enabled = !busy, height = 48.dp)
                        // whether there's a whole dollar between their offer and the listing's price for a counter-offer
                        if (offers.max == null || offers.max > o.amount) {
                            PillButton(w["counter"], { start(o, SellerAsk.Counter) }, Modifier.fillMaxWidth().testTag("offer-counter"), kind = ButtonKind.Soft, enabled = !busy, height = 48.dp)
                        }
                        PillButton(w["decline"], { start(o, SellerAsk.Decline) }, Modifier.fillMaxWidth().testTag("offer-decline"), kind = ButtonKind.Soft, enabled = !busy, height = 48.dp)
                    }
                    else -> TextLink(w["takeBack"], { if (!busy) start(o, SellerAsk.Back) }, Modifier.testTag("counter-back"))
                }
                problem?.takeIf { it.first == o.id }?.let { Notice(it.second) }
            }
        }
        if (offers.earlier.isNotEmpty()) {
            TextLink("${w["earlier"]} (${offers.earlier.size})", { earlier = !earlier }, Modifier.testTag("offers-earlier").semantics { stateDescription = if (earlier) "Shown" else "Hidden" })
            if (earlier) offers.earlier.forEach { Text(MakeOffer.earlierLine(it, zone, w), style = T.muted) }
        }
        // said for the whole listing: its switch, or an offer that's closed since (checked again as it was accepted, say)
        problem?.takeIf { p -> offers.open.none { it.id == p.first } }?.let { Notice(it.second, Modifier.testTag("offers-problem")) }
    }
}

/** Every offer waiting on the seller, on My listings (the website's "Offers to answer"): the one that runs out soonest
 *  first, each opening its listing's page, where it's answered. */
@Composable
fun OffersToAnswerBox(items: List<OfferToAnswer>, shared: Shared, open: (Long) -> Unit) {
    val w = shared.words.mine.offers
    Filled(C.panel, Modifier.fillMaxWidth().testTag("offers-to-answer"), round = 22.dp, pad = PaddingValues(16.dp)) {
        Text("${w["toAnswer"]} (${items.size})", style = T.title, modifier = Modifier.semantics { heading() })
        Text(w["toAnswerLead"], style = T.small)
        items.forEach { t ->
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button) { open(t.lot) }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(t.title, style = T.strong)
                    Text(t.line, style = T.small.copy(color = C.ink))
                }
                Glyph(Ico.Chevron, size = 14.dp, color = C.muted)
            }
        }
    }
}
