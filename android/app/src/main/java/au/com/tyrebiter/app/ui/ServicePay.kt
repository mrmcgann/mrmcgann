package au.com.tyrebiter.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CardsWords
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.ServiceBought
import au.com.tyrebiter.app.data.ServiceWays
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.confirmService
import au.com.tyrebiter.app.data.serviceWays
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.max

/** Cards are set up here: Stripe with the key its sheet needs, or test mode. */
val MemberSession.byCard: Boolean get() = me?.config?.let { it.testMode || (it.stripe && !it.stripeKey.isNullOrEmpty()) } == true

/** What's left for Stripe to do with a payment the API's started: a new card in its sheet, or the bank's own check on a
 *  saved one ([authenticate]). */
suspend fun MemberSession.withStripe(payer: CardPayer, secret: String, authenticate: Boolean): CardOutcome {
    val key = me?.config?.stripeKey.orEmpty()
    return if (authenticate) payer.authenticate(key, secret) else payer.pay(key, secret, me?.config?.googlePayOn)
}

/**
 * A payment Stripe's just taken, asked of the API until it's in: now, or a moment later. Null when it still isn't (Stripe's
 * own message records it then, so they're told it can take a minute). One that's been given straight back is thrown, in the
 * API's words.
 */
suspend fun <T : Any> untilItsIn(ask: suspend () -> T?): T? {
    repeat(4) { again ->
        if (again > 0) delay(1_500)
        val got = try {
            ask()
        } catch (c: CancellationException) {
            throw c
        } catch (x: ApiFailure) {
            if (x.code == "given_back") throw x
            null
        } catch (_: Exception) {
            null
        }
        if (got != null) return got
    }
    return null
}

/**
 * Beside paying by card while Stripe isn't answering us (`MeConfig.cardsDown`): said before anyone tries, with a way that still
 * works. [nav]: topping up without a card is on another screen.
 */
@Composable
fun CardsDown(shared: Shared, nav: Nav? = null) {
    val why = LocalMember.current.me?.config?.cardsDown ?: return
    Column(Modifier.fillMaxWidth().testTag("cards-down"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Notice(why)
        if (nav != null) TextLink(shared.words.steady.topUp, { nav.push(Route.Balance) })
    }
}

/** Paying for something bought on its own (migration 159): what they can pay with, and how they've chosen to. */
class ServicePayState(private val member: MemberSession, private val scope: CoroutineScope) {
    var ways by mutableStateOf<ServiceWays?>(null)
        private set
    var loadProblem by mutableStateOf<String?>(null)
        private set
    /** How they've chosen to pay, or null: the usual way. */
    var chosen by mutableStateOf<PlanPay?>(null)
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
    /** Paid, or still being taken by the bank, and not here yet. */
    var note by mutableStateOf<String?>(null)

    fun show(w: ServiceWays) {
        ways = w
        loadProblem = null
    }

    suspend fun load() {
        try {
            show(member.api.serviceWays())
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (ways == null) loadProblem = member.words(x)
        }
    }

    val options: List<PlanPay> get() = ways?.all(member.byCard).orEmpty()
    fun can(due: Double, way: PlanPay): Boolean = way in options && ways?.can(due, way) == true
    fun way(due: Double): PlanPay = ways?.way(due, chosen) ?: PlanPay.Balance

    /**
     * Pays for one the way they chose ([buy] asks the API for it). A saved card has the phone's own check first, and the
     * bank's in Stripe's screen when it wants one. While something about it is still to put right ([wrong]), nothing's
     * charged and the phone checks nobody.
     */
    fun pay(due: Double, payer: CardPayer, cards: CardsWords, wrong: () -> String?, buy: suspend (PlanPay) -> ServiceBought, onDone: (ServiceBought) -> Unit) {
        val way = way(due)
        if (busy || !can(due, way)) return
        problem = wrong()
        if (problem != null) return
        busy = true
        note = null
        scope.launch {
            try {
                if (way is PlanPay.Saved) {
                    val card = ways?.cards?.firstOrNull { it.id == way.card }?.name.orEmpty()
                    val reason = cards.payWord("reason", mapOf("amount" to MemberWords.moneyAuto(due), "card" to card))
                    if (!payer.confirm(cards.payWord("promptTitle"), reason)) return@launch
                }
                val started = buy(way)
                val secret = started.clientSecret
                val intent = started.intentId
                val done = when {
                    started.processing -> {
                        note = started.said
                        null
                    }
                    secret == null || intent == null -> started
                    else -> when (val outcome = member.withStripe(payer, secret, started.authenticate)) {
                        CardOutcome.Cancelled -> null
                        is CardOutcome.Failed -> {
                            problem = outcome.message
                            null
                        }
                        CardOutcome.Paid -> untilItsIn { member.api.confirmService(intent).takeIf { it.ok } }.also { if (it == null) note = cards.payWord("through") }
                    }
                }
                if (done != null) onDone(done)
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                problem = member.words(x)
                load()
            } finally {
                busy = false
            }
        }
    }
}

/**
 * How it's paid, one of the ways there are, and the button that pays it: on a business's monthly account, from the balance
 * (and topping it up when it's short), with a saved card, or with a new one. What's bought is asked for as soon as it's
 * paid for, never before. [wrong]: what's still to put right before it can be bought, asked as they pay it.
 */
@Composable
fun ServicePay(
    pay: ServicePayState, due: Double, shared: Shared, nav: Nav, wrong: () -> String? = { null }, buy: suspend (PlanPay) -> ServiceBought, onDone: (ServiceBought) -> Unit,
) {
    val w = shared.words.services
    val cards = shared.words.cards
    val account = shared.words.invoicing
    val member = LocalMember.current
    val payer = LocalCardPayer.current
    LaunchedEffect(pay) { if (pay.ways == null) pay.load() }
    val v = pay.ways
    if (v == null) {
        pay.loadProblem?.let { Notice(it) } ?: Loading()
        return
    }
    val way = pay.way(due)
    val newCard = cards.payWord(if (member.me?.config?.googlePayOn != null) "newGoogle" else "newCard")
    Column(Modifier.fillMaxWidth().testTag("service-pay"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(w["how"], style = T.label)
        pay.options.forEach { each ->
            val saved = (each as? PlanPay.Saved)?.let { s -> v.cards.firstOrNull { it.id == s.card } }
            val title = when (each) {
                PlanPay.Account -> account["option"]
                PlanPay.Balance -> w.fromBalance(v.balance)
                is PlanPay.Saved -> saved?.name.orEmpty()
                PlanPay.NewCard -> newCard
            }
            RadioRow(title, way == each && pay.can(due, each), under = saved?.let { cards.line(it) }, enabled = pay.can(due, each)) {
                pay.chosen = each
                pay.problem = null
            }
        }
        v.account?.let { a ->
            if (a.hold || !pay.can(due, PlanPay.Account)) Text(if (a.hold) account["held"] else account.full(a.room ?: 0.0), style = T.small)
        }
        if (!pay.can(due, way)) {
            Text(w.short(max(v.balance, 0.0)), style = T.small)
            TextLink(w["topUp"], { nav.push(Route.Balance) })
        }
        if (way.isCard) CardsDown(shared, nav)
        pay.problem?.let { Notice(it) }
        pay.note?.let { Notice(it, ok = true) }
        PillButton(
            if (pay.busy) w["busy"] else w.go(due, way), { pay.pay(due, payer, cards, wrong, buy, onDone) },
            Modifier.fillMaxWidth().testTag("service-go"), enabled = !pay.busy && pay.can(due, way), height = 50.dp,
        )
        Text(w[if (way == PlanPay.Account) "accountNote" else "gst"], style = T.small)
    }
}
