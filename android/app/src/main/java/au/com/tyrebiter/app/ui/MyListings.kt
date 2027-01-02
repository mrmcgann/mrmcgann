package au.com.tyrebiter.app.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.AlertStep
import au.com.tyrebiter.app.data.BuyWords
import au.com.tyrebiter.app.data.FellThrough
import au.com.tyrebiter.app.data.FixedOfferCheck
import au.com.tyrebiter.app.data.FixedOfferInput
import au.com.tyrebiter.app.data.FixedOfferSendView
import au.com.tyrebiter.app.data.MakeOffer
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.MineLines
import au.com.tyrebiter.app.data.MineWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.Relisted
import au.com.tyrebiter.app.data.Plans
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.SellerOffer
import au.com.tyrebiter.app.data.SellerQuestion
import au.com.tyrebiter.app.data.SellerSale
import au.com.tyrebiter.app.data.SellingDays
import au.com.tyrebiter.app.data.ServiceBought
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.ToSend
import au.com.tyrebiter.app.data.TradeLines
import au.com.tyrebiter.app.data.WordSet
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.answerOffer
import au.com.tyrebiter.app.data.answerQuestion
import au.com.tyrebiter.app.data.askingText
import au.com.tyrebiter.app.data.askingView
import au.com.tyrebiter.app.data.buyCheck
import au.com.tyrebiter.app.data.checkFixedOffer
import au.com.tyrebiter.app.data.confirmPaid
import au.com.tyrebiter.app.data.decide
import au.com.tyrebiter.app.data.deleteListing
import au.com.tyrebiter.app.data.endListing
import au.com.tyrebiter.app.data.fixedOffer
import au.com.tyrebiter.app.data.listingFeeInvoice
import au.com.tyrebiter.app.data.markRefunded
import au.com.tyrebiter.app.data.markSent
import au.com.tyrebiter.app.data.relistListing
import au.com.tyrebiter.app.data.reportFailedSale
import au.com.tyrebiter.app.data.sellerListings
import au.com.tyrebiter.app.data.sellerQuestions
import au.com.tyrebiter.app.data.sellerReserve
import au.com.tyrebiter.app.data.sellingDays
import au.com.tyrebiter.app.data.sendFixedOffer
import au.com.tyrebiter.app.data.sendShipping
import au.com.tyrebiter.app.data.setReserve
import au.com.tyrebiter.app.data.takeOffers
import au.com.tyrebiter.app.data.withdrawFellThrough
import au.com.tyrebiter.app.data.withdrawFixedOffer
import coil3.compose.AsyncImage
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// My listings in the app (phase 3, part 3b), the website's My listings: buyers' questions to answer, the seller's
// listings by where they're at, and each one's page with what it needs next. Read and changed through the API; every
// word is the website's (shared.json "words.mine", and the `MineLines` sentences).

/** What My listings does: the screens run the calls, and the screenshots never press them. */
class MineActions(
    val answer: suspend (id: String, text: String) -> Unit = { _, _ -> },
    val reserve: suspend (lotId: Long) -> Double? = { null },
    val setReserve: suspend (lotId: Long, to: Double?) -> Boolean = { _, _ -> false },
    val decide: suspend (lotId: Long, action: String, offerId: String?) -> Unit = { _, _, _ -> },
    val confirmPaid: suspend (invoiceId: String) -> Unit = {},
    val report: suspend (invoiceId: String, reason: String, note: String) -> Unit = { _, _, _ -> },
    /** It's going ahead after all (migration 142): what the seller told us is withdrawn. */
    val withdrawFellThrough: suspend (problemId: Long) -> Unit = {},
    /** The cost of shipping arranged after the sale, sent to the buyer (migration 90). */
    val sendShipping: suspend (invoiceId: String, amount: Double, note: String) -> Unit = { _, _, _ -> },
    /** Marked as sent, with its courier and tracking number if there are (migration 93). */
    val markSent: suspend (invoiceId: String, courier: String, number: String) -> Unit = { _, _, _ -> },
    /** A cancelled sale's refund is sent back (migration 96): the buyer's told to check. */
    val refunded: suspend (invoiceId: String) -> Unit = {},
    val end: suspend (lotId: Long, reason: String) -> Unit = { _, _ -> },
    val relist: suspend (lotId: Long) -> Long? = { null },
    val delete: suspend (lotId: Long) -> Unit = {},
    /** A listing fee's tax invoice, opened in the phone's PDF viewer. */
    val invoice: suspend (feeId: Long) -> Unit = {},
    /** A Fixed Price Offer (migration 131): what sending one needs, checking it, sending it and withdrawing it. */
    val fixedOffer: suspend (lotId: Long) -> FixedOfferSendView? = { null },
    val checkFixedOffer: suspend (lotId: Long, offer: FixedOfferInput) -> FixedOfferCheck? = { _, _ -> null },
    val sendFixedOffer: suspend (lotId: Long, offer: FixedOfferInput) -> Unit = { _, _ -> },
    val withdrawFixedOffer: suspend (lotId: Long) -> Unit = {},
    /** Another background check for it, bought on its own (migration 159). */
    val buyCheck: suspend (lotId: Long, how: PlanPay) -> ServiceBought = { _, _ -> ServiceBought() },
    /** An offer on it (migration 150): accepted, declined, answered with a counter-offer, or that counter taken back. */
    val answerOffer: suspend (offerId: Long, op: String, amount: Double?) -> Unit = { _, _, _ -> },
    /** Whether it takes offers. */
    val takeOffers: suspend (lotId: Long, on: Boolean) -> Unit = { _, _ -> },
    /** Reads the listings again after a change. */
    val reload: suspend () -> Unit = {},
)

/** The calls as the member signed in, each followed by reading the listings again. */
private fun mineActions(member: MemberSession, context: Context, reload: suspend () -> Unit) = MineActions(
    answer = { id, text -> member.api.answerQuestion(id, text) },
    reserve = { member.api.sellerReserve(it) },
    setReserve = { lot, to -> member.api.setReserve(lot, to) },
    decide = { lot, action, offer -> member.api.decide(lot, action, offer) },
    confirmPaid = { member.api.confirmPaid(it) },
    report = { invoice, reason, note -> member.api.reportFailedSale(invoice, reason, note) },
    withdrawFellThrough = { member.api.withdrawFellThrough(it) },
    sendShipping = { invoice, amount, note -> member.api.sendShipping(invoice, amount, note) },
    markSent = { invoice, courier, number -> member.api.markSent(invoice, courier, number) },
    refunded = { member.api.markRefunded(it) },
    end = { lot, reason -> member.api.endListing(lot, reason) },
    relist = { member.api.relistListing(it) },
    delete = { member.api.deleteListing(it) },
    invoice = { openPdf(context, member.api.listingFeeInvoice(it), "tyrebiter-tax-invoice-$it") },
    fixedOffer = { member.api.fixedOffer(it) },
    checkFixedOffer = { lot, offer -> member.api.checkFixedOffer(lot, offer) },
    sendFixedOffer = { lot, offer -> member.api.sendFixedOffer(lot, offer) },
    withdrawFixedOffer = { member.api.withdrawFixedOffer(it) },
    answerOffer = { offer, op, amount -> member.api.answerOffer(offer, op, amount) },
    takeOffers = { lot, on -> member.api.takeOffers(lot, on) },
    buyCheck = { lot, how -> member.api.buyCheck(lot, how) },
    reload = reload,
)

/** A PDF of theirs (a tax invoice, a history report) in the phone's PDF viewer, read through the app's own file provider
 *  (never the whole cache). */
suspend fun openPdf(context: Context, pdf: ByteArray, name: String) {
    val file = withContext(Dispatchers.IO) {
        File(context.cacheDir, "invoices").apply { mkdirs() }.resolve("$name.pdf").apply { writeBytes(pdf) }
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.photos", file)
    val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/pdf").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try {
        context.startActivity(view)
    } catch (_: ActivityNotFoundException) {
        // no PDF viewer: the system's chooser says so
        context.startActivity(Intent.createChooser(view, null))
    }
}

/** A colour by the theme's own name ("panel", "sun", "mint"): a listing's status tag. */
@Composable
@ReadOnlyComposable
fun statusColour(key: String?): Color = when (key) {
    "panel" -> C.panel
    "panel2" -> C.panel2
    else -> backdrop(key)
}

// ---- My listings

/** My listings: the screen runs the calls; [MyListingsContent] only draws. */
@Composable
fun MyListingsScreen(tab: String?, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var listings by remember { mutableStateOf<List<MyListing>?>(null) }
    var questions by remember { mutableStateOf<List<SellerQuestion>>(emptyList()) }
    var failed by remember { mutableStateOf(false) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            coroutineScope {
                val mine = async { member.api.sellerListings() }
                val asked = async { member.api.sellerQuestions() }
                listings = mine.await()
                questions = asked.await()
            }
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (listings == null) failed = true
            member.words(x)
        }
    }

    LaunchedEffect(Unit) { load() }
    // bids as they're made; and once one's closed, or sold, the rest of it
    FollowPrices(lots = { listings.orEmpty().map { it.followed } }) { docs ->
        val more = docs.any { d -> listings.orEmpty().any { it.more(d) } }
        listings = listings?.map { l -> docs.fold(l) { at, d -> at.now(d) } }
        if (more) scope.launch { load() }
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.mine.words["eyebrow"], nav)
        Refreshable(::load) {
            MyListingsContent(
                listings, questions, failed, picked ?: tab, shared, nav,
                pick = { picked = it },
                answer = { id, text ->
                    member.api.answerQuestion(id, text)
                    load()
                },
            ) { scope.launch { load() } }
        }
    }
}

/** My listings as it's drawn: buyers' questions, the tabs with their counts, and each listing in the tab. */
@Composable
fun MyListingsContent(
    listings: List<MyListing>?, questions: List<SellerQuestion>, failed: Boolean, tab: String?, shared: Shared, nav: Nav,
    pick: (String) -> Unit = {}, answer: suspend (String, String) -> Unit = { _, _ -> }, retry: () -> Unit = {},
) {
    val w = shared.words.mine
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text(w.words["title"], style = T.d2, modifier = Modifier.semantics { heading() })
        PillButton(w.words["emptyGo"], { nav.go(Route.ListItem()) }, Modifier.widthIn(max = Layouts.price).fillMaxWidth(), icon = Ico.Plus)
        when {
            listings != null -> {
                if (questions.isNotEmpty() || listings.any { it.status == "live" }) SellerQuestionsBox(questions, true, shared, answer)
                // offers waiting on the seller (migration 150), the one that runs out soonest first
                val toAnswer = MakeOffer.toAnswer(listings, { shared.zone(it) }, w.offers)
                if (toAnswer.isNotEmpty()) OffersToAnswerBox(toAnswer, shared) { nav.push(Route.MyListing(it)) }
                // sending it on time (migration 95): what's paid for and still to send, late first
                val toSend = MineLines.toSendList(listings)
                if (toSend.isNotEmpty()) ToSendBox(toSend, shared) { nav.push(Route.MyListing(it)) }
                if (listings.isEmpty()) {
                    Empty(w.words["empty"], w.words["emptyLine"])
                } else {
                    val counts = w.counts(listings)
                    val current = MineLines.tab(tab, counts, w.tabs.map { it.key })
                    ChipRow(w.tabs.map { it.key to "${it.label} (${counts[it.key] ?: 0})" }, current, edges = true, pick = pick)
                    val shown = w.listings(listings, current)
                    if (shown.isEmpty()) Text(MineLines.noneInTab(w.tabs.firstOrNull { it.key == current }?.label.orEmpty()), style = T.muted)
                    CardGrid(min = 340.dp, even = true) { shown.forEach { l -> MyListingRow(l, shared) { nav.push(Route.MyListing(l.id)) } } }
                }
                // pick-up and shipping under a name, for as many listings as they like (migration 92)
                TextLink(shared.words.templates["link"], { nav.push(Route.ShippingTemplates) })
                TextLink(w.words["terms"], { nav.open("/seller-agreement") })
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
        Box(Modifier.heightIn(min = 40.dp))
    }
}

/** What's paid for and still to send (migration 95; the website's "To send"), late first: each opens its listing's page. */
@Composable
private fun ToSendBox(items: List<ToSend>, shared: Shared, open: (Long) -> Unit) {
    val w = shared.words.mine.words
    Filled(C.panel, Modifier.fillMaxWidth(), round = 22.dp, pad = PaddingValues(16.dp)) {
        Text("${w["toSend"]} (${items.size})", style = T.title, modifier = Modifier.semantics { heading() })
        Text(w["toSendLead"], style = T.small)
        items.forEach { t ->
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button) { open(t.lot) }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(t.what, style = T.strong)
                    Text(
                        t.courier ?: ShipLines.sendByLine(t.sendBy, seller = true, state = t.state).orEmpty(),
                        style = (if (t.state == "due") T.small else T.label).copy(color = if (t.state == "late") C.urgent else C.ink),
                    )
                }
                Glyph(Ico.Chevron, size = 14.dp, color = C.muted)
            }
        }
    }
}

/** A listing's photo, or its silhouette on its backdrop colour while it has none. */
@Composable
private fun MyListingThumb(l: MyListing, shared: Shared, modifier: Modifier) {
    val member = LocalMember.current
    Box(modifier.background(backdrop(l.backdrop)), contentAlignment = Alignment.Center) {
        val cover = l.coverUrl
        if (cover != null) {
            // the API may give the photo's path on the website ("/lot-photos/…")
            AsyncImage(model = member.api.address(cover), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            CarArt(l.vehicleType ?: shared.category(l.category)?.silhouette, Modifier.fillMaxWidth().padding(8.dp))
        }
    }
}

/** One of the seller's listings in My listings: its photo, title, price and where it's at. */
@Composable
private fun MyListingRow(l: MyListing, shared: Shared, open: () -> Unit) {
    val w = shared.words.mine
    val st = w.status(l)
    Row(
        Modifier.fillMaxWidth().background(C.bg, RoundedCornerShape(22.dp)).border(1.dp, C.line, RoundedCornerShape(22.dp))
            .clickable(role = Role.Button, onClick = open).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        MyListingThumb(l, shared, Modifier.size(width = 96.dp, height = 72.dp).clip(RoundedCornerShape(14.dp)))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(title(l, shared), style = T.strong, maxLines = lines(2), overflow = TextOverflow.Ellipsis)
            Text(priceLine(l, w.words, shared.words.buy), style = T.small, maxLines = lines(2))
            Tag(st.label, statusColour(st.colour))
        }
        Glyph(Ico.Chevron, size = 16.dp, color = C.muted)
    }
}

private fun title(l: MyListing, shared: Shared) = l.title.ifEmpty { shared.category(l.category)?.label.orEmpty() }

/** The price as the facts name it ("Current bid $15,000"), or what a draft needs. */
private fun priceLine(l: MyListing, words: WordSet, buy: BuyWords): String {
    if (l.status == "draft") return words[if (l.feePaid) "draftPaid" else "draftNew"]
    // Buy Now only (migration 89): its price each, and how many have sold
    if (l.buyOnly) return "${words["buyOnly"]} ${Words.money(l.shownPrice)} · ${MineLines.soldOf(l.quantitySold, maxOf(l.quantity, 1))}"
    // an asking price in one figure: in full, or on application (migration 164)
    if (l.asking && l.status != "sold") return l.askingView(buy).let { if (it.onApplication) it.price else "${words["asking"]} ${it.short}" }
    return "${priceLabel(l, words)} ${Words.money(l.shownPrice)}"
}

private fun priceLabel(l: MyListing, words: WordSet) = when {
    l.buyOnly -> words["buyOnly"]
    l.status == "sold" -> words["soldFor"]
    l.asking -> words["asking"]
    l.bidCount > 0 -> words["currentBid"]
    else -> words["startingPrice"]
}

/** Buyers' questions, answered here for everyone to see (on My listings, every listing's; on a listing's page, its own). */
@Composable
fun SellerQuestionsBox(questions: List<SellerQuestion>, showListing: Boolean, shared: Shared, answer: suspend (String, String) -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.mine.questions
    val open = questions.filter { it.open }
    val done = questions.filter { it.status == "answered" }
    val text = remember { mutableStateMapOf<String, String>() }
    val errors = remember { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf<String?>(null) }
    var showDone by remember { mutableStateOf(false) }
    Filled(C.panel, Modifier.fillMaxWidth(), gap = 14.dp) {
        Text(MineLines.questionsTitle(open.size), style = T.title, modifier = Modifier.semantics { heading() })
        if (questions.isEmpty()) Text(w["none"], style = T.muted)
        open.forEach { q ->
            val typed = text[q.id].orEmpty()
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(listOfNotNull(q.title.takeIf { showListing }, MineLines.asked(MineLines.askedDay(q.at))).joinToString(" · "), style = T.small)
                Text(q.question, style = T.strong)
                q.warning?.let { ScamWarning(it) }
                WriteBox(typed, { text[q.id] = it.take(2000) }, w["placeholder"], placeholder = w["placeholder"])
                errors[q.id]?.let { Notice(it) }
                PillButton(if (busy == q.id) w["sending"] else w["answer"], {
                    busy = q.id
                    errors.remove(q.id)
                    scope.launch {
                        try {
                            answer(q.id, typed)
                            text.remove(q.id)
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            errors[q.id] = member.words(x)
                        } finally {
                            busy = null
                        }
                    }
                }, enabled = busy == null && typed.trim().length >= 2, height = 46.dp)
            }
        }
        if (done.isNotEmpty()) {
            TextLink(MineLines.answered(done.size), { showDone = !showDone }, colour = C.muted)
            if (showDone) {
                done.forEach { q ->
                    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(if (showListing) "${q.title}: ${q.question}" else q.question, style = T.strong)
                        Text(q.answer.orEmpty(), style = T.muted)
                    }
                }
            }
        }
    }
}

// ---- one listing

/** One of the seller's own listings: the screen runs the calls; [MyListingContent] only draws. */
@Composable
fun MyListingScreen(
    id: Long, shared: Shared, nav: Nav,
    /** An offer's answer asked for from its alert (migration 174). */
    step: AlertStep? = null,
) {
    val member = LocalMember.current
    // asked once: not again when they're back on this page, or in the app
    var asked by rememberSaveable { mutableStateOf(step == null) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var state by remember(id) { mutableStateOf<Load<MyListing>>(Load.Loading) }
    var questions by remember(id) { mutableStateOf<List<SellerQuestion>>(emptyList()) }
    var days by remember { mutableStateOf(SellingDays()) }

    suspend fun load() {
        try {
            coroutineScope {
                val mine = async { member.api.sellerListings() }
                val asked = async { member.api.sellerQuestions() }
                state = mine.await().firstOrNull { it.id == id }?.let { Load.Ready(it) } ?: Load.Missing
                questions = asked.await().filter { it.lotId == id }
            }
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            member.words(x)
            if (state !is Load.Ready) state = Load.Failed
        }
        days = member.api.sellingDays()
    }

    LaunchedEffect(id) { load() }
    // its bids as they're made; and once it's closed, or some have sold, the rest of it
    FollowPrices(bids = true, lots = { listOfNotNull((state as? Load.Ready<MyListing>)?.value?.followed) }) { docs ->
        val l = (state as? Load.Ready<MyListing>)?.value ?: return@FollowPrices
        state = Load.Ready(docs.fold(l) { at, d -> at.now(d) })
        if (docs.any { l.more(it) }) scope.launch { load() }
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.mine.words["eyebrow"], nav)
        when (val s = state) {
            Load.Loading -> Loading()
            Load.Missing -> Empty(shared.words.mine.edit["edit_not_yours"].orEmpty(), "", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            Load.Failed -> CantReach({ scope.launch { load() } }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            is Load.Ready<MyListing> -> Refreshable(::load) {
                MyListingContent(s.value, questions, days, shared, nav, mineActions(member, context) { load() }, step.takeUnless { asked }) { asked = true }
            }
        }
    }
}

/** Accepting or declining, asked on the page first (never a pop-up). */
private data class Decision(val action: String, val offerId: String?, val text: String)

/**
 * One listing as it's drawn: its facts and tax invoices, then what it needs next by where it's at (finishing it or
 * paying to list it, editing it until the first bid, promoting it, the reserve, a decision, the sale, taking it down,
 * listing it again), its buyers' questions, the bids and feedback.
 */
@Composable
fun MyListingContent(
    l: MyListing, questions: List<SellerQuestion>, days: SellingDays, shared: Shared, nav: Nav, actions: MineActions,
    /** An offer's answer asked for from its alert, for the box it's in to take: down to it. */
    asked: AlertStep? = null, taken: () -> Unit = {},
) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val now = LocalNow.current
    val w = shared.words.mine
    val words = w.words
    var busy by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var planOpen by remember(l.id) { mutableStateOf(false) }
    // the plan picker opened for a money owing check (migration 157), ticked as it opens; and where the picker is
    var forOwing by remember(l.id) { mutableStateOf(false) }
    val scroll = rememberScrollState()
    val planAt = remember(l.id) { FloatArray(2) }
    val planBox = Modifier.onPlaced { planAt[0] = it.positionInParent().y }
    val planLine = Modifier.onPlaced { planAt[1] = it.positionInParent().y }
    val offersAt = remember(l.id) { FloatArray(1) }
    var deleting by remember(l.id) { mutableStateOf(false) }
    var ending by remember(l.id) { mutableStateOf<String?>(null) }
    var deciding by remember(l.id) { mutableStateOf<Decision?>(null) }
    var bidsOpen by remember(l.id) { mutableStateOf<Boolean?>(null) }
    var fetching by remember { mutableStateOf<Long?>(null) }

    /** Does it, says how it went, and reads the listing again. */
    fun act(ok: String?, after: () -> Unit = {}, work: suspend () -> Unit) {
        if (busy) return
        busy = true
        said = null
        scope.launch {
            try {
                work()
                after()
                if (ok != null) said = ok to true
                actions.reload()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                said = member.words(x) to false
            } finally {
                busy = false
            }
        }
    }

    fun relist() = act(null) {
        val again = actions.relist(l.id)
        if (again != null) nav.push(Route.MyListing(again))
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Header(l, shared, nav)
        if (l.status != "draft") Facts(l, words, shared.words.buy)
        l.fees.forEachIndexed { k, fee ->
            // on the business's account (migration 82): the month's invoice, once it's issued
            val number = fee.invoice?.takeIf { fee.account }
            if (fee.account && number == null) Text(shared.words.invoicing["nextInvoice"], style = T.label.copy(color = C.muted))
            else TextLink(if (fetching == fee.id) "…" else number?.let(shared.words.invoicing::onInvoice) ?: MineLines.feeInvoice(fee.raised, k > 0, fee.status == "refunded"), {
                if (fetching == null) {
                    fetching = fee.id
                    scope.launch {
                        try {
                            actions.invoice(fee.id)
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            said = member.words(x) to false
                        } finally {
                            fetching = null
                        }
                    }
                }
            })
        }
        l.given.forEach { g -> Text(MineLines.given(g.name, g.why, words), style = T.label) }
        said?.let { (text, ok) -> Notice(text, ok = ok) }
        if ((l.status == "live" || l.status == "scheduled") && l.hasReserve) ReserveBox(l, shared, actions)
        // the offers on it (migration 150): whether it takes them, the ones to answer, and the earlier ones
        l.priceOffers?.let {
            SellerOffersBox(l, it, shared, nav, actions, Modifier.onPlaced { box -> offersAt[0] = box.positionInParent().y }, asked) {
                taken()
                scope.launch { scroll.animateScrollTo(offersAt[0].toInt()) }
            }
        }
        // a vehicle's background check (migration 157): what buyers see, and what its seller can do about it
        if (l.status == "live" || l.status == "scheduled") l.background?.let { check ->
            SellerBackgroundBox(l.id, check, shared, nav, actions) {
                forOwing = true
                planOpen = true
                scope.launch { scroll.animateScrollTo(planAt.sum().toInt()) }
            }
        }

        val plan: @Composable () -> Unit = {
            val holder = remember(l.id) { PlanState(member, shared.words.sell, l.id, scope) }
            LaunchedEffect(holder) { holder.load() }
            LaunchedEffect(holder, forOwing) { if (forOwing) holder.want(Plans.CHECK_EXTRA) }
            PlanPicker(holder, shared, nav) { live, message ->
                said = message to live
                planOpen = false
                forOwing = false
                scope.launch { actions.reload() }
            }
        }
        when (l.status) {
            "draft" -> NextBox(C.panel) {
                Text(words[if (l.feePaid) "draftPaid" else "draftNew"], style = T.strong)
                Text(words[if (l.feePaid) "draftPaidLine" else "draftNewLine"], style = T.muted)
                PillButton(words[if (l.feePaid) "checkAndList" else "finish"], { nav.push(Route.ListItem(l.id)) }, Modifier.fillMaxWidth())
                if (!l.feePaid) {
                    if (deleting) {
                        Asked(words["deleteAsk"], style = T.body)
                        PillButton(if (busy) words["deleting"] else words["deleteYes"], {
                            act(null, after = { nav.back() }) { actions.delete(l.id) }
                        }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = !busy)
                        PillButton(words["keep"], { deleting = false }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                    } else {
                        PillButton(words["deleteDraft"], { deleting = true }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                    }
                }
            }
            "scheduled" -> if (l.feePaid) {
                Column(planBox, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(planLine) { LinkLine(MineLines.paidFor(planName(l, shared), run(l, shared, days)) + " ", words["change"]) { planOpen = !planOpen; forOwing = false } }
                    if (planOpen) plan()
                }
            } else {
                NextBox(C.panel) {
                    Text(words[if (l.relistedFrom != null) "relisting" else "oneStep"], style = T.strong)
                    Text(words["oneStepLine"], style = T.muted)
                    plan()
                }
            }
            "live" -> Column(planBox, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                when (l.editState(now())) {
                    "open" -> PillButton(words["edit"], { nav.push(Route.ListItem(l.id)) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                    "bids" -> Text(w.edit["edit_bids"].orEmpty(), style = T.muted)
                    "sold" -> Text(w.edit["edit_sold"].orEmpty(), style = T.muted)
                }
                Box(planLine) { LinkLine(planName(l, shared) + ". ", words["promote"]) { planOpen = !planOpen; forOwing = false } }
                if (planOpen) plan()
                if (l.asking) Text(words["enquiriesNote"], style = T.muted)
                if (l.asking || l.bidCount == 0) {
                    val reason = ending
                    if (reason != null) {
                        NextBox(C.panel) {
                            Asked(if (reason == "sold") words["soldAsk"] else if (l.asking || l.buyOnly) words["takeDownAsk"] else words["takeDownAuction"], style = T.body)
                            PillButton(if (busy) "…" else if (reason == "sold") words["soldIt"] else words["takeDown"], {
                                act(MineLines.takenDown(reason == "sold"), after = { ending = null }) { actions.end(l.id, reason) }
                            }, Modifier.fillMaxWidth(), enabled = !busy)
                            PillButton(w.decide["no"], { ending = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                        }
                    } else {
                        if (l.asking) PillButton(words["soldIt"], { ending = "sold" }, Modifier.fillMaxWidth())
                        PillButton(words["takeDown"], { ending = "not_selling" }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                    }
                }
            }
            "referred" -> NextBox(C.sunSoft) {
                Text(MineLines.referred(l.currentBid, l.decisionBy), style = T.strong)
                Text(words["referredLine"], style = T.body)
                Decide(l.currentBid, null, deciding, busy, w, { deciding = it }) { d ->
                    act(null, after = { deciding = null }) { actions.decide(l.id, d.action, d.offerId) }
                }
            }
            "offers" -> NextBox(C.sunSoft) {
                Text(MineLines.offers(l.decisionBy), style = T.strong)
                if (l.pendingOffers.isEmpty()) Text(words["noOffers"], style = T.body)
                l.pendingOffers.forEach { o ->
                    Text(MineLines.offerAt(o.amount, o.createdAt), style = T.strong)
                    Decide(o.amount, o, deciding, busy, w, { deciding = it }) { d ->
                        act(null, after = { deciding = null }) { actions.decide(l.id, d.action, d.offerId) }
                    }
                }
            }
            "passed" -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val again = l.relist
                if (l.buyOnly) {
                    RelistRest(l, words, nav, busy) { relist() }
                } else if (l.asking) {
                    // sold by an offer, then cancelled (migrations 142 and 150): the refund owed, then listing it again
                    l.sale?.let { SaleBox(it, l, shared, actions, nav) }
                    if (again != null) {
                        RelistedLink(again, words, nav)
                    } else {
                        val inTime = days.renewable(l.endsAt, now())
                        Text(if (inTime) MineLines.ended(days.renewWindow, days.renew) else words["endedLate"], style = T.muted)
                        PillButton(words[if (inTime) "renew" else "listAgain"], { relist() }, enabled = !busy)
                    }
                } else {
                    // a sale the buyer or our team cancelled (migration 96): the refund owed, then relisting it
                    val cancelled = l.sale
                    if (cancelled != null) SaleBox(cancelled, l, shared, actions, nav)
                    else Text((if (l.bidCount > 0) MineLines.passedBids(l.currentBid) else words["passedNone"]) + if (again == null) " ${w.relistLine}" else "", style = T.muted)
                    if (again != null) RelistedLink(again, words, nav) else PillButton(words["listAgain"], { relist() }, enabled = !busy)
                }
            }
            "cancelled" -> l.ended?.let { by ->
                Text(words[if (by == "sold") "endedSold" else if (by == "taken") "endedTaken" else if (by == "package") "endedPackage" else "endedStaff"], style = T.muted)
            }
            "sold" -> if (l.buyOnly) {
                // each purchase is under Sales; what's left after it closed can be listed again
                if (l.left > 0) RelistRest(l, words, nav, busy) { relist() }
            } else {
                l.sale?.let { SaleBox(it, l, shared, actions, nav) }
            }
        }
        // a closed auction or Buy Now listing: a Fixed Price Offer to its bidders and watchers (migration 131)
        l.fixedOffer?.let { FixedOfferSendBox(l, it, shared, actions) }
        if (l.buyOnly && l.sales.isNotEmpty()) Sales(l, words, shared, nav, actions)

        if (questions.isNotEmpty()) SellerQuestionsBox(questions, false, shared) { id, text ->
            actions.answer(id, text)
            actions.reload()
        }
        if (l.bids.isNotEmpty()) Bids(l, words, bidsOpen ?: (l.status == "live")) { bidsOpen = it }
        if (!l.buyOnly) l.feedback?.let { fb -> FeedbackBox(fb.invoice, fb.view, "the buyer", shared, nav) { scope.launch { actions.reload() } } }
        Box(Modifier.heightIn(min = 40.dp))
    }
}

/** A box of what to do next: the website's yellow notice, or grey. */
@Composable
private fun NextBox(fill: Color, content: @Composable () -> Unit) {
    Filled(fill, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) { content() }
}

/** Grey words, then a blue link at the end ("Paid for: Basic. … Change ›"). */
@Composable
private fun LinkLine(lead: String, link: String, onClick: () -> Unit) {
    Text(
        buildAnnotatedString {
            append(lead)
            withStyle(SpanStyle(color = C.blue, fontWeight = FontWeight.Bold)) { append(link) }
        },
        style = T.body.copy(color = C.muted),
        modifier = Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(vertical = 4.dp),
    )
}

/** The photo, the title and its status, and a link to see it as buyers do. */
@Composable
private fun Header(l: MyListing, shared: Shared, nav: Nav) {
    val st = shared.words.mine.status(l)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.Top) {
            MyListingThumb(l, shared, Modifier.size(width = 120.dp, height = 90.dp).clip(RoundedCornerShape(18.dp)))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title(l, shared), style = T.title, modifier = Modifier.semantics { heading() })
                Tag(st.label, statusColour(st.colour))
            }
        }
        if (l.status != "draft") TextLink(shared.words.sell.list["seeIt"], { nav.push(Route.Listing(l.id)) })
    }
}

/** The numbers, the website's facts: the price, bids, who's watching, views, and when it ends or its reserve. */
@Composable
private fun Facts(l: MyListing, words: WordSet, buy: BuyWords) {
    val rows = buildList {
        add(priceLabel(l, words) to if (l.asking && l.status != "sold") l.askingText(buy) else Words.money(l.shownPrice))
        // sold by an offer (migration 150): what was asked, beside what it sold for
        if (l.asking && l.status == "sold") add(words["asking"] to l.askingText(buy))
        // Buy Now only (migration 89): how many have sold, never bids
        if (l.buyOnly) add(words["quantity"] to MineLines.soldOf(l.quantitySold, maxOf(l.quantity, 1)))
        else if (!l.asking) add(words["bids"] to "${l.bidCount}")
        add(words["watching"] to "${l.watchers}")
        add(words["views"] to Words.count(l.views))
        when {
            l.buyOnly -> add((if (l.status == "live") words["ends"] else words["endedOn"]) to MemberWords.dateTime(if (l.status == "cancelled") l.withdrawnAt ?: l.endsAt else l.endsAt))
            l.asking -> add((if (l.status == "live") words["runsUntil"] else words["endedOn"]) to MemberWords.dateTime(if (l.status == "cancelled") l.withdrawnAt ?: l.endsAt else l.endsAt))
            l.status == "live" -> add(words["ends"] to MemberWords.dateTime(l.endsAt))
            else -> add(words["reserve"] to MineLines.reserveMet(if (l.hasReserve) l.reserveMet else null))
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.chunked(2).forEach { pair ->
            EqualRow(across = 2, always = true) {
                pair.forEach { (k, v) ->
                    Filled(
                        C.panel, Modifier.heightIn(min = 58.dp).semantics(mergeDescendants = true) {},
                        round = 16.dp, pad = PaddingValues(12.dp), gap = 2.dp,
                    ) {
                        Text(k, style = T.small)
                        Text(v, style = T.price, maxLines = lines(2))
                    }
                }
            }
        }
    }
}

/** Accept or decline: the top bid below the reserve, or an offer, asked on the page first. */
@Composable
private fun Decide(amount: Double, offer: SellerOffer?, asking: Decision?, busy: Boolean, w: MineWords, ask: (Decision?) -> Unit, yes: (Decision) -> Unit) {
    val kind = if (offer == null) "referral" else "offer"
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PillButton(MineLines.accept(amount, offer == null), { ask(Decision("accept_$kind", offer?.id, MineLines.acceptAsk(amount))) }, height = 44.dp)
        PillButton(w.decide["decline"], { ask(Decision("decline_$kind", offer?.id, MineLines.declineAsk(amount))) }, kind = ButtonKind.White, height = 44.dp)
    }
    if (asking != null && asking.offerId == offer?.id) {
        Filled(C.card, Modifier.fillMaxWidth(), round = 14.dp, pad = PaddingValues(12.dp), gap = 8.dp) {
            Asked(asking.text, style = T.body)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(if (busy) "…" else w.decide["yes"], { yes(asking) }, enabled = !busy, height = 44.dp)
                PillButton(w.decide["no"], { ask(null) }, kind = ButtonKind.White, height = 44.dp)
            }
        }
    }
}

/** Buy Now only (migration 89): what's left once it's closed, listed again with that many. */
@Composable
private fun RelistRest(l: MyListing, words: WordSet, nav: Nav, busy: Boolean, relist: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (l.quantitySold == 0) Text(words["noneBought"], style = T.muted)
        val again = l.relist
        if (again != null) RelistedLink(again, words, nav) else PillButton(MineLines.relistLeft(l.left), relist, enabled = !busy)
    }
}

/** Each purchase from a Buy Now only listing, newest first, a sale of its own: the buyer, their payment, the feedback. */
@Composable
private fun Sales(l: MyListing, words: WordSet, shared: Shared, nav: Nav, actions: MineActions) {
    val scope = rememberCoroutineScope()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(MineLines.salesTitle(l.sales.size), style = T.title, modifier = Modifier.semantics { heading() })
        l.sales.forEach { x ->
            Column(
                Modifier.fillMaxWidth().border(2.dp, C.line, RoundedCornerShape(18.dp)).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(MineLines.saleLine(x.quantity, x.price, x.at), style = T.strong)
                val sale = x.sale
                if (sale != null) SaleBox(sale, l, shared, actions, nav) else Text(words["saleCancelled"], style = T.muted)
                x.feedback?.let { fb -> FeedbackBox(fb.invoice, fb.view, "the buyer", shared, nav) { scope.launch { actions.reload() } } }
            }
        }
    }
}

/** "It's listed again: see it." A draft is finished in My listings; once it's listed, buyers' page. */
@Composable
private fun RelistedLink(again: Relisted, words: WordSet, nav: Nav) {
    val parts = words.list("listedAgain")
    Text(
        buildAnnotatedString {
            append(parts.getOrElse(0) { "" })
            withStyle(SpanStyle(color = C.blue, fontWeight = FontWeight.Bold)) { append(parts.getOrElse(1) { "" }) }
            append(parts.getOrElse(2) { "" })
        },
        style = T.body,
        modifier = Modifier.clickable(role = Role.Button) { nav.push(if (again.status == "draft") Route.MyListing(again.id) else Route.Listing(again.id)) }
            .padding(vertical = 4.dp),
    )
}

/** The bids so far: made-up names, blurred (never who they are). Open while it's live, as on the website. */
@Composable
private fun Bids(l: MyListing, words: WordSet, open: Boolean, toggle: (Boolean) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            MineLines.bidsTitle(l.bids.size), style = T.title,
            modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { toggle(!open) }.padding(vertical = 4.dp).semantics { heading() },
        )
        if (open) {
            l.bids.forEach { b ->
                Column {
                    BidLine(b.bidder, b.isAuto, b.amount, MemberWords.dateTime(b.createdAt), Modifier.padding(vertical = 8.dp))
                    HorizontalDivider(color = C.line)
                }
            }
            Text(words["bidsHint"], style = T.small)
        }
    }
}

private fun planName(l: MyListing, shared: Shared) = MineLines.planName(l.plan, shared.words.sell)

/** How it runs: an asking price's days, or an auction's days and closing hour. */
private fun run(l: MyListing, shared: Shared, days: SellingDays) =
    if (l.asking) MineLines.listedFor(days.classified) else MineLines.runLine(l.runDays, l.endHour, shared.words.sell.defaultRunDays, shared.words.sell.defaultEndHour)

/** The seller's side of a sale: who bought it, confirming the money's in, or a sale that fell through. */
@Composable
private fun SaleBox(sale: SellerSale, l: MyListing, shared: Shared, actions: MineActions, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val mine = shared.words.mine
    val w = mine.sale
    // the two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank transfer
    // nor PayID taken
    val arrange = mine.arrange.takeIf { sale.arrange }
    val dw = shared.words.buy.delivery
    // telling us the sale has fallen through (migration 142, the reference site's way)
    val ft = mine.fellThrough
    var reporting by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // shipping the seller prices after the sale (migration 90): the cost and a note, sent until it's paid
    var sending by remember { mutableStateOf(false) }
    var amount by remember { mutableStateOf("") }
    var shipNote by remember { mutableStateOf("") }
    var marking by remember { mutableStateOf(false) }
    var courier by remember { mutableStateOf("") }
    var number by remember { mutableStateOf("") }

    fun act(done: () -> Unit = {}, work: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                work()
                reporting = false
                done()
                actions.reload()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    // its dispute report (migration 96): what the buyer says, and the report to give their side
    val report = sale.dispute
    val dispW = shared.words.buy.dispute
    TradeLines.disputeLine(report, seller = true, words = dispW)?.let { line ->
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (report?.open == true) Notice(line) else Text(line, style = T.body)
            report?.let { TextLink(dispW[if (it.open) "answer" else "see"], { nav.push(Route.Dispute(it.id)) }) }
        }
    }
    if (sale.cancelled) {
        // cancelled by the buyer (it wasn't sent) or our team (migration 96): the refund owed, and saying it's done
        val cw = shared.words.buy.cancel
        Filled(C.badBg, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
            Text(cw["cancelledTitle"], style = T.title)
            Text(FellThrough.cancelledLine(sale.problem, sale.cancelledDay, seller = true, w = ft)
                ?: TradeLines.cancelledLine(sale.cancelledDay, sale.cancelledBy, seller = true, reason = sale.cancelReason), style = T.body)
            // one that fell through before it was paid (migration 142): listed again free, as a draft
            val relist = sale.problem?.relist
            if (sale.problem?.status == "approved" && relist != null) {
                Text(ft["relisted"], style = T.body)
                TextLink(ft["relistOpen"], { nav.open("/sell/new?id=$relist") })
            }
            sale.buyer?.let { b ->
                Text(w["buyer"] + " " + (b.company?.takeIf { it.isNotEmpty() }?.let { "$it (${b.name})" } ?: b.name), style = T.body)
                b.email?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
                b.mobile?.takeIf { it.isNotEmpty() }?.let { Text(SellLines.phoneShown(it), style = T.body) }
            }
            TradeLines.refundLine(sale.refundDue, sale.refundedDay, seller = true)?.let { if (sale.refundedDay == null) Notice(it) else Text(it, style = T.body) }
            if (sale.refundDue != null && sale.refundedDay == null) {
                Text(cw["onItsWay"], style = T.small)
                PillButton(if (busy) cw["refunding"] else cw["refunded"], { act { actions.refunded(sale.invoice) } }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
            }
            error?.let { Notice(it) }
        }
        return
    }
    Filled(C.sunSoft, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
        Text(
            if (sale.paid) w[if (sale.delivery != null && sale.delivery.kind != "pickup") "paidShip" else "paid"]
            else if (sale.buyOnly) MineLines.soldSome(sale.quantity, sale.price, sale.dueAt) else MineLines.sold(sale.price, sale.dueAt),
            style = T.title,
        )
        sale.buyer?.let { b ->
            Text(
                buildAnnotatedString {
                    append(w["buyer"] + " ")
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(b.company?.takeIf { it.isNotEmpty() } ?: b.name) }
                    if (!b.company.isNullOrEmpty()) append(" (${b.name})")
                },
                style = T.body,
            )
            b.mobile?.takeIf { it.isNotEmpty() }?.let { mobile ->
                // shown as words too: a phone link may do nothing on some devices
                TextLink(SellLines.phoneShown(mobile), { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${mobile.filter { it.isDigit() || it == '+' }}".toUri())) } })
            }
            b.email?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
        }
        // how the buyer's getting it (migration 90): the way, its shipping, where it goes and the total they pay; or that
        // they're still to choose (an auction's winner chooses on their purchase)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(dw["sellerHeading"], style = T.strong)
            val d = sale.delivery
            if (d != null) {
                Text(d.label, style = T.body)
                ShipLines.shippingCell(d, sale.shipping, sale.quantity, sale.shipNote, dw)?.let { DeliveryFact(dw["shipping"], it) }
                sale.shipTo?.let { DeliveryFact(dw["sendTo"], ShipLines.shipToLine(it)) }
                sale.total?.takeIf { it != sale.price }?.let { DeliveryFact(dw["sellerTotal"], MemberWords.moneyAuto(it)) }
            } else {
                Text(dw["waiting"], style = T.muted)
            }
        }
        if (!sale.paid && sale.shipsLater) {
            val sent = sale.shipping
            if (sent != null && !sending) {
                Text(ShipLines.deliverySent(sent), style = T.body)
                TextLink(dw["change"], {
                    amount = MemberWords.plain(sent)
                    shipNote = sale.shipNote.orEmpty()
                    sending = true
                })
            } else {
                Text(dw["sendTitle"], style = T.strong)
                Text(dw["sendLead"], style = T.small)
                Field(dw["amount"], amount, { amount = it }, kind = FieldKind.Decimal, placeholder = "$")
                Field(dw["note"], shipNote, { shipNote = it.take(120) }, placeholder = dw["notePlaceholder"])
                PillButton(if (busy) dw["sending"] else dw["send"], {
                    val cost = ShipLines.typedCost(amount)
                    if (cost == null) error = dw["amountProblem"]
                    else act(done = { sending = false }) { actions.sendShipping(sale.invoice, cost, shipNote.trim()) }
                }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
            }
        }
        // a courier for it (migration 162): booked from here, and followed; it marks it as sent once it's picked up
        SaleCourier(sale.invoice, sale.courier, sale.courierCan, seller = true, shared, nav)
        // sending it (migration 93): once it's paid, by the day it's due, then marked as sent with its tracking
        if (sale.paid && sale.sends && sale.courier?.carrying != true) {
            if (sale.sentAt != null && !marking) {
                Text(dw["sentSeller"] + (ShipLines.trackingLine(sale.sentCourier, sale.sentNumber)?.let { " $it" } ?: ""), style = T.body)
                TextLink(dw["editTracking"], {
                    courier = sale.sentCourier.orEmpty()
                    number = sale.sentNumber.orEmpty()
                    marking = true
                })
            } else {
                if (sale.sentAt == null) Text(dw["markTitle"], style = T.strong)
                ShipLines.sendByLine(sale.sendBy, seller = true, state = sale.sendState)?.let {
                    // due today, or late (migration 95)
                    if (sale.sendState == "late") Notice(it) else Text(it, style = if (sale.sendState == "today") T.strong else T.body)
                }
                // late: from when the buyer can cancel it (migration 96)
                if (sale.sentAt == null && sale.sendState == "late") TradeLines.cancelLine(sale.cancelFrom, sale.canCancel, seller = true)?.let { Text(it, style = T.body) }
                Text(dw["markLead"], style = T.small)
                Field(dw["courier"], courier, { courier = it.take(40) }, placeholder = dw["courierPlaceholder"])
                Field(dw["number"], number, { number = it.take(60) })
                PillButton(if (busy) dw["marking"] else if (sale.sentAt != null) dw["saveTracking"] else dw["mark"], {
                    val problem = ShipLines.sentProblem(courier, number, dw)
                    if (problem != null) error = problem
                    else act(done = { marking = false }) { actions.markSent(sale.invoice, courier.trim(), number.trim()) }
                }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
            }
        }
        if (!sale.paid && sale.buyerSaysPaidAt != null) Notice((arrange ?: w)["saysPaid"], ok = true)
        val steps = MineLines.sellerSteps(arrange?.list("steps") ?: mine.paidSteps, parts = shared.category(l.category)?.parts == true, paid = sale.paid)
        steps.forEachIndexed { n, step ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (steps.size > 1) Text("${n + 1}.", style = T.label, modifier = Modifier.widthIn(min = 15.dp))
                Text(step, style = T.muted.copy(color = C.ink))
            }
        }
        // the sale has fallen through (migration 142, the reference site's way): where telling us is up to, and taking it back
        FellThrough.sellerLine(sale.problem, LocalNow.current(), ft)?.let { line ->
            if (sale.problemOpen) Notice(line) else Text(line, style = T.body)
            val id = sale.problem?.id
            if (sale.problemOpen && id != null) {
                PillButton(if (busy) ft["withdrawing"] else ft["withdraw"], { act { actions.withdrawFellThrough(id) } }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            }
        }
        if (!sale.paid) {
            PillButton(if (busy) "…" else (arrange ?: w)["confirmPaid"], { act { actions.confirmPaid(sale.invoice) } }, Modifier.fillMaxWidth(), enabled = !busy)
        }
        val options = sale.fallThrough
        val choices = FellThrough.choices(options, mine.failedReasons, ft)
        if (options?.canTell == true) {
            PillButton(w["fellThrough"], {
                if (!reporting) {
                    reason = choices.firstOrNull { it.from == null }?.reason.orEmpty()
                    note = ""
                }
                reporting = !reporting
            }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
        }
        if (options?.late == true) {
            Text(MemberWords.fill(ft["late"], mapOf("days" to "${FellThrough.APPLY_DAYS}")), style = T.small)
            TextLink(ft["contact"], { nav.open("/contact") })
        }
        if (reporting && options?.canTell == true) {
            Text(ft["title"], style = T.strong)
            Text(if (options.paid) ft["leadPaid"] else ft["lead"], style = T.body)
            Text(ft["why"], style = T.label)
            choices.forEach { c ->
                RadioRow(c.from?.let { "${c.label} ($it)" } ?: c.label, reason == c.reason, enabled = c.from == null) { reason = c.reason }
            }
            LongField(ft["note"], note, { note = it.take(FellThrough.NOTE_MAX) })
            PillButton(if (busy) ft["sending"] else ft["send"], {
                val problem = FellThrough.noteProblem(note, w = shared.words.buy.fellThrough)
                if (problem != null) error = problem
                else if (reason.isNotEmpty()) act { actions.report(sale.invoice, reason, note.trim()) }
            }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy && reason.isNotEmpty())
            Text(w[if (sale.buyOnly) "tellHintSome" else "tellHint"], style = T.small)
        }
        error?.let { Notice(it) }
    }
}

/** The reserve while it's live: lowered, met by selling at the current bid, or removed, until it closes. Never raised. */
@Composable
private fun ReserveBox(l: MyListing, shared: Shared, actions: MineActions) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val mine = shared.words.mine
    val w = mine.reserve
    var reserve by remember(l.id) { mutableStateOf<Double?>(null) }
    var amount by remember(l.id) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var ask by remember(l.id) { mutableStateOf<Pair<Double?, String>?>(null) }
    var said by remember(l.id) { mutableStateOf<Pair<String, Boolean>?>(null) }
    LaunchedEffect(l.id) {
        reserve = try {
            actions.reserve(l.id)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            null
        }
    }
    val r = reserve ?: return
    val typed = BidModel.digits(amount)

    fun change(to: Double?) {
        if (busy) return
        busy = true
        said = null
        scope.launch {
            try {
                val met = actions.setReserve(l.id, to)
                ask = null
                amount = ""
                // removed: there's no reserve to show, so the box goes and the listing says "None"
                said = (if (to == null) w["removed"] else MineLines.lowered(to, met)) to true
                reserve = to
                actions.reload()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                said = member.words(x) to false
            } finally {
                busy = false
            }
        }
    }

    Filled(C.sunSoft, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
        Text(MineLines.reserveTitle(r, l.currentBid >= r), style = T.strong)
        Text(w["line"], style = T.muted.copy(color = C.ink))
        MoneyField(w["placeholder"], amount, { amount = it })
        PillButton(w["lower"], { if (typed > 0 && typed < r) ask = typed to MineLines.lowerAsk(typed) }, Modifier.fillMaxWidth(), enabled = typed > 0 && typed < r)
        if (l.bidCount > 0 && l.currentBid > 0 && l.currentBid < r) {
            PillButton(MineLines.sellAt(l.currentBid), { ask = l.currentBid to MineLines.sellAsk(l.currentBid) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        }
        PillButton(w["remove"], { ask = null to w["removeAsk"] }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
        ask?.let { (to, text) ->
            Filled(C.card, Modifier.fillMaxWidth(), round = 14.dp, pad = PaddingValues(12.dp), gap = 8.dp) {
                Asked(text, style = T.body)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton(if (busy) "…" else mine.decide["yes"], { change(to) }, enabled = !busy, height = 44.dp)
                    PillButton(mine.decide["no"], { ask = null }, kind = ButtonKind.White, height = 44.dp)
                }
            }
        }
        said?.let { (text, ok) -> Notice(text, ok = ok) }
    }
}
