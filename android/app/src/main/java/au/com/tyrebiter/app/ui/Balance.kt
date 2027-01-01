package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.AutoPayLines
import au.com.tyrebiter.app.data.Balance
import au.com.tyrebiter.app.data.BalanceRules
import au.com.tyrebiter.app.data.Bank
import au.com.tyrebiter.app.data.Cashout
import au.com.tyrebiter.app.data.FeeRefund
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.SavedCard
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Topup
import au.com.tyrebiter.app.data.refunds
import au.com.tyrebiter.app.data.savedCardTopUp
import au.com.tyrebiter.app.data.savedCards
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** An amount with its sign: "$20", "−$5.50". */
private fun signed(n: Double) = if (n < 0) "−" + MemberWords.moneyAuto(-n) else MemberWords.moneyAuto(n)

/** Dollars typed into a box, the way the website reads them (Number() on the digits and the point, to the cent). */
fun dollars(text: String): Double {
    val t = text.filter { it.isDigit() || it == '.' }
    return MemberWords.round2(if (t.isEmpty()) 0.0 else t.toDoubleOrNull() ?: Double.NaN).takeUnless { it.isNaN() } ?: 0.0
}

/**
 * How to pay us by bank transfer or PayID: the exact amount, the reference that matches it to the member, our account,
 * each with a copy button, and the warning to check before paying (our details never change by email).
 */
@Composable
fun PayBox(shared: Shared, amount: Double, reference: String, bank: Bank, note: String? = null) {
    val check = shared.words.balance.check
    val rows = buildList {
        add(Triple("Amount", MemberWords.money(amount, cents = MemberWords.jsRound(amount) != amount), MemberWords.plain(amount)))
        add(Triple("Reference", reference, reference))
        add(Triple("Account name", bank.name, bank.name))
        add(Triple("BSB", bank.bsb, bank.bsb.filter(Char::isDigit)))
        add(Triple("Account number", bank.account, bank.account.filter(Char::isDigit)))
        if (!bank.payId.isNullOrEmpty()) add(Triple("Or PayID", bank.payId, bank.payId))
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach { (k, v, copy) ->
            val highlight = k == "Reference"
            Filled(if (highlight) C.sunSoft else C.panel, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(k, style = T.small)
                        SelectionContainer { Text(v, style = if (highlight) T.h.copy(fontSize = 20.sp) else T.strong) }
                    }
                    CopyButton(copy, k)
                }
            }
        }
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontFamily = Jakarta, fontWeight = T.label.fontWeight, fontSize = T.label.fontSize)) { append(check.getOrElse(0) { "" }) }
                append(check.getOrElse(1) { "" })
            },
            style = T.small.copy(color = C.badInk),
            modifier = Modifier.fillMaxWidth().background(C.badBg, RoundedCornerShape(Shape.field)).padding(12.dp),
        )
        if (!note.isNullOrEmpty()) Text(note, style = T.small)
    }
}

/**
 * Topping up the balance (migration 50): how much, how to pay, and the fee before paying. PayID or a bank transfer shows
 * our details and the reference that matches it; a card is paid in Stripe's own card sheet (we never see the card), or
 * at once in test mode without Stripe; or (migration 132) a saved card in a tap, the phone's fingerprint, face or lock
 * asked first, as the reference site's app asks. Joining's last step and the balance screen (`manage`: Saved cards, from there).
 * `done(paid)`: on the balance now, or waiting for the transfer.
 */
@Composable
fun TopUpBox(
    shared: Shared, compact: Boolean = false, settings: Map<String, kotlinx.serialization.json.JsonElement>? = null, manage: (() -> Unit)? = null,
    // the balance now: in debt, what's owed can be paid exactly, below the usual least (migration 133, as the reference site's)
    balance: Double? = null,
    done: (Boolean) -> Unit,
) {
    val member = LocalMember.current
    val cards = LocalCardPayer.current
    val scope = rememberCoroutineScope()
    val cw = shared.words.cards
    // the member's saved cards in date, the one used last first (none where there's no card sheet: the screenshots),
    // and the one chosen: null is the one used last, 0 a new card in Stripe's sheet
    var saved by remember { mutableStateOf<List<SavedCard>>(emptyList()) }
    var pick by rememberSaveable { mutableStateOf<Long?>(null) }
    // what to tell them while their bank's still processing it
    var note by remember { mutableStateOf<String?>(null) }
    // the rules the screen has (or the website's defaults until they're read), and the least top-up to start with
    var rules by remember { mutableStateOf(settings?.let { BalanceRules(it) } ?: BalanceRules()) }
    var amount by rememberSaveable { mutableStateOf(MemberWords.plain(rules.minTopup)) }
    var method by rememberSaveable { mutableStateOf<String?>(null) }
    var waiting by remember { mutableStateOf<Topup?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val config = member.me?.config
    val bank = config?.bank?.takeIf { it.ready }
    // a card (Stripe's card sheet, or test mode), PayID and a bank transfer, as they're set up
    val methods = buildList {
        if (config?.testMode == true || (config?.stripe == true && !config.stripeKey.isNullOrEmpty())) add("card")
        if (bank != null && !bank.payId.isNullOrEmpty()) add("payid")
        if (bank != null) add("bank")
    }
    // the way they chose, else the first there is: never a card first while cards can't be taken
    val chosen = method?.takeIf { it in methods } ?: (if (config?.cardsDown != null) methods.firstOrNull { it != "card" } else null) ?: methods.firstOrNull()
    val savedCard = if (pick == 0L) null else saved.firstOrNull { it.id == pick } ?: saved.firstOrNull()
    val n = dollars(amount)
    // the least that can go on (what's owed, when that's less than the usual least), and what's owed if it fits one top-up
    val least = rules.least(balance)
    val owed = balance?.takeIf { it < 0 }?.let { MemberWords.round2(-it) }?.takeIf { it <= rules.maxTopup }
    val ok = n >= least && n <= rules.maxTopup
    val fee = if (ok) rules.fee(n) else 0.0

    LaunchedEffect(settings) {
        val before = rules.minTopup
        if (settings == null) {
            try {
                rules = member.api.balance().rules
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                // the website's defaults, then
            }
        } else {
            rules = BalanceRules(settings)
        }
        member.minTopup = rules.minTopup
        // still the starting amount: the real least top-up
        if (amount.isEmpty() || amount == MemberWords.plain(before)) amount = MemberWords.plain(maxOf(owed ?: rules.minTopup, rules.least(balance)))
    }
    LaunchedEffect(cards, "card" in methods) {
        if (cards !== NoCards && "card" in methods) {
            saved = try {
                member.api.savedCards().payable
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                saved
            }
        }
    }

    val w = waiting
    if (w != null && bank != null) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Send ${MemberWords.moneyAuto(w.total)} with the reference ${w.reference}.", style = T.strong)
            PayBox(shared, w.total, w.reference, bank, shared.words.balance.arrives)
            TextLink("Top up a different way", { waiting = null })
        }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("How much", style = T.label)
        val chips = (listOfNotNull(owed) + listOf(rules.minTopup, 20.0, 50.0, 100.0)).filter { it >= least }.distinct()
        ChipRow(chips.map { it to MemberWords.moneyAuto(it) }, n) { amount = MemberWords.plain(it) }
        Field("Amount in dollars", amount, { amount = it }, kind = FieldKind.Decimal)
        if (methods.isNotEmpty()) {
            Text("Pay by", style = T.label)
            ChipRow(methods.map { it to (shared.words.balance.methods[it] ?: it) }, chosen ?: "") { method = it }
        }
        if ("card" in methods) CardsDown(shared)
        if (chosen == "card" && saved.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(cw.payWord("which"), style = T.label)
                saved.forEach { c -> RadioRow(c.name, savedCard?.id == c.id, under = cw.line(c)) { pick = c.id } }
                RadioRow(cw.payWord(if (config?.googlePayOn != null) "newGoogle" else "newCard"), savedCard == null) { pick = 0L }
            }
        }
        if (chosen == "card" && manage != null) TextLink((if (saved.isEmpty()) cw.payWord("save") else cw.payWord("manage")) + " ›", manage)
        Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
            SumRow("Onto your balance", if (ok) MemberWords.moneyAuto(n) else "–")
            SumRow("Top-up fee", if (ok) MemberWords.moneyAuto(fee) else "–")
            HorizontalDivider(color = C.line)
            SumRow("You pay", if (ok) MemberWords.moneyAuto(n + fee) else "–", strong = true)
            Text("${rules.feeLine} Including GST.", style = T.small)
        }
        error?.let { Notice(it) }
        note?.let { Notice(it, ok = true) }
        if (methods.isEmpty()) Notice("Topping up isn't available right now. Try again soon.")
        PillButton(
            if (busy) "One moment…" else if (ok) "Top up ${MemberWords.moneyAuto(n)}" else "Top up",
            {
                if (!ok) {
                    error = if (n < least) "Top up at least ${MemberWords.moneyAuto(least)}." else "Top up at most ${MemberWords.moneyAuto(rules.maxTopup)} at a time."
                    return@PillButton
                }
                val how = chosen ?: return@PillButton
                busy = true
                error = null
                note = null
                val card = savedCard
                scope.launch {
                    try {
                        if (how == "card" && card != null) {
                            // a saved card: the phone's own check first, then charged; the bank's own check in Stripe's
                            // screen when it wants one, then recorded once Stripe says it's paid (its webhook records it too)
                            val reason = cw.payWord("reason", mapOf("amount" to MemberWords.moneyAuto(n + fee), "card" to card.name))
                            if (!cards.confirm(cw.payWord("promptTitle"), reason)) return@launch
                            val r = member.api.savedCardTopUp(n, card.id)
                            val secret = r.clientSecret
                            val key = config?.stripeKey
                            when {
                                r.paid -> done(true)
                                r.authenticate && secret != null && !key.isNullOrEmpty() -> when (val outcome = cards.authenticate(key, secret)) {
                                    CardOutcome.Paid -> {
                                        val ok = r.intentId?.let { runCatching { member.api.confirmCardTopUp(it) }.getOrDefault(false) } ?: false
                                        if (ok) done(true) else note = cw.payWord("through")
                                    }
                                    CardOutcome.Cancelled -> {}
                                    is CardOutcome.Failed -> error = outcome.message
                                }
                                r.processing -> note = r.said
                                else -> error = "We couldn't reach Tyrebiter. Check your connection and try again."
                            }
                            return@launch
                        }
                        if (how == "card") {
                            // Stripe's card sheet, then the top-up recorded once Stripe says it's paid (its webhook records it too)
                            val sheet = member.api.cardTopUp(n)
                            val secret = sheet.clientSecret
                            val key = config?.stripeKey
                            when {
                                sheet.paid -> done(true)
                                secret == null || key.isNullOrEmpty() -> error = "Card top-ups aren't available right now. Use PayID or a bank transfer."
                                else -> when (val outcome = cards.pay(key, secret, config?.googlePayOn)) {
                                    CardOutcome.Paid -> {
                                        sheet.intentId?.let { runCatching { member.api.confirmCardTopUp(it) } }
                                        done(true)
                                    }
                                    CardOutcome.Cancelled -> {}
                                    is CardOutcome.Failed -> error = outcome.message
                                }
                            }
                            return@launch
                        }
                        val started = member.api.topUp(n, how)
                        if (started.paid) {
                            done(true)
                        } else {
                            waiting = started.topup
                            done(false)
                        }
                    } catch (c: CancellationException) {
                        throw c
                    } catch (x: Exception) {
                        error = member.words(x)
                    } finally {
                        busy = false
                    }
                }
            },
            Modifier.fillMaxWidth(), enabled = !busy && ok && chosen != null, height = if (compact) 54.dp else 58.dp,
        )
    }
}

@Composable
private fun SumRow(k: String, v: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(k, style = if (strong) T.strong else T.muted)
        Text(v, style = if (strong) T.price else T.strong)
    }
}

/** A section of a member's screen: its heading, then what's in it. */
@Composable
fun Part(title: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, style = T.d3, modifier = Modifier.semantics { heading() })
        content()
    }
}

/**
 * The member's Tyrebiter balance, the reference site's way: authentication by a top-up, what it's paid for, the top-ups waiting
 * for a transfer, and taking it back to their bank.
 */
@Composable
fun BalanceScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var balance by remember { mutableStateOf<Balance?>(null) }
    // refunds of our fees (migration 142), newest first
    var refunds by remember { mutableStateOf<List<FeeRefund>>(emptyList()) }
    var failed by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var busy by remember { mutableStateOf(false) }

    suspend fun load() {
        try {
            balance = member.api.balance()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (balance == null) failed = true
            member.words(x)
        }
        try {
            refunds = member.api.refunds()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            // kept as they were: the balance stands without them
        }
    }

    /** One of the balance's changes, then everything again (and the member's own, for My Tyrebiter's status). */
    fun post(change: suspend () -> Unit) {
        busy = true
        scope.launch {
            try {
                change()
                message = null
                load()
                member.load()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                message = member.words(x) to false
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) { load() }

    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Balance", nav)
        val b = balance
        when {
            b != null -> Refreshable(::load) {
                BalanceContent(b, shared, nav, message, busy, ::post, refunds) { paid ->
                    scope.launch {
                        load()
                        member.load()
                        if (paid) message = "Your top-up is on your balance." to true
                    }
                }
            }
            failed -> CantReach({ scope.launch { load() } }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            else -> Loading()
        }
    }
}

@Composable
fun BalanceContent(
    b: Balance, shared: Shared, nav: Nav, message: Pair<String, Boolean>?, busy: Boolean, post: (suspend () -> Unit) -> Unit,
    refunds: List<FeeRefund> = emptyList(), toppedUp: (Boolean) -> Unit,
) {
    val member = LocalMember.current
    val rules = b.rules
    val authed = b.authenticatedAt != null
    val name = member.profile?.firstName.orEmpty()
    val words = shared.words.balance
    var wAmount by rememberSaveable { mutableStateOf("") }
    var wName by rememberSaveable { mutableStateOf(member.profile?.fullName.orEmpty()) }
    var wBsb by rememberSaveable { mutableStateOf("") }
    var wAccount by rememberSaveable { mutableStateOf("") }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        ScreenHead("Your balance.", words.pays)
        message?.let { (text, ok) -> Notice(text, ok = ok) }
        Filled(C.night, Modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(24.dp), gap = 8.dp) {
            Text(if (name.isEmpty()) "Your balance" else "$name's balance", style = T.label.copy(color = Color.White.copy(alpha = 0.8f)))
            Text(signed(b.balance), style = T.d2.copy(fontSize = 44.sp, lineHeight = 48.sp, letterSpacing = (-2).sp, color = Color.White))
            Text(
                when {
                    b.balance < 0 -> AutoPayLines.owesLine(b.autopay, shared.words.autopay) ?: "Top up to clear it before you list again."
                    authed -> "Spend it on listing fees and promotions, or take it back."
                    else -> "Top up at least ${MemberWords.moneyAuto(rules.minTopup)} to get authenticated."
                },
                style = T.small.copy(color = Color.White.copy(alpha = 0.85f)),
            )
            Tag(if (authed) "★ Authenticated since ${MemberWords.day(b.authenticatedAt)}" else "Not authenticated yet", if (authed) C.lime else Color.White)
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(if (authed) "You're authenticated." else "Get authenticated to", style = T.title)
            Unlocks(shared)
            if (!authed) Text("${rules.authenticateLine} ${shared.words.authFree}", style = T.small)
        }
        Part(if (authed) "Top up." else "Top up ${MemberWords.moneyAuto(rules.minTopup)} or more.") {
            TopUpBox(shared, settings = b.settings, manage = { nav.go(Route.SavedCards) }, balance = b.balance, done = toppedUp)
        }
        // AutoPay (migration 133): what it does or which card it charges; it's managed on the website, as the reference site's is
        val ab = shared.words.autopay
        Part("${ab.word("manage")}.") {
            Text(AutoPayLines.balanceLine(b.autopay, ab), style = T.muted)
            TextLink("${if (b.autopay?.on == true) ab.word("onWebsite") else ab.word("setUp")} ›", { nav.web("/account/autopay") })
        }
        val bank = member.me?.config?.bank?.takeIf { it.ready }
        if (b.pending.isNotEmpty() && bank != null) {
            Part("Waiting for your payment.") {
                b.pending.forEach { p ->
                    Panel {
                        Text("${MemberWords.moneyAuto(p.total)} by ${words.methods[p.method] ?: p.method}, started ${MemberWords.day(p.at)}", style = T.strong)
                        PayBox(shared, p.total, p.reference, bank)
                        TextLink("Cancel this top-up", { if (!busy) post { member.api.cancelTopUp(p.id) } })
                    }
                }
            }
        }
        Part("What's on it.") {
            if (b.entries.isEmpty()) {
                Text("Nothing yet. Your top-ups, listing fees and success fees show here.", style = T.muted)
            } else {
                Column {
                    b.entries.forEach { e ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(words.entries[e.kind] ?: e.kind, style = T.strong)
                                Text(listOfNotNull(MemberWords.day(e.at), e.note).filter { it.isNotEmpty() }.joinToString(" · "), style = T.small)
                            }
                            Text(if (e.amount < 0) signed(e.amount) else "+" + MemberWords.moneyAuto(e.amount), style = T.strong.copy(color = if (e.amount < 0) C.badInk else C.okInk))
                        }
                        HorizontalDivider(color = C.line)
                    }
                }
            }
        }
        Part("Take it back.") {
            Text("${rules.withdrawLine} We pay it into an account in your name, usually the next business day.", style = T.muted)
            val open = b.open
            when {
                open != null -> Panel {
                    Text("${MemberWords.moneyAuto(open.payout)} on its way to the account ending ${open.account.takeLast(3)}.", style = T.strong)
                    Text("Asked for ${MemberWords.day(open.at)}: ${MemberWords.moneyAuto(open.amount)} less the ${MemberWords.moneyAuto(open.fee)} fee.", style = T.small)
                    Cashout.lines(open.waitUntil, open.waitWhy, open.held, now = LocalNow.current(), w = words.cashout).forEach { Text(it, style = T.small.copy(color = C.ink)) }
                    TextLink("Cancel it", { if (!busy) post { member.api.cancelWithdrawal(open.id) } })
                }
                b.balance >= rules.leastWithdrawal -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    val n = dollars(wAmount)
                    Field("Amount", wAmount, { wAmount = it }, kind = FieldKind.Decimal, placeholder = "Up to ${MemberWords.moneyAuto(b.balance)}")
                    Field("Name on the account", wName, { wName = it }, kind = FieldKind.Name)
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Field("BSB", wBsb, { wBsb = it }, Modifier.weight(1f), kind = FieldKind.Number, placeholder = "000-000")
                        Field("Account number", wAccount, { wAccount = it }, Modifier.weight(1f), kind = FieldKind.Number)
                    }
                    if (n > 0) Text("We'll pay ${MemberWords.moneyAuto(rules.payout(n))} after the ${MemberWords.moneyAuto(rules.withdrawalFee)} fee.", style = T.small)
                    PillButton(if (busy) "One moment…" else "Withdraw", {
                        post {
                            member.api.withdraw(n, wName, wBsb, wAccount)
                            wAmount = ""
                        }
                    }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
                }
                else -> Text("You can withdraw once your balance is ${MemberWords.moneyAuto(rules.leastWithdrawal)} or more.", style = T.muted)
            }
            b.withdrawals.filter { it.status != "requested" }.forEach { x ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(if (x.status == "paid") "Paid to your bank" else "Cancelled", style = T.strong)
                        Text("${MemberWords.day(x.paidAt ?: x.at)} · account ${x.account}", style = T.small)
                    }
                    Text(MemberWords.moneyAuto(x.payout), style = T.strong)
                }
            }
        }
        // refunds of our fees (migration 142): where each went, why, and where it's written down
        if (refunds.isNotEmpty()) RefundsList(refunds, words.refunds, nav.web)
        Part("GST receipts.") {
            Text(words.gstLine, style = T.muted)
            TextLink("See them on the website ›", { nav.web("/account/balance") })
        }
        Box(Modifier.padding(bottom = 12.dp))
    }
}
