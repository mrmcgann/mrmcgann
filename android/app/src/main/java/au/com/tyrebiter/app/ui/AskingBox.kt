package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.LotMe
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TradeIn
import au.com.tyrebiter.app.data.WatchOfferLines
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.askingView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * An asking-price listing's box (migration 64), the reference site's way: its price, and the seller's contact instead of a
 * bid box. Their number shows only to a signed-in member who asks for it, and "Email the seller" sends the message, the
 * member's name and email to the seller, who replies direct. A business with a store on show can take viewing requests at
 * a day and time it offers, and trade-ins (migration 79), and be asked about its finance while the listing shows its finance offer
 * (migration 163): the email is then about one of those ([startKind] for a screenshot), with the member's checked mobile and a copy if they choose. A member who got the business's offer to the
 * members watching it (migration 84) sees it here while it runs, and "Ask about this offer" starts the email about it, as
 * a business's service tile does ([ask], migration 107). The words are the website's (ASKING_WORDS, ENQUIRY_WORDS,
 * WATCH_OFFER). It only draws until something is pressed, so the screenshots never call the API.
 */
@Composable
fun AskingBox(listing: Listing, me: LotMe?, shared: Shared, nav: Nav, modifier: Modifier = Modifier, startKind: String = "general", ask: AskRequest? = null) {
    val member = LocalMember.current
    val now = LocalNow.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lot = listing.bundle.lot
    val w = shared.words.buy.asking
    var phone by remember(lot.id) { mutableStateOf<Pair<String, String>?>(null) }
    var phoneBusy by remember { mutableStateOf(false) }
    var phoneError by remember { mutableStateOf<String?>(null) }
    var text by remember(lot.id) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Say?>(null) }
    var watchError by remember { mutableStateOf<String?>(null) }
    val e = shared.words.buy.enquiry
    // the business's forms, while its store is on show; the kinds this listing takes (an email always)
    val forms = listing.bundle.seller?.store?.forms
    val kinds = shared.words.buy.enquiryKinds.filter { it.id == "general" || (it.id == "viewing" && forms?.viewing == true) || (it.id == "trade_in" && forms?.tradeIn == true) || (it.id == "finance" && listing.bundle.offers?.finance != null) }
    var kind by remember(lot.id) { mutableStateOf(if (kinds.any { it.id == startKind }) startKind else "general") }
    var day by remember(lot.id) { mutableStateOf(forms?.days?.firstOrNull()?.day ?: "") }
    var time by remember(lot.id) { mutableStateOf(forms?.days?.firstOrNull()?.times?.firstOrNull() ?: "") }
    var trade by remember(lot.id) { mutableStateOf(TradeIn()) }
    var sendPhone by remember { mutableStateOf(false) }
    var copy by remember { mutableStateOf(false) }
    // the email's box, so "Ask about this offer" can take the member there
    val writeFocus = remember { FocusRequester() }
    val writeView = remember { BringIntoViewRequester() }
    // a business's service tile on its listing (migration 107), or one of its offers (migration 163): its trade-in form when it
    // takes them, a finance enquiry while it shows a finance offer, else an email asking about it, ready to send
    LaunchedEffect(ask) {
        val a = ask ?: return@LaunchedEffect
        msg = null
        val trade = a.kind == "trade_in" && kinds.any { it.id == "trade_in" }
        if (trade) {
            kind = "trade_in"
        } else if (a.kind == "finance" && kinds.any { it.id == "finance" }) {
            kind = "finance"
        } else {
            kind = "general"
            text = a.text
        }
        try {
            if (!trade) writeFocus.requestFocus()
            writeView.bringIntoView()
        } catch (_: IllegalStateException) {
            // the email's box isn't on the screen (it always is while the listing can be asked about)
        }
    }
    // how its price shows (migration 164)
    val ways = shared.words.buy.priceWays
    val ask = lot.askingView(shared.words.buy)
    // "Ask about this offer", or for the price: an email about it, ready to send
    fun askAbout(said: String) {
        kind = "general"
        msg = null
        text = said
        scope.launch {
            try {
                writeFocus.requestFocus()
                writeView.bringIntoView()
            } catch (_: IllegalStateException) {
                // the email's box isn't on the screen (it always is while it can be asked about)
            }
        }
    }
    // the business's offer to the members watching it, for a member who got it, while the listing's live (migration 84)
    val offer = me?.takeIf { lot.status == "live" && !it.isSeller }?.watchOffer
        ?.let { BuyLines.watchOfferLines(it, shared.zone(it.state).name, shared.words.buy.watchOffer) }
    // the member's checked mobile, to send if they choose
    val mobile = member.profile?.takeIf { it.mobileVerified && !it.mobile.isNullOrEmpty() }?.mobile?.let { SellLines.phoneShown(it) }
    val ready = when (kind) {
        "viewing" -> day.isNotEmpty() && time.isNotEmpty()
        "trade_in" -> trade.problem(e) == null
        // that they'd like to know is enough
        "finance" -> true
        else -> text.trim().length >= 10
    }

    Column(
        modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(20.dp).testTag("asking-box"),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            // in full; plus GST with the full price under it, just as big (the law asks for that: register section 118); or on
            // application
            if (!ask.onApplication) Text(w["label"], style = T.label)
            Text(ask.price, style = T.d3, modifier = Modifier.testTag("asking-price"))
            ask.full?.let {
                Text(ways["includingLabel"], style = T.label, modifier = Modifier.padding(top = 4.dp))
                Text(it, style = T.d3, modifier = Modifier.testTag("asking-full"))
            }
            if (ask.onApplication) Text(ways["poaLead"], style = T.muted)
            if (lot.nearOffer && !ask.onApplication) Text(w["nearOffer"], style = T.strong.copy(color = C.ink2))
            // a store's sale (migration 67): the price it was for the 28 days before, how much off, and its end
            val sale = lot.sale(now())
            sale?.let {
                Row(Modifier.testTag("asking-was"), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(it.was, style = T.muted)
                    it.off?.let { off -> Tag(off, C.sun) }
                }
            }
            if (lot.status == "live") {
                val listed = BuyLines.listedAgo(lot.startsAt, now())
                if (listed.isNotEmpty()) Text(listed, style = T.small)
            }
            sale?.let { Text(it.ends, style = T.small, modifier = Modifier.testTag("asking-sale-ends")) }
        }
        offer?.let { o ->
            WatchOfferBox(o, shared) { askAbout(o.ask) }
        }
        when {
            lot.status == "sold" -> SoldByOffer(me?.invoiceId, shared, nav)
            lot.status != "live" -> Text(w["closed"], style = T.strong)
            me?.isSeller == true -> Notice(w["own"], ok = true)
            else -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(w["contact"], style = T.title)
                // on application: the email asking for it, ready to send
                if (ask.onApplication) PillButton(ways["poaAsk"], { askAbout(ways["poaAskText"]) }, Modifier.fillMaxWidth().testTag("asking-ask-price"), kind = ButtonKind.Dark)
                if (lot.showPhone) {
                    val shown = phone
                    if (shown != null) {
                        PillButton(shown.first, { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${shown.second}".toUri())) }, Modifier.fillMaxWidth())
                    } else {
                        PillButton(if (phoneBusy) "…" else if (member.signedIn) w["phone"] else w["phoneSignIn"], {
                            if (!member.signedIn) {
                                nav.signIn(Route.Listing(lot.id))
                                return@PillButton
                            }
                            phoneBusy = true
                            phoneError = null
                            scope.launch {
                                try {
                                    phone = member.api.sellerPhone(lot.id)
                                } catch (c: CancellationException) {
                                    throw c
                                } catch (x: Exception) {
                                    phoneError = member.words(x)
                                } finally {
                                    phoneBusy = false
                                }
                            }
                        }, Modifier.fillMaxWidth(), enabled = !phoneBusy)
                    }
                    Text(w["phoneNote"], style = T.small)
                    phoneError?.let { Notice(it) }
                } else {
                    Text(w["emailOnly"], style = T.muted)
                }
                if (kinds.size > 1) {
                    ChipWrap(kinds.map { it.id to it.label }, kind, Modifier.testTag("enquiry-kinds")) { kind = it; msg = null }
                }
                when (kind) {
                    "viewing" -> {
                        forms?.note?.takeIf { it.isNotEmpty() }?.let { note ->
                            Text(note, style = T.small.copy(color = C.ink), modifier = Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.field)).padding(12.dp))
                        }
                        Text(e["viewingLead"], style = T.small)
                        val days = forms?.days.orEmpty()
                        if (days.isNotEmpty()) {
                            Text(e["day"], style = T.label)
                            SelectBox(e["day"], days.map { FilterOption(it.day, BuyLines.enquiryDay(it.day)) }, day, Modifier.fillMaxWidth().testTag("enquiry-day")) { d ->
                                day = d
                                val offered = days.firstOrNull { it.day == d }?.times.orEmpty()
                                if (time !in offered) time = offered.firstOrNull() ?: ""
                            }
                            Text(e["time"], style = T.label)
                            SelectBox(e["time"], days.firstOrNull { it.day == day }?.times.orEmpty().map { FilterOption(it, BuyLines.enquiryTime(it)) }, time,
                                Modifier.fillMaxWidth().testTag("enquiry-time")) { time = it }
                            Text(e["zone"].replace("{city}", shared.zone(forms?.state).name), style = T.small)
                        } else {
                            Notice(e["noTimes"])
                        }
                    }
                    "trade_in" -> {
                        Text(e["tradeLead"], style = T.small)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Field(e["year"], trade.year, { trade = trade.copy(year = it.take(4)) }, Modifier.width(96.dp), kind = FieldKind.Number)
                            Field(e["make"], trade.make, { trade = trade.copy(make = it.take(40)) }, Modifier.weight(1f))
                        }
                        Field(e["model"], trade.model, { trade = trade.copy(model = it.take(60)) }, Modifier.fillMaxWidth())
                        Field(e["km"], trade.km, { trade = trade.copy(km = it.take(9)) }, Modifier.fillMaxWidth(), kind = FieldKind.Number)
                        Field(e["rego"], trade.rego, { trade = trade.copy(rego = it.take(10)) }, Modifier.fillMaxWidth())
                    }
                    "finance" -> Text(e["financeLead"], style = T.small)
                }
                Text(if (kind == "general") w["email"] else e["more"], style = T.label)
                WriteBox(text, { text = it.take(2000) }, if (kind == "general") w["email"] else e["more"], Modifier.focusRequester(writeFocus).bringIntoViewRequester(writeView),
                    placeholder = if (kind != "general") "" else if (ask.onApplication) ways["poaHint"] else w["emailHint"], minLines = if (kind == "general") 4 else 2)
                Text(w["emailLead"], style = T.small)
                if (member.signedIn && mobile != null) SwitchRow(e["phone"].replace("{mobile}", mobile), sendPhone) { sendPhone = it }
                if (member.signedIn) SwitchRow(e["copy"], copy) { copy = it }
                msg?.let { Notice(it.text, ok = it.ok) }
                val notReady = member.signedIn && !ready
                val sendLabel = when (kind) { "viewing" -> e["sendViewing"]; "trade_in" -> e["sendTrade"]; "finance" -> e["sendFinance"]; else -> w["send"] }
                PillButton(if (busy) "Sending…" else if (member.signedIn) sendLabel else w["emailSignIn"], {
                    if (!member.signedIn) {
                        nav.signIn(Route.Listing(lot.id))
                        return@PillButton
                    }
                    if (kind == "trade_in") trade.problem(e)?.let { msg = Say(false, it); return@PillButton }
                    busy = true
                    msg = null
                    val sending = kind
                    scope.launch {
                        try {
                            val t = TradeIn(trade.year.trim(), trade.make.trim(), trade.model.trim(), trade.km.filter { it != ',' && it != ' ' }, trade.rego.trim())
                            val sent = member.api.emailSeller(
                                lot.id, text, sending, viewing = if (sending == "viewing") day to time else null, trade = if (sending == "trade_in") t else null,
                                phone = sendPhone && mobile != null, copy = copy,
                            )
                            val said = when (sending) { "viewing" -> e["sentViewing"]; "trade_in" -> e["sentTrade"]; "finance" -> e["sentFinance"]; else -> w["sent"] }
                            msg = Say(true, if (sent.watched) "$said ${e["watched"]}" else said)
                            text = ""
                            if (sending == "trade_in") trade = TradeIn()
                            if (sent.watched) member.load()
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            msg = Say(false, member.words(x))
                        } finally {
                            busy = false
                        }
                    }
                }, enabled = !busy && !notReady, height = 48.dp)
            }
        }
        val watching = lot.id in member.watched
        PillButton(shared.words.buy.lot[if (watching) "watching" else "watch"], {
            if (!member.signedIn) nav.signIn(Route.Listing(lot.id)) else scope.launch { watchError = member.toggleWatch(lot.id) }
        }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = if (watching) Ico.HeartOn else Ico.Heart)
        watchError?.let { Notice(it) }
    }
}

/** Its seller accepted an offer (migration 150): bought, for its buyer; for anyone else, what it sold for stays between the
 *  two of them. */
@Composable
private fun SoldByOffer(invoice: String?, shared: Shared, nav: Nav) {
    val buy = shared.words.buy
    Filled(if (invoice != null) C.mint else C.panel, Modifier.fillMaxWidth().testTag("asking-sold")) {
        if (invoice != null) {
            Text(BuyLines.soldLine(true, null), style = T.strong)
            PillButton(buy.seePurchase, { nav.go(Route.Purchase(invoice)) }, kind = ButtonKind.Dark, height = 48.dp)
        } else {
            Text(buy.soldByOffer["title"], style = T.strong)
            Text(buy.soldByOffer["line"], style = T.muted)
        }
    }
}

/** The business's offer (the website's WatchOfferView): its price and how much off the asking price it is now, or what's
 *  included; when it ends; what it is; and "Ask about this offer". */
@Composable
fun WatchOfferBox(o: WatchOfferLines, shared: Shared, ask: () -> Unit) {
    val words = shared.words.buy.watchOffer
    Filled(C.mint, Modifier.fillMaxWidth().testTag("watch-offer"), gap = 4.dp) {
        Text(o.title, style = T.title, modifier = Modifier.semantics { heading() })
        if (o.price != null) {
            Text(words["price"], style = T.label, modifier = Modifier.padding(top = 4.dp))
            Text(o.price, style = T.d3.copy(fontSize = 26.sp), modifier = Modifier.testTag("watch-offer-price"))
            o.off?.let { Text(it, style = T.strong) }
        } else {
            Text(o.extraLabel, style = T.label, modifier = Modifier.padding(top = 4.dp))
            o.extra?.let { Text(it, style = T.title, modifier = Modifier.testTag("watch-offer-extra")) }
        }
        Text(o.ends, style = T.muted.copy(color = C.ink), modifier = Modifier.padding(top = 4.dp))
        Text(words["note"], style = T.small.copy(color = C.ink2))
        PillButton(words["ask"], ask, Modifier.padding(top = 8.dp).testTag("watch-offer-ask"), kind = ButtonKind.Dark, height = 44.dp)
    }
}

/** Buying safely, for an asking price: the sale is between the buyer and the seller. */
@Composable
fun AskingSafe(lotId: Long, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.buy.asking
    Filled(C.panel, modifier.fillMaxWidth(), gap = 6.dp) {
        Text(w["safeTitle"], style = T.title)
        Text(w["buying"], style = T.small)
        Bullets(w.list("safety"))
        ReportButton(lotId, shared, nav)
    }
}
