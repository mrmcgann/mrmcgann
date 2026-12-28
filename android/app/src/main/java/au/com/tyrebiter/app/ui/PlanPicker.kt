package au.com.tyrebiter.app.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.CardsWords
import au.com.tyrebiter.app.data.ListingPlan
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.PlanPaid
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.PlanView
import au.com.tyrebiter.app.data.Plans
import au.com.tyrebiter.app.data.PriceTestLines
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.SellWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.confirmPlan
import au.com.tyrebiter.app.data.payPlan
import au.com.tyrebiter.app.data.planView
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * How a listing is shown and paying for it (migrations 47 and 50), the website's ListingPlanPicker in the app: a package
 * and extras on the listing's own prices from the API, the subtitle, what's due, and paying it from the balance, on a
 * business's monthly account (migration 82), with a saved card or with a new one in Stripe's own sheet (migration 132).
 * Before it's live it goes live straight after paying; once it's live, a better package or more extras cost the
 * difference. The screen that holds it reads it again when it's back on screen (after topping up, say), so the balance is
 * current.
 */
class PlanState(private val member: MemberSession, val w: SellWords, val lotId: Long, private val scope: CoroutineScope) {
    var view by mutableStateOf<PlanView?>(null)
        private set
    var loadProblem by mutableStateOf<String?>(null)
    var pkg by mutableStateOf("basic")
    var extras by mutableStateOf<List<String>>(emptyList())
    var subtitle by mutableStateOf("")
    /** How they've chosen to pay, or null: the usual way ([way]). */
    var chosen by mutableStateOf<PlanPay?>(null)
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    /** Paid, or still being taken by the bank, and not here yet. */
    var note by mutableStateOf<String?>(null)

    private val included: (String) -> List<String> = { w.included(it) }

    /** An extra they came for (My listing's "Add a money owing check"), until it's ticked: once, and only one the listing's offered. */
    private var want: String? = null

    fun want(extra: String) {
        want = extra
        view?.let(::tick)
    }

    private fun tick(v: PlanView) {
        val extra = want ?: return
        want = null
        if (extra !in extras && w.offered(v.checks).any { it.key == extra }) extras = extras + extra
    }

    /** Shows the listing's view; the first time, what it already has is what's chosen. */
    fun show(v: PlanView) {
        if (view == null) {
            pkg = v.current.pkg
            extras = v.current.extras
            subtitle = v.subtitle.orEmpty()
        }
        view = v
        loadProblem = null
        tick(v)
    }

    suspend fun load() {
        try {
            show(member.api.planView(lotId))
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            if (view == null) loadProblem = member.words(e)
        }
    }

    /** What they've chosen: on top of what it has once it's paid for, live or its dealer package's (never less), else as chosen. */
    fun plan(v: PlanView): ListingPlan {
        val chosen = ListingPlan(pkg, extras)
        return if (v.locked) Plans.merge(v.current, chosen, included) else Plans.clean(chosen, included)
    }

    fun price(v: PlanView): Double = Plans.price(plan(v), v.packagePrices, v.extraPrices, included)
    fun due(v: PlanView): Double = max(MemberWords.jsRound((price(v) - v.paid) * 100) / 100, 0.0)
    /** What the balance can't cover: while AutoPay's on (migration 133), a fee can take it below zero, as far as its room. */
    fun short(v: PlanView): Double = max(MemberWords.jsRound((due(v) - v.spendable) * 100) / 100, 0.0)
    fun showSub(v: PlanView): Boolean = Plans.has(plan(v), "subtitle", included)
    fun includes(pkg: String, extra: String): Boolean = extra in included(pkg)

    /** Cards are set up here: Stripe with the key its sheet needs, or test mode. */
    val byCard: Boolean get() = member.me?.config?.let { it.testMode || (it.stripe && !it.stripeKey.isNullOrEmpty()) } == true

    /** Every way there is to pay, the likeliest first: a business's account, the balance, their saved cards (the one used last first), a new card. */
    fun ways(v: PlanView): List<PlanPay> = buildList {
        if (v.account != null) add(PlanPay.Account)
        add(PlanPay.Balance)
        if (byCard) {
            v.cards.forEach { add(PlanPay.Saved(it.id)) }
            add(PlanPay.NewCard)
        }
    }

    /** Whether it can pay what's due now: the account while it isn't on hold and has the room, the balance while it covers it. */
    fun can(v: PlanView, way: PlanPay): Boolean = when (way) {
        PlanPay.Account -> v.account?.let { !it.hold && (it.room == null || it.room >= due(v)) } == true
        PlanPay.Balance -> short(v) <= 0
        is PlanPay.Saved, PlanPay.NewCard -> byCard
    }

    /** How it's paid: what they chose while it can, else the first way that can. */
    fun way(v: PlanView): PlanPay {
        if (due(v) <= 0) return PlanPay.Balance
        val ways = ways(v)
        return chosen?.takeIf { it in ways && can(v, it) } ?: ways.firstOrNull { can(v, it) } ?: PlanPay.Balance
    }

    /** It can be paid (or there's nothing to pay). */
    fun ready(v: PlanView): Boolean = v.authenticated && can(v, way(v))

    fun pick(key: String) {
        pkg = key
        problem = null
    }

    fun toggle(extra: String) {
        extras = if (extra in extras) extras - extra else extras + extra
        problem = null
    }

    /**
     * Pays the way they chose (how long it runs and the subtitle go with it), or saves only a live listing's new subtitle.
     * A saved card has the phone's own check first, and the bank's in Stripe's screen when it wants one.
     */
    fun pay(payer: CardPayer, cards: CardsWords, onDone: (live: Boolean, message: String) -> Unit) {
        val v = view ?: return
        if (busy || !ready(v)) return
        val live = v.status == "live"
        val plan = plan(v)
        val way = way(v)
        val due = due(v)
        val showSub = showSub(v)
        val subChanged = showSub && subtitle.trim() != v.subtitle.orEmpty().trim()
        val more = Plans.more(v.current, plan, included)
        if (live && !more && !subChanged) {
            problem = w.plan["nothingNew"]
            return
        }
        busy = true
        problem = null
        note = null
        scope.launch {
            try {
                if (live && !more) {
                    member.api.call("POST", "/api/listing-fee/options", buildJsonObject { put("lotId", lotId); put("subtitle", subtitle) })
                    onDone(true, w.plan["subtitleSaved"])
                    return@launch
                }
                val sub: JsonElement = if (showSub) JsonPrimitive(subtitle) else JsonNull
                val options: JsonObject? = when {
                    live -> if (subChanged) buildJsonObject { put("subtitle", subtitle) } else null
                    v.asking -> buildJsonObject { put("subtitle", sub) }
                    else -> buildJsonObject { put("run_days", v.runDays ?: w.defaultRunDays); put("end_hour", v.endHour ?: w.defaultEndHour); put("subtitle", sub) }
                }
                if (way is PlanPay.Saved) {
                    val card = v.cards.firstOrNull { it.id == way.card }?.name.orEmpty()
                    val reason = cards.payWord("reason", mapOf("amount" to MemberWords.moneyAuto(due), "card" to card))
                    if (!payer.confirm(cards.payWord("promptTitle"), reason)) return@launch
                }
                val paid = byStripe(member.api.payPlan(lotId, plan, options, way), payer, cards) ?: return@launch
                chosen = null
                when {
                    live -> onDone(true, w.plan["promoted"])
                    paid.live -> onDone(true, if (v.asking) w.done["liveLineAsking"] else w.done["liveLine"])
                    else -> onDone(false, SellLines.notLive(paid.liveError.orEmpty()))
                }
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
                load()
            } finally {
                busy = false
            }
        }
    }

    /** What's left for Stripe to do: a new card in its sheet, or the bank's check on a saved one, then what we make of it.
     *  Null when it isn't paid here: cancelled, refused (and why), or on its way (and what to tell them). */
    private suspend fun byStripe(started: PlanPaid, payer: CardPayer, cards: CardsWords): PlanPaid? {
        if (started.processing) {
            note = started.said
            return null
        }
        val secret = started.clientSecret ?: return started
        val intent = started.intentId ?: return started
        val config = member.me?.config
        val key = config?.stripeKey.orEmpty()
        when (val outcome = if (started.authenticate) payer.authenticate(key, secret) else payer.pay(key, secret, config?.googlePayOn)) {
            CardOutcome.Cancelled -> return null
            is CardOutcome.Failed -> {
                problem = outcome.message
                return null
            }
            CardOutcome.Paid -> Unit
        }
        // Stripe has it: recorded and listed now, a moment later, or by Stripe's own message to us
        repeat(4) { again ->
            if (again > 0) delay(1_500)
            val c = try {
                member.api.confirmPlan(lotId, intent)
            } catch (x: CancellationException) {
                throw x
            } catch (_: Exception) {
                null
            }
            if (c?.ok == true) return PlanPaid(paid = true, live = c.live, liveError = c.liveError)
        }
        note = cards.payWord("through")
        return null
    }
}

/** The plan picker: draws [plan] and passes the taps back (the screen holding it reads it from the API). */
@Composable
fun PlanPicker(plan: PlanState, shared: Shared, nav: Nav, onDone: (live: Boolean, message: String) -> Unit) {
    val v = plan.view
    val problem = plan.loadProblem
    when {
        v != null -> PlanBody(plan, v, shared, nav, onDone)
        problem != null -> Notice(problem)
        else -> Loading()
    }
}

@Composable
private fun PlanBody(plan: PlanState, v: PlanView, shared: Shared, nav: Nav, onDone: (Boolean, String) -> Unit) {
    val w = plan.w
    val payer = LocalCardPayer.current
    val live = v.status == "live"
    val chosen = plan.plan(v)
    val due = plan.due(v)
    val way = plan.way(v)
    val rank = { k: String -> Plans.packageKeys.indexOf(k).coerceAtLeast(0) }
    val packageName = w.packages.firstOrNull { it.key == chosen.pkg }?.name ?: chosen.pkg
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        // its dealer package covers it (migration 75)
        v.covered?.let { Notice(w.covered.line(it), ok = true) }
        if (!live && v.asking) Text(SellLines.planAskingLine(v.classifiedDays), style = T.small)
        Text(
            buildAnnotatedString {
                withStyle(T.title.toSpanStyle()) { append(w.plan["shown"]) }
                withStyle(T.muted.toSpanStyle()) { append(" " + SellLines.pricedFor(v.bandText.lowercase())) }
            },
        )
        // a price test (migration 145): the member's own prices, and why they differ
        PriceTestLines.line(v.test, w.priceTest)?.let { line ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(line, style = T.small.copy(color = C.ink))
                TextLink(w.priceTest["why"], { nav.go(Route.Help(PriceTestLines.helpAnchor(w.priceTest))) })
            }
        }
        w.packages.forEach { p ->
            val off = v.locked && rank(p.key) < rank(v.current.pkg)
            val on = chosen.pkg == p.key
            Filled(
                if (on) C.blueSoft else C.panel,
                Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp))
                    .border(2.dp, if (on) C.blue else Color.Transparent, RoundedCornerShape(18.dp))
                    .clickable(enabled = !off, role = Role.RadioButton) { plan.pick(p.key) }
                    .semantics { selected = on },
                round = 18.dp, pad = PaddingValues(16.dp), gap = 6.dp,
            ) {
                val alpha = if (off) 0.45f else 1f
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(p.name, style = T.title.copy(color = C.ink.copy(alpha = alpha)), modifier = Modifier.weight(1f))
                    Column(horizontalAlignment = Alignment.End) {
                        Text(MemberWords.moneyAuto(v.packagePrices[p.key] ?: 0.0), style = T.price.copy(color = C.ink.copy(alpha = alpha)))
                        PriceTestLines.usual(v.packagePrices[p.key] ?: 0.0, v.usualPackagePrices?.get(p.key), w.priceTest)?.let {
                            Text(it, style = T.small.copy(color = C.muted.copy(alpha = alpha)))
                        }
                    }
                }
                w.does(p, v.checks).forEach { d -> Text("• $d", style = T.small.copy(color = C.muted.copy(alpha = alpha))) }
                if (v.current.pkg == p.key && v.hasPaid) Text(w.plan["yours"], style = T.label)
            }
        }
        Text(w.plan["extras"], style = T.title)
        w.offered(v.checks).forEach { e ->
            val inPackage = plan.includes(chosen.pkg, e.key)
            val had = v.locked && Plans.has(v.current, e.key) { plan.w.included(it) }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                when {
                    inPackage -> Text("${e.name} · ${SellLines.included(packageName)}", style = T.strong.copy(color = C.muted))
                    had -> Text("${e.name} · ${w.plan["had"]}", style = T.strong.copy(color = C.muted))
                    else -> CheckRow("${e.name} · ${MemberWords.moneyAuto(v.extraPrices[e.key] ?: 0.0)}", e.key in plan.extras) { plan.toggle(e.key) }
                }
                if (!inPackage && !had) {
                    PriceTestLines.usual(v.extraPrices[e.key] ?: 0.0, v.usualExtraPrices?.get(e.key), w.priceTest)?.let {
                        Text(it, style = T.small.copy(color = C.ink), modifier = Modifier.padding(start = 34.dp))
                    }
                }
                Text(e.does, style = T.small, modifier = Modifier.padding(start = if (inPackage || had) 0.dp else 34.dp))
            }
        }
        if (plan.showSub(v)) {
            Field(
                w.plan["subtitle"], plan.subtitle, { plan.subtitle = it.take(w.subtitleMax) },
                hint = SellLines.subtitleHint(w.subtitleMax), placeholder = w.plan["subtitleExample"],
            )
        }
        Text(w.plan["noPromise"], style = T.small)
        Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 6.dp) {
            if (v.paid > 0) {
                Row {
                    Text(v.covered?.takeIf { it.now }?.let { w.covered.paidBy(it.tier) } ?: w.plan["paid"], style = T.body.copy(color = C.muted), modifier = Modifier.weight(1f))
                    Text(MemberWords.moneyAuto(v.paid), style = T.body.copy(color = C.muted))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(SellLines.due(due), style = T.title, modifier = Modifier.weight(1f))
                Text(MemberWords.moneyAuto(due), style = T.price)
            }
            SellLines.planUnder(due, way == PlanPay.Account, v, w).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
        }
        if (!v.authenticated) {
            Text(w.plan["authenticate"], style = T.muted.copy(color = C.ink))
            PillButton(w.plan["topUp"], { nav.push(Route.Balance) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        } else if (due > 0) {
            HowToPay(plan, v, way, due, shared, nav)
        }
        plan.problem?.let { Notice(it) }
        plan.note?.let { Notice(it, ok = true) }
        PillButton(
            when {
                plan.busy -> w.plan["busy"]
                way == PlanPay.Account && due > 0 -> shared.words.invoicing.go(due, live)
                else -> SellLines.go(due, fromBalance = way == PlanPay.Balance, live = live)
            },
            { plan.pay(payer, shared.words.cards, onDone) }, Modifier.fillMaxWidth(), enabled = !plan.busy && plan.ready(v),
        )
        Spacer(Modifier.padding(bottom = 4.dp))
    }
}

/**
 * How it's paid, one of the ways there are: on a business's monthly account (and why not, while it's on hold or near its
 * limit), from the balance (and topping it up when it's short), with a saved card, or with a new one.
 */
@Composable
private fun HowToPay(plan: PlanState, v: PlanView, way: PlanPay, due: Double, shared: Shared, nav: Nav) {
    val w = plan.w
    val cards = shared.words.cards
    val account = shared.words.invoicing
    val newCard = cards.payWord(if (LocalMember.current.me?.config?.googlePayOn != null) "newGoogle" else "newCard")
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(w.plan["how"], style = T.label)
        plan.ways(v).forEach { each ->
            val saved = (each as? PlanPay.Saved)?.let { s -> v.cards.firstOrNull { it.id == s.card } }
            val title = when (each) {
                PlanPay.Account -> account["option"]
                PlanPay.Balance -> SellLines.fromBalance(MemberWords.moneyAuto(v.balance))
                is PlanPay.Saved -> saved?.name.orEmpty()
                PlanPay.NewCard -> newCard
            }
            RadioRow(title, way == each && plan.can(v, each), under = saved?.let { cards.line(it) }, enabled = plan.can(v, each)) {
                plan.chosen = each
                plan.problem = null
            }
        }
        v.account?.let { a ->
            Text(if (a.hold) account["held"] else if (!plan.can(v, PlanPay.Account)) account.full(a.room ?: 0.0) else account["note"], style = T.small)
        }
        if (plan.short(v) > 0) {
            if (way != PlanPay.Account) {
                Text(SellLines.balanceShort(MemberWords.moneyAuto(max(v.balance, 0.0))) + if (plan.byCard) "" else " " + w.plan["short"], style = T.small)
                TextLink(w.plan["topItUp"] + " ›", { nav.push(Route.Balance) })
            }
        } else if (way == PlanPay.Balance && due > v.balance) {
            // AutoPay (migration 133) lets this take the balance below zero: say so
            Text(shared.words.autopay.pay["covers"].orEmpty(), style = T.small)
        }
    }
}
