package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BidAnswer
import au.com.tyrebiter.app.data.BidBox
import au.com.tyrebiter.app.data.BidDraft
import au.com.tyrebiter.app.data.BidRow
import au.com.tyrebiter.app.data.BidSide
import au.com.tyrebiter.app.data.Bidding
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.BuyWords
import au.com.tyrebiter.app.data.CombineWith
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.Followed
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.LivePrices
import au.com.tyrebiter.app.data.LiveRules
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.LotMe
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.ServerClock
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipTo
import au.com.tyrebiter.app.data.SteadyWords
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import java.time.Duration
import java.time.Instant
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** A line under the bid box: done (green) or a problem (red). */
data class Say(val ok: Boolean, val text: String)

/** What opens over a listing while bidding: confirming a bid, Buy Now, what's left before bidding, the new Terms. */
sealed interface BidSheet {
    data object Confirm : BidSheet
    data class BuyNow(val price: Double) : BidSheet
    data object Gate : BidSheet
    data object Terms : BidSheet
}

/**
 * A listing's bidding, as it is now (the website's bid panel): told of each bid as it's made ([LivePrices]), never from an older
 * copy, and closed on the second by our clock ([clock]); the member's own side of it; the bids.
 * Nothing here calls the API until it's asked to (the screen runs it; a screenshot only draws it).
 */
class BidModel(
    val api: TyrebiterApi, listing: Listing,
    /** The step an alert's button asked for (migration 174), held till the price and their side of it have been read. */
    private var wanted: AlertPress? = null,
    private val clock: () -> Instant,
) {
    val lotId = listing.bundle.lot.id
    private val method = listing.bundle.lot.method
    var box by mutableStateOf(BidBox(LiveState.of(listing.bundle.lot, listing.trade), listing.bundle.lot.startPrice ?: 0.0))
        private set
    var history by mutableStateOf(listing.bundle.history)
        private set
    /** The member's own side of it (null: signed out, or not asked yet). */
    var me by mutableStateOf<LotMe?>(null)
    /** Not open any more: closed, or past its close by our clock. */
    var ended by mutableStateOf(box.ended(clock()))
        private set
    /** Goes up each time the price moves, to light it up. */
    var moves by mutableIntStateOf(0)
        private set
    /** What TalkBack says as bids come in. */
    var said by mutableStateOf("")
        private set
    /** The amount they're putting in, and whether it's an auto-bid (migration 154). */
    var draft by mutableStateOf(BidDraft())
    var offerAmount by mutableStateOf("")
    var msg by mutableStateOf<Say?>(null)
    var busy by mutableStateOf(false)
    var sheet by mutableStateOf<BidSheet?>(null)
    var withdrawing by mutableStateOf(false)
    var offerAsk by mutableStateOf(false)
    /** The made-up name their own bids go by on it: from their side of it, or from their own bid's answer. */
    var mask by mutableStateOf<String?>(null)
        private set
    /** The most the member's bid (or will: an auto-bid): from their side of it, then from their own bids. */
    var myMax by mutableStateOf<Double?>(null)
    var myAuto by mutableStateOf(false)
    /** That step, once it can be asked, of the box it's in (which takes it). */
    var asked by mutableStateOf<AlertPress?>(null)
    /** The most of theirs seen that this screen didn't place. */
    private var elsewhere = 0.0
    private var saidAt: TimeMark? = null

    init { suggestOffer() }

    /** The step an alert's button is for, once everything it goes by is current: a bid's checked at the price now. The box
     *  it's in takes it there and then, or nobody does (it's closed since, or they're in front again). */
    suspend fun ask() {
        val step = wanted ?: return
        wanted = null
        sync()
        asked = step
        delay(1_000)
        asked = null
    }

    /** The auction as it is now, with this member's side of it. */
    val side: BidSide get() = box.side(leading, myMax, myAuto)
    /** Whether they're in front, and whether it went to them. */
    val leading: Boolean get() = box.leading(mask)
    val mine: Boolean get() = box.mine(mask, me?.invoiceId)

    /** Their side of it: as it was read, or as drawn for a member who's bid (the screenshots). */
    fun show(me: LotMe?) {
        this.me = me
        mask = me?.mask ?: mask
        myMax = me?.myMax
        myAuto = me?.myAuto ?: false
        suggestOffer()
    }

    /** Which unanswered bid is being looked for, by its turn. */
    private var looking = 0

    /** A bid nobody answered: their side of the listing is asked for until it comes, and says whether it's in. */
    suspend fun find(max: Double, words: SteadyWords) {
        val mine = ++looking
        val state = api.sideWhenItComes(lotId) ?: return
        if (mine != looking) return
        val isIn = state.myMax == max
        me = state
        mask = state.mask ?: mask
        myMax = state.myMax
        myAuto = state.myAuto
        if (isIn) draft = BidDraft()
        msg = Say(isIn, if (isIn) words.bidIn else words.bidOut)
        sync()
    }

    /** They're on to another one, so the last one's end isn't said over it. */
    fun stopLooking() { looking++ }

    /** The listing read again (it closed, or changed): its parts, never from an older copy. */
    fun seed(listing: Listing) {
        box = box.apply(LiveState.of(listing.bundle.lot, listing.trade))
        if (listing.bundle.history.isNotEmpty() && listing.bundle.lot.rev >= box.live.rev) history = listing.bundle.history
        check()
        suggestOffer()
    }

    /** An offer (once it closes below its reserve) starts a step above their last, or the bid. */
    private fun suggestOffer() {
        if (offerAmount.isEmpty()) {
            val base = me?.lastOffer?.amount ?: box.live.currentBid
            offerAmount = MemberWords.plain(base + BuyLines.bidIncrement(base))
        }
    }

    /** While it's looked at: told of each bid as it's made, and closed on the second it closes. Until it's cancelled. [spoken]:
     *  what TalkBack says of a bid (the screen has the words). */
    suspend fun run(prices: LivePrices?, spoken: () -> String = { "" }): Unit = coroutineScope {
        launch { keepTime() }
        var saying: Job? = null
        prices?.follow(
            own = true, bids = true,
            lots = { listOf(Followed(lotId, box.live.rev, box.live.status, method, box.endsAt)) },
            news = { docs ->
                for (d in docs) {
                    val had = box.live.bidCount
                    if (!heard(d)) continue
                    // they've bid from somewhere else (their phone, with this open on their tablet): their side of it is asked for
                    // again, once
                    val top = LiveRules.theirs(d.bids, mask)
                    if (!busy && top > maxOf(myMax ?: 0.0, elsewhere)) {
                        elsewhere = top
                        launch { loadMe(true) }
                    }
                    if (d.status == "live" && d.bidCount != had) {
                        saying?.cancel()
                        saying = launch { say(spoken) }
                    }
                }
            },
        )
    }

    /** Looked at each second (a late bid moves its close), and exactly as it closes. */
    private suspend fun keepTime() {
        while (true) {
            check()
            val left = box.endsAt?.let { Duration.between(clock(), it) }?.takeIf { it > Duration.ZERO }
            delay(left?.let { minOf(it.toMillis() + 1, 1_000) } ?: 1_000)
        }
    }

    private fun check() {
        ended = box.ended(clock())
    }

    /** News of it: never a copy from before the one shown, which would take the price back, or who leads. */
    private fun heard(next: LiveState): Boolean {
        if ((next.id != lotId && next.id != 0L) || box.older(next)) return false
        val was = box.live
        box = box.apply(next)
        check()
        if (next.currentBid != was.currentBid) moves++
        next.bids?.let { history = LiveRules.bidsNow(it, history) }
        return true
    }

    /** The price as it is now, for who can't see it move: soon, and not over itself. */
    private suspend fun say(spoken: () -> String) {
        delay(maxOf(300, 10_000 - (saidAt?.elapsedNow()?.inWholeMilliseconds ?: 10_000)))
        if (ended) return
        saidAt = TimeSource.Monotonic.markNow()
        said = spoken()
        // it's been said: not there to be come across later, once it isn't so any more
        delay(5_000)
        said = ""
    }

    /** The listing as it is now, asked for: before a step that goes by its price, or after it's been refused. */
    suspend fun sync() {
        try {
            heard(api.live(lotId))
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            // as it was
        }
    }

    /** The member's own side of it: their bid or auto-bid, watch, questions and purchase (signed in only). */
    suspend fun loadMe(signedIn: Boolean) {
        if (!signedIn) {
            me = null
            mask = null
            myMax = null
            myAuto = false
            return
        }
        try {
            show(api.lotState(lotId))
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            // offline for a moment: the page works without it
        }
    }

    /** A bid went in: the listing exactly as it left it, and who leads, straight away. */
    fun placed(answer: BidAnswer, max: Double, auto: Boolean) {
        myMax = max
        myAuto = auto
        mask = answer.mask ?: mask
        answer.live?.let { heard(it) }
        draft = BidDraft()
    }

    /** Their bid came off: the listing as that left it. */
    fun withdrawn(live: LiveState?) {
        myMax = null
        myAuto = false
        elsewhere = 0.0
        live?.let { heard(it) }
        withdrawing = false
    }

    companion object {
        fun digits(s: String): Double = BidDraft.digits(s)
    }
}

/**
 * The bid box: the reserve, the price and time left, a bid or an auto-bid reviewed before it's placed (and withdrawn until
 * the close), Buy Now, offers once it closes below the reserve, and what happened once it's closed.
 * The rules are the database's; the words the website's. No buyer fees: the buyer pays the seller directly.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BidPanel(listing: Listing, model: BidModel, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val lot = listing.bundle.lot
    val buy = shared.words.buy
    val v = model.box.live
    val words = remember(buy) { Bidding(buy.bidding) }
    val side = model.side
    val auto = model.draft.auto(side)
    val payList = BuyLines.paymentLines(listing.trade.payMethods, listing.trade.payNote, shared.words.pay)
    var watchError by remember { mutableStateOf<String?>(null) }

    /** Signed out, not set up, suspended or the Terms have changed: say so (or send them to sign in) and stop. */
    fun needsSetup(): Boolean {
        when (member.buyStop) {
            null -> return false
            BuyStop.SignIn -> nav.signIn(Route.Listing(lot.id))
            BuyStop.Suspended -> model.msg = Say(false, buy.bid["suspended"])
            BuyStop.Setup -> model.sheet = BidSheet.Gate
            BuyStop.Terms -> model.sheet = BidSheet.Terms
        }
        return true
    }

    /** They bid, bought or accepted the Terms: their side read again, and who they are (the watched hearts, the steps). */
    suspend fun changed() {
        model.loadMe(member.signedIn)
        member.load()
    }

    fun review() {
        model.msg = null
        if (needsSetup()) return
        if (model.me?.isSeller == true) {
            model.msg = Say(false, buy.bid["own"])
            return
        }
        val now = model.side
        words.problem(now, model.draft.typed(now), model.draft.auto(now))?.let {
            model.msg = Say(false, it)
            return
        }
        model.draft = model.draft.hold(now)
        model.sheet = BidSheet.Confirm
    }

    /** Back from confirming a bid, to change the amount. */
    fun unconfirm() {
        model.sheet = null
        model.draft = model.draft.back(model.side)
    }

    suspend fun place() {
        val now = model.side
        val max = model.draft.typed(now)
        val isAuto = model.draft.auto(now)
        model.stopLooking()
        model.busy = true
        try {
            val answer = model.api.bid(lot.id, max, isAuto)
            model.sheet = null
            model.placed(answer, max, isAuto)
            val (ok, text) = words.done(answer, max, isAuto)
            model.msg = Say(ok, text)
            changed()
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            unconfirm()
            if (x is ApiFailure && x.terms) {
                model.sheet = BidSheet.Terms
            } else {
                model.msg = Say(false, member.words(x))
                // never answered: their side of it says whether it's in, once it comes
                if (x is ApiFailure && x.unanswered) scope.launch { model.find(max, shared.words.steady) }
                model.sync()
            }
        } finally {
            model.busy = false
        }
    }

    fun withdraw() {
        model.busy = true
        model.msg = null
        scope.launch {
            try {
                model.withdrawn(model.api.withdrawBid(lot.id))
                model.msg = Say(true, buy.bid["withdrawn"])
                changed()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                model.msg = Say(false, member.words(x))
            } finally {
                model.busy = false
            }
        }
    }

    fun openBuy() {
        model.msg = null
        if (needsSetup()) return
        if (model.me?.isSeller == true) {
            model.msg = Say(false, buy.bid["own"])
            return
        }
        model.box.buyNow?.let { model.sheet = BidSheet.BuyNow(it) }
    }

    fun sendOffer() {
        model.msg = null
        if (needsSetup()) return
        val amount = BidModel.digits(model.offerAmount)
        if (amount <= 0) {
            model.msg = Say(false, "Enter an amount.")
            return
        }
        if (!model.offerAsk) {
            model.offerAsk = true
            return
        }
        model.busy = true
        scope.launch {
            try {
                model.api.offer(lot.id, amount)
                model.offerAsk = false
                model.msg = Say(true, buy.offer["sent"])
                changed()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                model.msg = Say(false, member.words(x))
            } finally {
                model.busy = false
            }
        }
    }

    // as bids come in, an amount they've passed gives way to the next one (never while they're confirming it)
    LaunchedEffect(side) { model.draft = model.draft.keep(side) }
    // "Bid again" on an alert: their next bid, to check, while there's one to make
    LaunchedEffect(model.asked) {
        if (model.asked != AlertPress.Bid) return@LaunchedEffect
        model.asked = null
        if (!model.ended && !side.leading) review()
    }

    Column(
        modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when {
                !lot.hasReserve -> Tag("No reserve", C.panel)
                v.reserveMet -> Tag("Reserve met · will sell", C.mint)
                v.reserveNear -> Tag("Next bid meets reserve", C.lime)
                else -> Tag("Reserve not met", C.sun)
            }
            if (!model.ended) {
                words.tag(side)?.let { if (side.leading) Tag(it, C.mint) else Tag(it, C.berry, ink = Color.White) }
            }
        }
        if (lot.hasReserve && !v.reserveMet && !model.ended) Text(buy.reserveNote, style = T.small)

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            // sold by an offer (migration 150): what it sold for stays between them, so there's no price to show
            if (v.status != "sold" || model.box.shownPrice > 0) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(buy.bid[if (v.status == "sold") "soldFor" else if (v.bidCount > 0) "current" else "start"], style = T.small)
                    LitUp(model.moves) {
                        Text(Words.money(model.box.shownPrice), style = T.d2.copy(fontSize = 34.sp))
                        // and for who can't see it move
                        Box(Modifier.matchParentSize().semantics { liveRegion = LiveRegionMode.Polite; contentDescription = model.said })
                    }
                }
            }
            if (v.status != "sold") {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Bids", style = T.small)
                    Text("${v.bidCount}", style = T.d2.copy(fontSize = 34.sp))
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            // how many bids is beside the price until it sells, so it's said here only once it has
            if (v.status == "sold") Text("${v.bidCount} ${if (v.bidCount == 1) "bid" else "bids"}", style = T.small)
            if (!model.ended && v.endsAt != null) {
                Text(Words.closesLine(v.endsAt, shared.zone(lot.state)), style = T.strong)
                Text(rememberCountdownTo(model.box.endsAt), style = T.strong.copy(color = C.urgent))
            }
            if (model.ended) Text("Closed", style = T.strong)
        }

        if (!model.ended) {
            model.box.buyNow?.let { bn ->
                OnBright {
                    Row(
                        Modifier.fillMaxWidth().background(C.lime, RoundedCornerShape(18.dp)).padding(horizontal = 18.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(buy.buyNow["label"], style = T.label)
                            Text(Words.money(bn), style = T.h.copy(fontSize = 26.sp, letterSpacing = (-0.8).sp))
                        }
                        PillButton(buy.bid["buyNow"], ::openBuy, kind = ButtonKind.Blue, height = 48.dp)
                    }
                }
            }
            BidAmount(model.draft, side, words) { model.draft = it }
            model.msg?.let { Notice(it.text, ok = it.ok) }
            PillButton(words.button(side, auto), ::review, Modifier.fillMaxWidth(), enabled = !model.busy, height = 60.dp)
            if (model.myMax != null) {
                if (model.withdrawing) {
                    Filled(C.panel, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(14.dp)) {
                        Text(buy.bid["withdrawAsk"], style = T.muted.copy(color = C.ink))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            PillButton("Withdraw it", ::withdraw, kind = ButtonKind.Danger, enabled = !model.busy, height = 42.dp)
                            PillButton("Keep it", { model.withdrawing = false }, kind = ButtonKind.White, height = 42.dp)
                        }
                    }
                } else {
                    TextLink("Withdraw my bid", { if (!model.busy) model.withdrawing = true })
                }
            }
            Text(BuyLines.bidUntilClose(lot.hasReserve), style = T.small)
            HorizontalDivider(color = C.line)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    // what winning costs, worded as the confirming step words it (the amount said once, beside it)
                    Text(words.words[if (auto) "payAuto" else "pay"], style = T.strong, modifier = Modifier.weight(1f))
                    Text(Words.money(model.draft.typed(side).takeIf { it > 0 } ?: side.next), style = T.price)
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
            ClosedBox(listing, model, buy, nav, ::sendOffer)
        }

        val watching = lot.id in member.watched
        PillButton(buy.lot[if (watching) "watching" else "watch"], {
            if (!member.signedIn) nav.signIn(Route.Listing(lot.id)) else scope.launch { watchError = member.toggleWatch(lot.id) }
        }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = if (watching) Ico.HeartOn else Ico.Heart)
        watchError?.let { Notice(it) }
        if (!member.signedIn) Text(shared.words.authFree, style = T.small)
    }

    when (val s = model.sheet) {
        BidSheet.Confirm -> ConfirmBidDialog(lot.title, listing.trade.sellerType, side, model.draft.typed(side), auto, buy, nav, busy = model.busy,
            place = { scope.launch { place() } }, makeAuto = { model.draft = model.draft.pick(true) }, close = ::unconfirm)
        is BidSheet.BuyNow -> BuyNowDialog(
            lot.title, listing.trade.sellerType, s.price, payList, buy, nav, close = { model.sheet = null },
            choices = listing.bundle.delivery, last = model.me?.shipTo, combine = model.me?.combine,
        ) { delivery ->
            try {
                val id = model.api.buyNow(lot.id, delivery = delivery)
                model.sheet = null
                changed()
                nav.push(Route.Purchase(id))
                null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                if (x is ApiFailure && x.terms) {
                    model.sheet = BidSheet.Terms
                    null
                } else {
                    member.words(x)
                }
            }
        }
        BidSheet.Gate -> GateDialog(member.leftToJoin, buy, go = {
            model.sheet = null
            member.leftToJoin.firstOrNull()?.let { nav.go(Route.Join(it)) }
        }, close = { model.sheet = null })
        BidSheet.Terms -> TermsDialog(buy, nav, close = { model.sheet = null }) {
            try {
                model.api.acceptTerms()
                model.sheet = null
                model.msg = Say(true, buy.bid["termsThanks"])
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

/** What the bid box says once it's closed: sold, with the seller, offers, passed in, withdrawn, or the result coming. */
@Composable
private fun ClosedBox(listing: Listing, model: BidModel, buy: BuyWords, nav: Nav, sendOffer: () -> Unit) {
    val v = model.box.live
    val closed = buy.closed
    when (v.status) {
        "sold" -> {
            val mine = model.mine
            SoftBox(if (mine) C.mint else C.panel) {
                Text(BuyLines.soldLine(mine, v.soldPrice), style = T.strong)
                model.me?.invoiceId?.takeIf { mine }?.let { invoice ->
                    PillButton(buy.seePurchase, { nav.go(Route.Purchase(invoice)) }, kind = ButtonKind.Blue, height = 48.dp)
                }
            }
        }
        "referred" -> {
            val leading = model.leading
            SoftBox(C.sun) {
                Text(if (leading) closed["referredMine"] else closed["referred"], style = T.strong)
                Text(BuyLines.referredLine(leading, v.currentBid, v.decisionBy), style = T.muted.copy(color = C.ink))
            }
        }
        "offers" -> SoftBox(C.panel) {
            Text(buy.offer["title"], style = T.strong)
            Text(BuyLines.offerLine(v.decisionBy), style = T.muted)
            model.me?.lastOffer?.let { Text(BuyLines.offerLast(it.amount, it.status), style = T.strong) }
            MoneyField("Offer amount", model.offerAmount, { model.offerAmount = it }, hint = buy.rightsFor(listing.trade.sellerType))
            if (model.offerAsk) {
                Text(BuyLines.offerAsk(BidModel.digits(model.offerAmount)), style = T.muted.copy(color = C.ink))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton(if (model.busy) "Sending…" else buy.offer["send"], sendOffer, enabled = !model.busy, height = 42.dp)
                    PillButton("Change it", { model.offerAsk = false }, kind = ButtonKind.White, height = 42.dp)
                }
            } else {
                PillButton(buy.offer["send"], sendOffer, Modifier.fillMaxWidth(), enabled = !model.busy)
            }
            model.msg?.let { Notice(it.text, ok = it.ok) }
        }
        "passed" -> SoftBox(if (listing.bundle.relist != null) C.sun else C.panel) {
            Text(closed["passed"], style = T.strong)
            Text(if (v.bidCount > 0) closed["passedBids"] else closed["passedNone"], style = T.muted.copy(color = C.ink2))
            listing.bundle.relist?.let { next ->
                Text(closed["relisted"], style = T.strong)
                PillButton(closed["seeNew"], { nav.go(Route.Listing(next.id)) }, kind = ButtonKind.Blue, height = 48.dp)
            }
        }
        "cancelled" -> SoftBox(C.panel) { TwoLines(closed.list("withdrawn")) }
        "live" -> SoftBox(C.panel) { TwoLines(closed.list("working")) }
        else -> SoftBox(C.panel) { TwoLines(closed.list("ended")) }
    }
}

@Composable
private fun TwoLines(lines: List<String>) {
    Text(lines.getOrElse(0) { "" }, style = T.strong)
    Text(lines.getOrElse(1) { "" }, style = T.muted)
}

@Composable
private fun SoftBox(fill: Color, content: @Composable () -> Unit) {
    Filled(fill, Modifier.fillMaxWidth()) { content() }
}

/** The bids so far: made-up names, blurred (never who they are), the amount and when, on this phone's clock. */
@Composable
fun BidHistory(rows: List<BidRow>, shared: Shared, modifier: Modifier = Modifier) {
    val words = shared.words.buy.bid
    val zone = LocalZone.current
    val now = LocalNow.current()
    Filled(C.panel, modifier.fillMaxWidth()) {
        Text("Bid history", style = T.title, modifier = Modifier.semantics { heading() })
        if (rows.isEmpty()) Text(words["noBids"], style = T.muted)
        rows.forEach { row ->
            Column {
                BidLine(row.bidder, row.isAuto, row.amount, BuyLines.bidWhen(row.createdAt, zone, now), Modifier.padding(vertical = 4.dp))
                HorizontalDivider(color = C.line)
            }
        }
        Text(words["history"], style = T.small)
    }
}

/** One bid: a made-up name, blurred (never who they are), how much, and when. The amount and the time have their room first. */
@Composable
fun BidLine(bidder: String, auto: Boolean, amount: Double, time: String, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.weight(1f).clearAndSetSemantics { contentDescription = if (auto) "Bidder (name hidden), auto" else "Bidder (name hidden)" },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(bidder, style = T.muted.copy(color = C.ink), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false).blur(4.dp))
            if (auto) Text("· auto", style = T.small)
        }
        Text(Words.money(amount), style = T.strong)
        Text(time, style = T.small, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 100.dp))
    }
}

/** The time left to a moment by our clock (the listing's close), in words as the listing counts it down: "6 days, 3 hours,
 *  0 minutes". */
@Composable
fun rememberCountdownTo(end: Instant?): String {
    val now = LocalNow.current
    var text by remember(end) { mutableStateOf(end?.let { Words.timeLeft(java.time.Duration.between(now(), it)) } ?: "–") }
    androidx.compose.runtime.LaunchedEffect(end, now) {
        while (true) {
            text = end?.let { Words.timeLeft(java.time.Duration.between(now(), it)) } ?: "–"
            delay(ServerClock.untilNext(now()))
        }
    }
    return text
}

/** A dollar amount: whole dollars, with the number pad. */
@Composable
fun MoneyField(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier, hint: String? = null) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = T.label)
        TextField(
            value = value, onValueChange = onChange, singleLine = true,
            prefix = { Text("$", style = T.h.copy(fontSize = 20.sp, color = C.muted)) },
            textStyle = T.h.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            shape = RoundedCornerShape(Shape.field),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = C.soft, unfocusedContainerColor = C.soft,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).semantics { contentDescription = label },
        )
        if (!hint.isNullOrEmpty()) Text(hint, style = T.small)
    }
}

/** A tick box with its words (a link in them opens the website's page in the browser). */
@Composable
fun TickRow(on: Boolean, onChange: (Boolean) -> Unit, text: androidx.compose.ui.text.AnnotatedString, fill: Color = C.soft, ink: Color = C.ink) {
    Row(
        Modifier.fillMaxWidth().background(fill, RoundedCornerShape(16.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        // the tick's space to press is wider than its box, so it's the gap to the words too
        Box(
            Modifier.size(44.dp).clickable(role = Role.Checkbox) { onChange(!on) }
                .semantics {
                    contentDescription = text.text
                    toggleableState = ToggleableState(on)
                    stateDescription = if (on) "Ticked" else "Not ticked"
                },
            contentAlignment = Alignment.TopStart,
        ) {
            Box(
                Modifier.size(24.dp).background(if (on) C.blueFill else C.card, RoundedCornerShape(6.dp))
                    .border(1.5.dp, if (on) C.blueFill else C.muted, RoundedCornerShape(6.dp)),
                contentAlignment = Alignment.Center,
            ) { if (on) Glyph(Ico.Check, size = 14.dp, color = Color.White) }
        }
        Text(text, style = T.muted.copy(color = ink), modifier = Modifier.weight(1f))
    }
}

/** Words with a link in the middle ("…under the ", "terms", "."), the link to a page on the website, in its browser. */
@Composable
@ReadOnlyComposable
fun linked(parts: List<String>, open: () -> Unit): androidx.compose.ui.text.AnnotatedString = buildAnnotatedString {
    append(parts.getOrElse(0) { "" })
    if (parts.size > 1) {
        withLink(LinkAnnotation.Clickable("web", TextLinkStyles(SpanStyle(color = C.blue, fontWeight = FontWeight.Bold))) { open() }) { append(parts[1]) }
    }
    if (parts.size > 2) append(parts.drop(2).joinToString(""))
}

/** A dialog, its greys a step lighter than the page it's over at night ([Raised]). [wide]: as wide as the screen lets it be. */
@Composable
fun RaisedDialog(close: () -> Unit, wide: Boolean = false, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = !wide)) { Raised(content) }
}

/** A dialog over the whole screen on a phone (the filters, searching with a photo), and a sheet in the middle of a wide window. */
@Composable
fun ScreenDialog(close: () -> Unit, content: @Composable () -> Unit) {
    val sheet = LocalAppWindow.current.side
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        if (sheet) Raised { Box(Modifier.padding(vertical = 24.dp).width(Layouts.sheet).clip(RoundedCornerShape(Shape.soft))) { content() } }
        else CompositionLocalProvider(LocalGutter provides Layouts.gutter, content = content)
    }
}

/** A dialog's page: its title, what's in it (scrolling), and Close. */
@Composable
fun SheetDialog(title: String, close: () -> Unit, content: @Composable () -> Unit) {
    RaisedDialog(close, wide = true) { SheetPage(title, close, content) }
}

/** The dialog's page as it's drawn (the screenshots draw it on its own). */
@Composable
fun SheetPage(title: String, close: () -> Unit, content: @Composable () -> Unit) {
    Column(
        Modifier.padding(16.dp).widthIn(max = Layouts.sheet).fillMaxWidth().background(C.bg, RoundedCornerShape(Shape.soft))
            .verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Text(title, style = T.h, modifier = Modifier.weight(1f).semantics { heading() })
            Box(
                Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = "Close", onClick = close).semantics { contentDescription = "Close" },
                contentAlignment = Alignment.Center,
            ) { Glyph(Ico.Close, size = 18.dp, color = C.muted) }
        }
        content()
    }
}

/**
 * The amount of a bid and the auto-bid switch (migration 154; the website's tb-bid-amount), on a listing and in the
 * watchlist's quick bid. A member who's in front has only the auto-bid to set or change, but while there's a reserve to
 * meet, so there's no switch.
 */
@Composable
fun BidAmount(draft: BidDraft, side: BidSide, words: Bidding, change: (BidDraft) -> Unit) {
    val auto = draft.auto(side)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        words.front(side)?.let { Text(it, style = T.strong, modifier = Modifier.testTag("bid-front")) }
        MoneyField(
            words.words[if (auto) "amountAuto" else "amount"], draft.amount(side), { if (it != draft.amount(side)) change(draft.type(it)) },
            hint = words.hint(side, auto),
        )
        if (side.either) {
            HorizontalDivider(color = C.line)
            Row(
                Modifier.fillMaxWidth().toggleable(value = auto, role = Role.Switch, onValueChange = { change(draft.pick(it)) }).testTag("bid-auto"),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(words.words["auto"], style = T.strong)
                    Text(words.words["autoLine"], style = T.small)
                }
                Switch(checked = auto, onCheckedChange = null, colors = switchColours())
            }
            HorizontalDivider(color = C.line)
        }
    }
}

/**
 * The step before a bid is placed, on the listing and the watchlist: whether all of it goes in or it's an auto-bid
 * (migration 154), the most it could cost (the seller is paid directly), that it can be withdrawn until the close, the tick
 * that the listing's been read, the consumer-rights line, and a second tick for one far above the next bid. A plain bid
 * above the next one can be made an auto-bid here. Nothing is placed until it's confirmed.
 */
@Composable
fun ConfirmBidDialog(
    title: String, sellerType: String?,
    /** The auction as it is now, with their side of it. */
    side: BidSide,
    typed: Double,
    /** An auto-bid: the most they'd pay; else a plain bid, all of which goes in. */
    auto: Boolean,
    buy: BuyWords, nav: Nav, busy: Boolean, changeLabel: String = "Change amount",
    place: () -> Unit, makeAuto: () -> Unit, close: () -> Unit,
) {
    val check = Bidding(buy.bidding).check(side, title, typed, auto)
    SheetDialog(check.title, close) { ConfirmBidForm(check, sellerType, typed, buy, nav, busy, changeLabel, place, makeAuto, close) }
}

/** What's in the step before a bid is placed ([ConfirmBidDialog]). */
@Composable
fun ConfirmBidForm(
    c: Bidding.Check, sellerType: String?, typed: Double, buy: BuyWords, nav: Nav, busy: Boolean, changeLabel: String,
    place: () -> Unit, makeAuto: () -> Unit, close: () -> Unit,
) {
    val w = buy.confirm
    var ack by remember { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            buildAnnotatedString {
                append(c.lead + " ")
                withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = C.ink)) { append(w["binding"]) }
            },
            style = T.body.copy(color = C.ink2),
        )
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(c.pay, style = T.strong, modifier = Modifier.weight(1f))
                Text(Words.money(typed), style = T.price)
            }
            Text(w["payNote"], style = T.small)
        }
        c.spare?.let {
            Filled(C.panel, Modifier.fillMaxWidth(), round = 14.dp, pad = PaddingValues(14.dp), gap = 8.dp) {
                Text(it, style = T.muted.copy(color = C.ink))
                TextLink(buy.bidding["makeAuto"], makeAuto)
            }
        }
        c.sure?.let { TickRow(sure, { on -> sure = on }, androidx.compose.ui.text.AnnotatedString(it), fill = C.badBg, ink = C.badInk) }
        TickRow(ack, { ack = it }, linked(w.list("ack")) { nav.web("/terms") })
        Text(linked(listOf(buy.rightsLineFor(sellerType) + ". ", "What that means ›")) { nav.web("/terms#m-rights") }, style = T.small)
        PillButton(if (busy) "Placing bid…" else c.go, place, Modifier.fillMaxWidth(), enabled = !busy && ack && (c.sure == null || sure))
        PillButton(changeLabel, close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** Buy Now: the auction ends straight away and it's theirs; the seller is paid directly. */
@Composable
fun BuyNowDialog(
    title: String, sellerType: String?, price: Double, payList: List<String>, buy: BuyWords, nav: Nav, close: () -> Unit,
    /** How they can get it (migration 90), and the address they last sent one to. */
    choices: List<DeliveryChoice> = emptyList(),
    last: ShipTo? = null,
    /** Their other purchase from the seller combined shipping would go with (migration 92). */
    combine: CombineWith? = null,
    /** An error message to show here, or nothing (bought), given the way chosen and where it goes. */
    confirm: suspend (Map<String, JsonElement>) -> String?,
) {
    val w = buy.buyNow
    val scope = rememberCoroutineScope()
    var ack by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf(DeliveryDraft().start(choices, last)) }
    SheetDialog(BuyLines.buyNowTitle(price), close) {
        Text(BuyLines.buyNowLead(title), style = T.body.copy(color = C.ink2))
        Text(linked(listOf(buy.rightsFor(sellerType) + " ", "Your rights ›")) { nav.web("/terms#m-rights") }, style = T.small)
        if (choices.isNotEmpty()) DeliveryPicker(choices, draft, buy.delivery, combine = combine) { draft = it }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            DeliveryTotals(price, draft.chosen(choices), buy.delivery, pay = w["pay"])
            Text(BuyLines.buyNowNote(payList), style = T.small)
        }
        TickRow(ack, { ack = it }, linked(w.list("ack")) { nav.web("/terms") })
        error?.let { Notice(it) }
        PillButton(if (busy) "Buying…" else "Confirm purchase", {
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

/** What's still needed before a member can bid: their details, their mobile, a top-up. */
@Composable
fun GateDialog(missing: List<Int>, buy: BuyWords, go: () -> Unit, close: () -> Unit) {
    val w = buy.gate
    SheetDialog(w["title"], close) {
        Text(w["line"], style = T.body.copy(color = C.ink2))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            missing.forEach { n ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("$n", style = T.label)
                    Text(w.map("steps")[n.toString()].orEmpty(), style = T.strong)
                }
            }
        }
        PillButton("Continue", go, Modifier.fillMaxWidth())
        PillButton("Not now", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** The Terms have changed since they last accepted them: accept the current ones before bidding again. */
@Composable
fun TermsDialog(buy: BuyWords, nav: Nav, close: () -> Unit, accept: suspend () -> String?) {
    val w = buy.bid
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SheetDialog(w["termsTitle"], close) {
        Text(linked(listOf(w["termsLine"] + " ", "Read the Terms ›")) { nav.web("/terms") }, style = T.body.copy(color = C.ink2))
        error?.let { Notice(it) }
        PillButton(if (busy) "Saving…" else "I accept the terms", {
            busy = true
            scope.launch {
                try {
                    error = accept()
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), enabled = !busy)
        PillButton("Not now", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}
