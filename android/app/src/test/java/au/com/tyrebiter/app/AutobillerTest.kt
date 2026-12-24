package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AutobillerLines
import au.com.tyrebiter.app.data.AutobillerState
import au.com.tyrebiter.app.data.Balance
import au.com.tyrebiter.app.data.SavedCards
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.autobillerRoom
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Autobiller (migration 133): a member's as my_balance() gives it, and the balance's lines word for word with the
 * website's (tests/fixtures/words/app.json's "autobiller" and "autobillerDays"). The iPhone app's AutobillerTests are the
 * same.
 */
class AutobillerTest {
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    @Test fun theBalancesLinesReadAsTheWebsitesDo() {
        val w = shared.words.autobiller
        assertEquals(4, w.limits.day)
        assertEquals(500.0, w.limits.limit, 0.0)
        assertEquals("Manage it on the website", w.word("onWebsite"))
        assertTrue(w.pay["covers"]!!.startsWith("With Autobiller on"))
        val days = cases.getValue("autobillerDays").jsonArray.map { it.jsonObject }
        assertTrue(days.size >= 8)
        for (d in days) {
            val today = d["today"].str() ?: ""
            assertEquals(today, d["day"].str(), AutobillerLines.chargeDay(today))
            assertEquals(today, d["next"].str(), AutobillerLines.nextChargeDay(today))
        }
        val list = cases.getValue("autobiller").jsonArray.map { it.jsonObject }
        assertTrue(list.size >= 6)
        for (c in list) {
            val a = TyrebiterApi.json.decodeFromJsonElement(AutobillerState.serializer(), c.getValue("a"))
            assertEquals("$c", c["balance"].str(), AutobillerLines.balanceLine(a, w))
            assertEquals("$c", c["owes"].str(), AutobillerLines.owesLine(a, w))
        }
        assertEquals(w.word("off"), AutobillerLines.balanceLine(null, w))
    }

    @Test fun theBalanceAndThePlanPickerCarryIt() {
        val json = """{"balance":-49,"authenticated_at":"2026-12-01T00:00:00Z","settings":{},"entries":[],"pending":[],"withdrawals":[],"autobiller":{"on":true,"card":{"id":7,"name":"Visa ending 4242","brand":"visa","last4":"4242","exp_month":12,"exp_year":2030,"state":"ok"},"balance":-49,"owe":49,"next_on":"2027-01-07","charge":{"id":3,"due_on":"2027-01-07","owed":49,"fee":1.23,"total":50.23,"charged":null,"status":"told","card":"Visa ending 4242"}}}"""
        val b = TyrebiterApi.json.decodeFromString(Balance.serializer(), json)
        val a = b.autobiller!!
        assertTrue(a.on)
        assertEquals("Visa ending 4242", a.card?.name)
        assertEquals(50.23, a.charge!!.total, 0.0)
        assertEquals(10.0, b.rules.least(b.balance), 0.0)
        assertEquals(7.5, b.rules.least(-7.5), 0.0)
        assertNull(TyrebiterApi.json.decodeFromString(Balance.serializer(), """{"balance":0}""").autobiller)
        // the saved cards say which card it charges, while it's on
        assertEquals(7L, TyrebiterApi.json.decodeFromString(SavedCards.serializer(), """{"max":5,"adding":true,"cards":[],"autobiller":7}""").autobiller)
        val on = TyrebiterApi.json.parseToJsonElement("""{"on":true,"room":500}""").jsonObject
        val off = TyrebiterApi.json.parseToJsonElement("""{"on":false,"room":500}""").jsonObject
        assertEquals(500.0, autobillerRoom(on), 0.0)
        assertEquals(0.0, autobillerRoom(off), 0.0)
        assertEquals(0.0, autobillerRoom(null), 0.0)
    }
}
