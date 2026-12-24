package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.FixedOfferBrief
import au.com.tyrebiter.app.data.FixedOfferDoc
import au.com.tyrebiter.app.data.FixedOfferLines
import au.com.tyrebiter.app.data.FixedOfferSendView
import au.com.tyrebiter.app.data.FixedOfferView
import au.com.tyrebiter.app.data.FixedOffers
import au.com.tyrebiter.app.data.FixedSentLines
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Fixed Price Offers (migration 131): the member's offer and the seller's, decoded as the API gives them, and their lines
 * word for word with the website's fixedOfferLines(), fixedOfferWatchLine() and fixedOfferSentLines()
 * (tests/fixtures/words/app.json). The iPhone kit's FixedOfferTests read the same.
 */
class FixedOfferTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theMembersLinesAreTheWebsites() {
        val words = shared.words.buy.fixedOffer
        assertTrue(words["title"] == "A Fixed Price Offer for you" && words["decline"] == "No thanks")
        assertTrue(list("fixedOfferLines").size >= 10)
        for (c in list("fixedOfferLines")) {
            val o = json.decodeFromJsonElement(FixedOfferView.serializer(), c.getValue("o"))
            val zone = shared.zone(o.state)
            val out = c.getValue("out").jsonObject
            val want = FixedOfferLines(out.str("line") ?: "", out.str("until") ?: "", out.str("note") ?: "", out.str("done"), (out["open"] as? JsonPrimitive)?.booleanOrNull ?: false)
            assertEquals("$c", want, FixedOffers.lines(o, zone, words))
            assertEquals("$c", c.str("watch"), FixedOffers.watchLine(o, zone, words))
        }
    }

    @Test fun theSellersLinesAreTheWebsites() {
        val words = shared.words.mine.fixedOffer
        assertTrue(FixedOffers.dayLabel(1, words) == "1 day" && FixedOffers.dayLabel(7, words) == "7 days")
        assertEquals(3, words.list("rules").size)
        assertTrue(list("fixedOfferSentLines").size >= 9)
        for (c in list("fixedOfferSentLines")) {
            val o = json.decodeFromJsonElement(FixedOfferDoc.serializer(), c.getValue("o"))
            val out = c.getValue("out").jsonObject
            val got = FixedOffers.sentLines(o, shared.zone(c.str("state")), (c["buyOnly"] as? JsonPrimitive)?.booleanOrNull ?: false, words)
            assertEquals("$c", FixedSentLines(out.str("sent") ?: "", out.str("progress") ?: ""), got)
        }
    }

    @Test fun theAnswersDecode() {
        val me = json.decodeFromString(LotMeAnswer.serializer(), """{"state":{"my_max":null,"is_seller":false,"watched":true,"fixed_offer":{"price":180,"left":1,"quantity":1,"buy_only":false,"ends_at":"2026-12-28T05:42:00Z","status":"open","mine":"sent","bought":null,"invoice_id":null,"state":"QLD","seller":"Fern131"},"fixed_ask":null}}""").state
        val o = me?.fixedOffer
        assertNotNull(o)
        assertTrue(o!!.price == 180.0 && o.isOpen && o.seller == "Fern131")
        assertNull(me.fixedAsk)
        val brief = json.decodeFromString(FixedOfferBrief.serializer(), """{"can":true,"reach":3,"asks":1,"offer":null}""")
        assertTrue(brief.shown && brief.reach == 3)
        assertFalse(json.decodeFromString(FixedOfferBrief.serializer(), """{"can":true,"reach":0,"asks":0,"offer":null}""").shown)
        val view = json.decodeFromString(FixedOfferSendView.serializer(), """{"can":true,"problem":null,"until":"2027-02-06T09:00:00Z","left":1,"state":"QLD","prices":{"highest_bid":200,"buy_now":null,"start":40},"bidders":[{"key":"Kiad Nomlet","top":200,"highest":true}],"watchers":1,"asks":0}""")
        assertTrue(view.suggested == 200.0 && view.bidders.first().highest && view.watchers == 1)
        assertTrue(FixedOffers.priceProblem("180") == null && FixedOffers.priceProblem("$1,250") == null && FixedOffers.priceOf("$1,250") == 1250.0)
        assertTrue(FixedOffers.priceProblem("179.5") != null && FixedOffers.priceProblem("") != null && FixedOffers.priceProblem("0") != null)
    }
}
