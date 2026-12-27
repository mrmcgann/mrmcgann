package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.PlanView
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.planViewOf
import au.com.tyrebiter.app.ui.CardOutcome
import au.com.tyrebiter.app.ui.CardPayer
import au.com.tyrebiter.app.ui.MemberSession
import au.com.tyrebiter.app.ui.PlanState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.job
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Paying a listing fee (migrations 50, 82 and 132): on a business's monthly account, from the balance, with a saved card or
 * with a new one. The plan as the API gives it (tests/fixtures/api/plan-account.json and plan-covered.json), the words held
 * to the website's (app.json's accountPay and coveredLine), which way is offered first, and what each one asks of the API,
 * the phone and Stripe's sheet. The iPhone app's kit tests are the same.
 */
class PlanPayTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull ?: 0.0
    private fun view(name: String): PlanView = planViewOf(json.decodeFromString(PlanAnswer.serializer(), fixture(name)))

    /** The phone and Stripe, answered here: what was asked of them, in order. */
    private class Payer(private val phone: Boolean = true, private val outcome: CardOutcome = CardOutcome.Paid) : CardPayer {
        val asked = mutableListOf<String>()
        override suspend fun pay(publishableKey: String, clientSecret: String, googlePay: String?) = outcome.also { asked += "sheet $clientSecret $googlePay" }
        override suspend fun save(publishableKey: String, clientSecret: String): CardOutcome = CardOutcome.Cancelled
        override suspend fun authenticate(publishableKey: String, clientSecret: String) = outcome.also { asked += "bank $clientSecret" }
        override suspend fun confirm(title: String, reason: String) = phone.also { asked += reason }
    }

    private val me = """{"user":{"id":"u"},"profile":{"id":"u","authenticated":true},"config":{"stripe":true,"stripeKey":"pk_test_x","googlePay":"test"}}"""

    private fun session(fake: FakeApi) = MemberSession(fake.api()).also { it.show(json.decodeFromString(Me.serializer(), me)) }

    @Test fun theWordsReadAsTheWebsites() {
        val w = shared.words.invoicing
        for (c in list("accountPay")) {
            assertEquals("$c", c.str("go"), w.go(c.num("due"), live = false))
            assertEquals("$c", c.str("goLive"), w.go(c.num("due"), live = true))
            assertEquals("$c", c.str("full"), w.full(c.num("room")))
            assertEquals("$c", c.str("edit"), w.edit(c.num("due")))
        }
        for (c in list("coveredLine")) {
            val covered = au.com.tyrebiter.app.data.PlanCovered(c.str("tier").orEmpty(), c["used"]?.let { (it as JsonPrimitive).contentOrNull?.toIntOrNull() }, c["limit"]?.let { (it as JsonPrimitive).contentOrNull?.toIntOrNull() }, c.str("now") == "true")
            assertEquals("$c", c.str("out"), shared.words.sell.covered.line(covered))
        }
        assertEquals("Your Premium dealer package", shared.words.sell.covered.paidBy("premium"))
        assertEquals("On invoice INV-00012", w.onInvoice("INV-00012"))
        assertEquals("Monthly invoicing", w.title)
    }

    @Test fun whichWayItsPaid() = runBlocking {
        val v = view("plan-account.json")
        assertTrue(v.account?.hold == false && v.account?.room == 500.0 && v.covered == null && v.cards.map { it.last4 } == listOf("4242", "4444") && !v.locked)
        val plan = PlanState(session(FakeApi { 200 to "{}" }), shared.words.sell, v.lotId, this)
        plan.show(v)
        assertEquals(49.0, plan.due(v), 0.0)
        assertEquals(listOf(PlanPay.Account, PlanPay.Balance, PlanPay.Saved(2), PlanPay.Saved(1), PlanPay.NewCard), plan.ways(v))
        // a business's account first; the balance can't cover it, so it can't be chosen
        assertEquals(PlanPay.Account, plan.way(v))
        assertFalse(plan.can(v, PlanPay.Balance))
        plan.chosen = PlanPay.Balance
        assertEquals(PlanPay.Account, plan.way(v))
        plan.chosen = PlanPay.NewCard
        assertEquals(PlanPay.NewCard, plan.way(v))
        // near its limit, or on hold: the card they used last
        plan.chosen = null
        assertEquals(PlanPay.Saved(2), plan.way(v.copy(account = v.account?.copy(room = 48.0))))
        assertEquals(PlanPay.Saved(2), plan.way(v.copy(account = v.account?.copy(hold = true))))
        // no account: the balance while it covers it
        assertEquals(PlanPay.Balance, plan.way(v.copy(account = null, balance = 60.0)))
        assertEquals(PlanPay.NewCard, plan.way(v.copy(account = null, cards = emptyList())))
        assertTrue(plan.ready(v) && !plan.ready(v.copy(authenticated = false)))
        // no limit on the account
        assertTrue(plan.can(v.copy(account = v.account?.copy(room = null)), PlanPay.Account))
        // a dealer package covers it: nothing to pay, and never less than it gives
        val c = view("plan-covered.json")
        assertTrue(c.covered?.now == true && c.locked && c.current.pkg == "premium")
        val covered = PlanState(session(FakeApi { 200 to "{}" }), shared.words.sell, c.lotId, this)
        covered.show(c)
        covered.pick("basic")
        assertTrue(covered.plan(c).pkg == "premium" && covered.due(c) == 0.0 && covered.way(c) == PlanPay.Balance)
    }

    /** Pays the way chosen, against the API answered by [answer]: what was sent, what was asked, and how it ended. */
    private fun paid(way: PlanPay, payer: Payer = Payer(), answer: (Seen) -> Pair<Int, String>): Triple<PlanState, FakeApi, List<Pair<Boolean, String>>> {
        val fake = FakeApi(answer)
        val done = mutableListOf<Pair<Boolean, String>>()
        lateinit var plan: PlanState
        runBlocking {
            plan = PlanState(session(fake), shared.words.sell, 10740, CoroutineScope(coroutineContext))
            plan.show(view("plan-account.json"))
            plan.chosen = way
            plan.pay(payer, shared.words.cards) { live, message -> done += live to message }
            coroutineContext.job.children.forEach { it.join() }
        }
        return Triple(plan, fake, done)
    }

    @Test fun onTheAccountOrWithACard() {
        val live = 200 to """{"paid":true,"live":true}"""
        val (_, account, listed) = paid(PlanPay.Account) { live }
        assertEquals("account", account.requests.single().str("method"))
        assertTrue(listed.single().first)

        // a saved card: the phone's own check, then charged; paid at once
        val phone = Payer()
        val (_, saved, _) = paid(PlanPay.Saved(2), phone) { live }
        assertEquals(listOf("Pay \$49 with your Visa ending 4242"), phone.asked)
        saved.requests.single().let { assertTrue(it.str("method") == "card" && it.str("card") == "2" && it.str("app") == "true") }
        // not them: nothing's asked of the API
        assertTrue(paid(PlanPay.Saved(2), Payer(phone = false)) { live }.second.requests.isEmpty())

        // the bank wants to check it's them, then it's confirmed here
        val bank = Payer()
        val (_, checked, after) = paid(PlanPay.Saved(1), bank) { r ->
            if (r.str("intentId") != null) 200 to """{"ok":true,"live":true}""" else 200 to """{"clientSecret":"s1","intentId":"pi_1","authenticate":true}"""
        }
        assertEquals("bank s1", bank.asked.last())
        assertTrue(checked.requests.last().str("intentId") == "pi_1" && after.single().first)

        // a new card in Stripe's sheet, and one that isn't live yet says why
        val sheet = Payer()
        val (_, _, waits) = paid(PlanPay.NewCard, sheet) { r ->
            if (r.str("intentId") != null) 200 to """{"ok":true,"live":false,"liveError":"it needs at least one photo"}""" else 200 to """{"clientSecret":"s2","intentId":"pi_2"}"""
        }
        assertEquals(listOf("sheet s2 test"), sheet.asked)
        assertEquals(false to "Paid. It isn't live yet: it needs at least one photo", waits.single())
    }

    @Test fun whenItDoesntGoThrough() {
        val started = 200 to """{"clientSecret":"s2","intentId":"pi_2"}"""
        // the sheet closed: nothing said, nothing paid
        val (closed, _, none) = paid(PlanPay.NewCard, Payer(outcome = CardOutcome.Cancelled)) { started }
        assertTrue(none.isEmpty() && closed.problem == null && closed.note == null && !closed.busy)
        // the card's refused: Stripe's words
        val (refused, _, _) = paid(PlanPay.NewCard, Payer(outcome = CardOutcome.Failed("Your card was declined."))) { started }
        assertEquals("Your card was declined.", refused.problem)
        // a saved card the API refuses: the API's words
        val (declined, _, _) = paid(PlanPay.Saved(2)) { r -> if (r.method == "GET") 200 to fixture("plan-account.json") else 402 to """{"error":"Your card has expired. Try another card, or another way to pay."}""" }
        assertEquals("Your card has expired. Try another card, or another way to pay.", declined.problem)
        // the bank's still taking it
        val (waiting, _, _) = paid(PlanPay.Saved(2)) { 200 to """{"processing":true,"said":"Your bank is still processing the payment. We'll let you know once it's through."}""" }
        assertTrue(waiting.note!!.startsWith("Your bank is still processing") && waiting.problem == null)
        // Stripe has it, and we can't be reached just then: it's said as paid, never as failed
        val (through, fake, quiet) = paid(PlanPay.NewCard) { r -> if (r.str("intentId") != null) -1 to "" else started }
        assertEquals(shared.words.cards.payWord("through"), through.note)
        assertTrue(quiet.isEmpty() && through.problem == null && fake.requests.count { it.str("intentId") == "pi_2" } == 4)
        assertNull(through.chosen.takeIf { it == PlanPay.Balance })
    }
}
