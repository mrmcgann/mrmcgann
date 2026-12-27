package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CardLines
import au.com.tyrebiter.app.data.CardSetup
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.SavedCardTopup
import au.com.tyrebiter.app.data.SavedCards
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.addCardSheet
import au.com.tyrebiter.app.data.cardAdded
import au.com.tyrebiter.app.data.removeCard
import au.com.tyrebiter.app.data.savedCardTopUp
import au.com.tyrebiter.app.data.savedCards
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Saved cards (migration 132), the way the reference site keeps a member's Payment methods: the API's answers as it gives them
 * (tests/fixtures/api/cards.json), each card's name, expiry and state word for word with the website's
 * (tests/fixtures/words/app.json's "cards"), the calls, Google Pay's setting, and the website's link. The iPhone app's
 * CardsTests are the same.
 */
class CardsTest {
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonElement?.int() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.intOrNull ?: 0

    @Test fun eachCardReadsAsTheWebsitesDoes() {
        val w = shared.words.cards
        assertEquals(5 to 30, w.limits.max to w.limits.soonDays)
        assertEquals("American Express", w.brands["amex"])
        assertEquals("eftpos", w.brands["eftpos_au"])
        val list = cases.getValue("cards").jsonArray.map { it.jsonObject }
        assertTrue(list.size >= 10)
        for (c in list) {
            val month = c["month"].int()
            val year = c["year"].int()
            assertEquals("$c", c["name"].str(), CardLines.name(c["brand"].str(), c["last4"].str(), w.brands))
            assertEquals("$c", c["expiry"].str(), CardLines.expiry(month, year))
            assertEquals("$c", c["ends"].str(), CardLines.ends(month, year))
            val state = CardLines.state(month, year, c["today"].str().orEmpty(), w.limits.soonDays)
            assertEquals("$c", c["state"].str(), state)
            assertEquals("$c", c["line"].str(), CardLines.line(month, year, state, w.page))
            assertEquals("$c", c["fundingLabel"].str(), CardLines.fundingLabel(c["funding"].str(), w.page))
        }
        // a brand we don't name is just a card
        assertEquals("Card ending 1001", CardLines.name("cartes_bancaires", "1001", w.brands))
        assertEquals("Remove your Visa ending 4242?", w.word("removeAsk", mapOf("card" to "Visa ending 4242")))
        assertEquals("Pay \$51.25 with your Visa ending 4242", w.payWord("reason", mapOf("amount" to "\$51.25", "card" to "Visa ending 4242")))
        assertEquals("Saved cards", w.word("menu"))
    }

    @Test fun theApisAnswersDecode() {
        val mine = TyrebiterApi.json.decodeFromString(SavedCards.serializer(), fixture("cards.json"))
        assertTrue(mine.adding)
        assertEquals(5, mine.max)
        assertEquals(listOf("Visa ending 4242", "Mastercard ending 4444", "American Express ending 0005"), mine.cards.map { it.name })
        assertEquals(listOf("ok", "expiring", "expired"), mine.cards.map { it.state })
        assertEquals(listOf(3L, 2L), mine.payable.map { it.id })
        assertFalse(mine.full)
        assertEquals("Expires soon (12/2026) · Debit", shared.words.cards.line(mine.cards[1]) + " · " + shared.words.cards.funding(mine.cards[1]))
        // an answer that says little still reads, without saving
        val off = TyrebiterApi.json.decodeFromString(SavedCards.serializer(), """{"cards":[]}""")
        assertFalse(off.adding)
        assertTrue(off.cards.isEmpty())
        val setup = TyrebiterApi.json.decodeFromString(CardSetup.serializer(), """{"clientSecret":"seti_1_secret_x","setupIntent":"seti_1"}""")
        assertEquals("seti_1" to false, setup.setupIntent to setup.added)
        val check = TyrebiterApi.json.decodeFromString(
            SavedCardTopup.serializer(),
            """{"topup":{"id":4,"amount":50,"fee":1.25,"total":51.25,"reference":"TU0000004","method":"card","status":"pending"},"clientSecret":"pi_9_secret_y","intentId":"pi_9","authenticate":true}""",
        )
        assertTrue(check.authenticate && !check.paid)
        assertEquals("pi_9", check.intentId)
    }

    @Test fun googlePayIsOnlyAsTheApiNamesIt() {
        val on = TyrebiterApi.json.decodeFromString(Me.serializer(), """{"config":{"stripe":true,"googlePay":"production"}}""")
        assertEquals("production", on.config?.googlePayOn)
        val off = TyrebiterApi.json.decodeFromString(Me.serializer(), """{"config":{"stripe":true,"googlePay":null}}""")
        assertNull(off.config?.googlePayOn)
        val odd = TyrebiterApi.json.decodeFromString(Me.serializer(), """{"config":{"stripe":true,"googlePay":"yes"}}""")
        assertNull(odd.config?.googlePayOn)
    }

    @Test fun theCallsAndTheWebsitesLink() = runBlocking {
        val fake = FakeApi { r ->
            when (r.path to r.str("op")) {
                "/api/cards" to null -> 200 to """{"max":5,"adding":true,"cards":[]}"""
                "/api/cards" to "add" -> 200 to """{"clientSecret":"seti_1_secret_x","setupIntent":"seti_1"}"""
                "/api/cards" to "added" -> 200 to """{"ok":true,"card":{"id":8,"brand":"visa","last4":"1881","name":"Visa ending 1881","exp_month":3,"exp_year":2030,"state":"ok"}}"""
                "/api/cards" to "remove" -> 200 to """{"ok":true}"""
                else -> 200 to """{"topup":{"id":5,"amount":20,"fee":1,"total":21,"reference":"TU0000005","method":"card","status":"pending"},"processing":true,"said":"Your bank is still processing the payment."}"""
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        api.savedCards()
        val setup = api.addCardSheet()
        val card = api.cardAdded(setup.setupIntent!!)
        api.removeCard(8)
        val topup = api.savedCardTopUp(20.0, 8)
        assertEquals("Visa ending 1881", card?.name)
        assertTrue(topup.processing && !topup.said.isNullOrEmpty())
        assertEquals(listOf("/api/cards", "/api/cards", "/api/cards", "/api/cards", "/api/balance"), fake.requests.map { it.path })
        assertEquals("GET", fake.requests[0].method)
        assertEquals("add" to "true", fake.requests[1].str("op") to fake.requests[1].str("app"))
        assertEquals("seti_1", fake.requests[2].str("setupIntent"))
        assertEquals("remove" to "8", fake.requests[3].str("op") to fake.requests[3].str("id"))
        assertEquals(listOf("topup", "8", "card", "true"), listOf("op", "card", "method", "app").map { fake.requests[4].str(it) })
        assertEquals(Route.SavedCards, Route.fromLink("/account/cards"))
        assertEquals(Tab.Account, Route.SavedCards.home)
        assertEquals(Route.SavedCards, Route.from(Route.SavedCards.key))
    }
}
