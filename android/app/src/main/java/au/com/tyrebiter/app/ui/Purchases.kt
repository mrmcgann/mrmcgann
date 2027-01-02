package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.FeedbackRow
import au.com.tyrebiter.app.data.FeedbackWords
import au.com.tyrebiter.app.data.FellThrough
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.NotFound
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.PurchaseItem
import au.com.tyrebiter.app.data.SaleFeedback
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TradeLines
import au.com.tyrebiter.app.data.answerFellThrough
import au.com.tyrebiter.app.data.cancelSale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** What they've won and bought: each purchase, and where it's up to (pay the seller, you've paid, paid). */
@Composable
fun PurchasesScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<PurchaseItem>?>(null) }
    var failed by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            list = member.api.purchases()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (list == null) failed = true
            member.words(x)
        }
    }

    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.buy.purchase["back"], nav)
        Refreshable(::load) { PurchasesContent(list, failed, shared, nav) { scope.launch { load() } } }
    }
}

@Composable
fun PurchasesContent(list: List<PurchaseItem>?, failed: Boolean, shared: Shared, nav: Nav, retry: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(shared.words.account.purchasesTitle, style = T.d2, modifier = Modifier.semantics { heading() })
        when {
            list != null -> {
                if (list.isEmpty()) Text(shared.words.account.purchasesEmpty, style = T.body.copy(color = C.muted))
                list.forEach { p ->
                    val (tone, words) = p.tag
                    Filled(
                        C.bg,
                        Modifier.fillMaxWidth().border(2.dp, Tone.of(tone), RoundedCornerShape(Shape.soft)).clip(RoundedCornerShape(Shape.soft))
                            .clickable(role = Role.Button) { nav.go(Route.Purchase(p.id)) },
                        gap = 6.dp,
                    ) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(p.ref, style = T.strong, modifier = Modifier.weight(1f))
                            Tag(words, Tone.of(tone), ink = Tone.on(tone))
                        }
                        Text(p.what, style = T.title)
                        Text("${MemberWords.moneyAuto(p.shownTotal)} · ${MemberWords.dateLong(p.createdAt)}", style = T.muted)
                    }
                }
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
        Box(Modifier.heightIn(min = 40.dp))
    }
}

/**
 * A purchase: the buyer pays the seller directly, into the account shown here (with the scam warning), says when they've
 * paid, gets the seller's details and the pick-up address once it's paid, and leaves feedback. A record, not a tax
 * invoice: we aren't the seller, and add nothing to the price.
 */
@Composable
fun PurchaseScreen(id: String, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var state by remember(id) { mutableStateOf<Load<PurchaseDetail>>(Load.Loading) }

    suspend fun load() {
        state = try {
            Load.Ready(member.api.purchase(id))
        } catch (c: CancellationException) {
            throw c
        } catch (_: NotFound) {
            Load.Missing
        } catch (x: Exception) {
            (state as? Load.Ready) ?: if (x is ApiFailure && x.status == 404) Load.Missing else Load.Failed.also { member.words(x) }
        }
    }

    LaunchedEffect(id) { load() }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.buy.purchase["back"], nav)
        when (val s = state) {
            Load.Loading -> Loading()
            Load.Failed -> CantReach({ scope.launch { load() } }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            Load.Missing -> Empty("We couldn't find that purchase.", "It may be under another account. Your purchases are all in My Tyrebiter.", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) {
                PillButton("Go back", nav.back)
            }
            is Load.Ready<PurchaseDetail> -> Refreshable(::load) {
                PurchaseContent(s.value, shared, nav, saidPaid = {
                    member.api.saidPaid(s.value.purchase.id)
                    load()
                }, cancelSale = {
                    member.api.cancelSale(s.value.purchase.id)
                    load()
                }, chooseDelivery = { body ->
                    member.api.chooseDelivery(s.value.purchase.id, body)
                    load()
                }, answerFellThrough = { problem, agree, note ->
                    member.api.answerFellThrough(problem, agree, note)
                    load()
                }) { scope.launch { load() } }
            }
        }
    }
}

@Composable
fun PurchaseContent(
    d: PurchaseDetail, shared: Shared, nav: Nav, saidPaid: suspend () -> Unit,
    /** How they'll get it, chosen here once (an auction's winner, migration 90). */
    chooseDelivery: suspend (Map<String, JsonElement>) -> Unit = {},
    /** Cancelling one that isn't sent a week after its payment (migration 96). */
    cancelSale: suspend () -> Unit = {},
    /** Answering the seller who told us it isn't going ahead (migration 142). */
    answerFellThrough: suspend (problemId: Long, agree: Boolean, note: String) -> Unit = { _, _, _ -> },
    changed: () -> Unit,
) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val words = shared.words.buy
    val w = words.purchase
    val p = d.purchase
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Text("${d.lot.title}.", style = T.d2, modifier = Modifier.semantics { heading() })
        Panel {
            Text(BuyLines.purchaseRecord(p.ref), style = T.title)
            // several from a Buy Now only listing (migration 89): how many, and the price each
            val each = p.unitPrice
            Text(if (p.quantity > 1 && each != null) BuyLines.purchaseBoughtSome(d.who, p.quantity, each, p.price) else BuyLines.purchaseBought(d.who, p.price), style = T.body)
            Text("${BuyLines.purchaseGst(d.lot.gstStatus == "inc")} Listing #${p.lotId}.", style = T.small)
            TextLink("See the listing", { nav.go(Route.Listing(p.lotId)) })
        }

        // the seller says it isn't going ahead (migration 142, the reference site's way): what they say, and the buyer's answer
        d.problem?.let { problem -> FellThroughBox(problem, d.toPay, words.fellThrough) { agree, note -> answerFellThrough(problem.id, agree, note) } }

        // how they're getting it (migration 90): chosen as they bought, or chosen here once; a week on and not sent,
        // cancelled here (migration 96)
        if (!d.cancelled && (d.contacts?.delivery != null || (d.awaiting && d.choices.isNotEmpty()))) {
            PurchaseDelivery(
                d, words.delivery, chooseDelivery, cancelWords = words.cancel, cancel = cancelSale,
                courier = { SaleCourier(d.purchase.id, d.contacts?.courier, d.contacts?.courierCan, seller = false, shared, nav) },
            ) { member.words(it) }
        }
        // a vehicle (migration 157): search the PPSR with its VIN just before paying, and what its background check says
        val background = d.background?.takeIf { d.awaiting }
        background?.let { PurchaseBackground(it, shared, nav) }
        val stolen = background?.check?.isStolen == true
        // the seller's account to pay into; or, when the two of them arrange it (migration 150: an asking price sold by an
        // offer, or neither a bank transfer nor PayID taken), how that goes
        val pay = d.contacts?.pay
        val arrange = words.arrange.takeIf { pay == null && d.contacts?.arrange == true }
        if (d.awaiting && !stolen && (pay != null || arrange != null)) {
            Filled(C.sun, Modifier.fillMaxWidth(), pad = PaddingValues(20.dp), gap = 14.dp) {
                Text(BuyLines.purchasePay(d.who, d.toPay, p.dueAt), style = T.h)
                if (arrange != null) Text(arrange["lead"], style = T.body, modifier = Modifier.testTag("pay-arrange"))
                // the account's changed since they bought it: ring the seller first (migration 181)
                pay?.note(w)?.let { Notice(it) }
                if (pay != null && !pay.gone) Filled(C.card, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(horizontal = 14.dp), gap = 0.dp) {
                    PayRow("Account name", pay.accountName)
                    PayRow("BSB", pay.bsb)
                    PayRow("Account number", pay.accountNumber)
                    pay.payid?.takeIf { it.isNotEmpty() }?.let { PayRow("Or PayID", it) }
                    PayRow("Reference", p.ref, last = true)
                }
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("Scam warning: ") }
                        append(if (arrange != null) arrange["warning"] else words.payWarning)
                    },
                    style = T.small.copy(color = C.badInk),
                    modifier = Modifier.fillMaxWidth().background(C.badBg, RoundedCornerShape(Shape.field)).padding(12.dp),
                )
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    (arrange?.list("steps") ?: words.paySteps).forEachIndexed { n, step ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("${n + 1}.", style = T.label, modifier = Modifier.widthIn(min = 15.dp))
                            Text(step, style = T.muted.copy(color = C.ink))
                        }
                    }
                }
                if (p.buyerSaysPaidAt != null) {
                    Notice(w["saidPaid"], ok = true)
                } else {
                    PillButton(if (busy) "One moment…" else w["iPaid"], {
                        busy = true
                        error = null
                        scope.launch {
                            try {
                                saidPaid()
                            } catch (c: CancellationException) {
                                throw c
                            } catch (x: Exception) {
                                error = member.words(x)
                            } finally {
                                busy = false
                            }
                        }
                    }, enabled = !busy)
                    error?.let { Notice(it) }
                }
            }
        }
        if (d.awaiting && !stolen && pay == null && arrange == null) Notice(w["noAccount"])
        // a sale the buyer or our team cancelled (migration 96): who, and the refund the seller owes
        val c = d.contacts
        if (d.cancelled && c?.cancelledBy != null) {
            val cw = words.cancel
            Filled(C.badBg, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(16.dp), gap = 6.dp) {
                Text(cw["cancelledTitle"], style = T.strong.copy(color = C.badInk))
                Text(FellThrough.cancelledLine(d.problem, c.cancelledDay, seller = false, w = words.fellThrough)
                    ?: TradeLines.cancelledLine(c.cancelledDay, c.cancelledBy, seller = false, reason = p.cancelReason), style = T.body.copy(color = C.badInk))
                TradeLines.refundLine(c.refundDue, c.refundedDay, seller = false)?.let { Text(it, style = T.body.copy(color = C.badInk)) }
                if (c.refundDue != null && c.dispute == null) Text(cw["notBack"], style = T.small.copy(color = C.badInk))
            }
        }
        val seller = d.contacts?.seller
        if ((d.awaiting || d.paid || (d.cancelled && c?.cancelledBy != null)) && seller != null) {
            val context = LocalContext.current
            Filled(C.panel, Modifier.fillMaxWidth(), gap = 6.dp) {
                Text(w["seller"], style = T.strong)
                Text(seller.company?.takeIf { it.isNotEmpty() }?.let { "$it (${seller.name})" } ?: seller.name, style = T.body)
                seller.mobile?.takeIf { it.isNotEmpty() }?.let { mobile ->
                    // shown as words too: a phone link may do nothing on some devices
                    TextLink(SellLines.phoneShown(mobile), { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${mobile.filter { it.isDigit() || it == '+' }}".toUri())) } })
                }
                seller.email?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
            }
        }
        if (d.paid) {
            val pickup = d.contacts?.pickup
            Filled(C.okBg, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(16.dp), gap = 6.dp) {
                Text(w["paid"], style = T.strong.copy(color = C.okInk))
                if (pickup != null && !pickup.address.isNullOrEmpty()) Text(BuyLines.purchasePickup(pickup.address, pickup.notes), style = T.body.copy(color = C.okInk))
                // nobody registers parts or gear
                if (shared.category(d.lot.category)?.parts != true) Text(w["rego"], style = T.small.copy(color = C.okInk))
            }
        }
        if (d.cancelled && c?.cancelledBy == null) Notice(BuyLines.purchaseCancelled(p.cancelReason == "buyer_default"))
        // its dispute report (migration 96): where the latest is up to, and filing one while it can be
        val dw = words.dispute
        val report = c?.dispute
        TradeLines.disputeLine(report, seller = false, words = dw)?.let { line ->
            Filled(C.panel, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(16.dp), gap = 6.dp) {
                Text(dw["heading"], style = T.strong)
                Text(line, style = T.body)
                report?.let { TextLink(dw["see"], { nav.push(Route.Dispute(it.id)) }) }
            }
        }
        if (d.canFileDispute()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(dw["fileLead"], style = T.small)
                TextLink(dw["file"], { nav.push(Route.FileDispute(p.id)) })
            }
        }
        // feedback both ways: once it's paid for, or after a sale that fell through
        val fb = d.feedback
        if (fb != null && (d.paid || d.cancelled)) FeedbackBox(p.id, fb, "the seller", shared, nav, changed)
        Box(Modifier.heightIn(min = 40.dp))
    }
}

@Composable
private fun PayRow(label: String, value: String, last: Boolean = false) {
    Column {
        Ends(Modifier.padding(vertical = 10.dp), align = Alignment.CenterVertically, first = { Text(label, style = T.muted) }) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(value, style = T.strong, modifier = Modifier.weight(1f, fill = false))
                CopyButton(value, label)
            }
        }
        if (!last) HorizontalDivider(color = C.line)
    }
}

/**
 * After a sale: the feedback the member leaves the other person (and changes for 30 days), and what they left the
 * member, with one reply and a report to our team.
 */
@Composable
fun FeedbackBox(invoiceId: String, view: SaleFeedback, other: String, shared: Shared, nav: Nav, changed: () -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val now = LocalNow.current
    val words = shared.words.feedback
    val max = words.commentMax
    val open = view.open(now())
    var editing by remember { mutableStateOf(false) }
    var rating by remember(view) { mutableStateOf(view.mine?.rating.orEmpty()) }
    var comment by remember(view) { mutableStateOf(view.mine?.comment.orEmpty()) }
    var reply by remember { mutableStateOf("") }
    var report by remember { mutableStateOf("") }
    var reporting by remember { mutableStateOf(false) }
    var rules by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun go(problem: String?, call: suspend () -> Unit) {
        if (problem != null) {
            error = problem
            return
        }
        busy = true
        error = null
        scope.launch {
            try {
                call()
                editing = false
                reply = ""
                report = ""
                changed()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    Filled(C.panel, Modifier.fillMaxWidth(), gap = 14.dp) {
        Text("Feedback", style = T.title, modifier = Modifier.semantics { heading() })
        if (!view.hasName && view.mine == null && open) {
            Text("First, choose your member name (it goes with your feedback).", style = T.muted.copy(color = C.ink))
            PillButton("Choose a member name", { nav.go(Route.Details) }, kind = ButtonKind.White)
        }
        val mine = view.mine
        if (mine != null && !editing) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Your feedback for $other:", style = T.muted)
                RatedLine(words, mine.rating, mine.comment)
                if (mine.removedAt != null) {
                    Text("We took it down: ${mine.removedReason.orEmpty()}", style = T.muted)
                } else if (view.canChange(now(), words.changeDays)) {
                    TextLink("Change it", {
                        rating = mine.rating
                        comment = mine.comment
                        editing = true
                    })
                }
            }
        }
        if ((mine == null && open && view.hasName) || editing) {
            ChipRow(words.ratings.map { it.key to it.label }, rating) { rating = it }
            Text("A few words about the trade", style = T.label)
            WriteBox(comment, { comment = it.take(max) }, "A few words about the trade")
            Text(
                "${max - comment.length} characters left. Anyone can read it on ${if (other == "the seller") "their" else "the buyer's"} profile. You can change it for ${words.changeDays} days.",
                style = T.small,
            )
            TextLink(if (rules) "Hide the feedback rules" else "The feedback rules", { rules = !rules })
            if (rules) Bullets(words.rules)
            PillButton(if (busy) "Sending…" else if (mine != null) "Save my feedback" else "Leave feedback", {
                go(if (rating.isEmpty()) words.ask["rating"] else BuyLines.commentProblem(comment, max)) { member.api.leaveFeedback(invoiceId, rating, comment) }
            }, Modifier.fillMaxWidth(), enabled = !busy)
        }
        if (mine == null && !open) Text("Feedback for this sale has closed.", style = T.muted)
        view.theirs?.let { t ->
            Theirs(
                t, other, words, reply, { reply = it.take(max) }, report, { report = it.take(1000) }, reporting, { reporting = it }, busy,
                sendReply = { go(if (reply.isBlank()) words.ask["reply"] else BuyLines.commentProblem(reply, max)) { member.api.replyFeedback(t.id, reply) } },
                sendReport = { go(if (report.trim().length < 10) words.ask["report"] else null) { member.api.reportFeedback(t.id, report) } },
            )
        }
        error?.let { Notice(it) }
        TextLink("How feedback works ›", { nav.open("/help#h-feedback") })
    }
}

/** A rating's tag and the words that came with it. */
@Composable
private fun RatedLine(words: FeedbackWords, key: String, text: String) {
    val r = words.rating(key)
    val tone = r?.tone ?: "var(--panel2)"
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Tag(r?.label ?: key, Tone.of(tone), ink = Tone.on(tone))
        Text(text, style = T.body)
    }
}

/** What the other person left the member: one reply, and a report to our team. */
@Composable
private fun Theirs(
    t: FeedbackRow, other: String, words: FeedbackWords, reply: String, setReply: (String) -> Unit, report: String, setReport: (String) -> Unit,
    reporting: Boolean, setReporting: (Boolean) -> Unit, busy: Boolean, sendReply: () -> Unit, sendReport: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        HorizontalDivider(color = C.line)
        Text("${if (other == "the seller") "The seller's" else "The buyer's"} feedback for you (${MemberWords.dateLong(t.createdAt)}):", style = T.muted)
        if (t.removedAt != null) {
            Text("We took it down: ${t.removedReason.orEmpty()}", style = T.muted)
        } else {
            RatedLine(words, t.rating, t.comment)
            val r = t.reply
            if (r != null) {
                Text("Your reply: $r", style = T.muted)
            } else {
                WriteBox(reply, setReply, "Your reply", placeholder = "Reply (once, and anyone can read it)", minLines = 1)
                PillButton("Reply", sendReply, kind = ButtonKind.White, enabled = !busy, height = 46.dp)
            }
            val at = t.reportedAt
            if (at != null) {
                Text("You reported it on ${MemberWords.dateLong(at)}. ${words.promise}", style = T.small)
            } else {
                TextLink("Report it to our team", { setReporting(!reporting) })
                if (reporting) {
                    Text("${words.notRemoved} ${words.promise}", style = T.small)
                    WriteBox(report, setReport, "Which rule it breaks, and why", placeholder = "Which rule it breaks, and why")
                    PillButton("Send the report", sendReport, kind = ButtonKind.White, enabled = !busy)
                }
            }
        }
    }
}
