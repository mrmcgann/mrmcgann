package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DealerOffers
import au.com.tyrebiter.app.data.OfferLink
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import java.io.File
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A business's special offer and finance offer on its listing (migration 163): the API's answer
 * (tests/fixtures/api/lot-dealer-offers.json), said in its words, and never a finance offer without all of it. The iPhone app's
 * DealerOffersTests read the same.
 */
class DealerOffersTest {
    private val json = TyrebiterApi.json
    private val words = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val offers = TyrebiterApi.parseListing(fixture("lot-dealer-offers.json")).bundle.offers!!

    @Test fun aSpecialOffer() {
        val o = offers.special!!
        assertEquals(listOf("Special offer", "Free towbar, fitted", "See the offer ›"), listOf(o.tag, o.title, o.see))
        assertEquals("On until the end of Thursday 28 January (Brisbane time).", o.until)
        assertTrue(o.foot.startsWith("Offered by Westside Trucks, which has to honour it"))
        assertEquals("Hi, I'd like to know more about your offer: Free towbar, fitted.", o.ask?.text)
        assertNull(o.picture)
        assertTrue(o.link!!.opens)
    }

    @Test fun aFinanceOfferHasItsThreeFiguresAndTheirNoteOrIsNone() {
        val f = offers.finance!!
        assertEquals(listOf("Repayments", "Interest rate", "Comparison rate"), f.figures.map { it.label })
        assertEquals(listOf("$114 a week*", "7.99% p.a.", "9.25% p.a.*"), f.figures.map { it.value })
        // the law's warning beside the comparison rate, word for word
        assertTrue(f.note.contains(words.finance.warning) && f.note.contains("Comparison rate for a secured loan of $30,000 over 5 years."))
        assertEquals(11, f.rows.size)
        assertEquals("Saltbush Motor Finance, Australian credit licence 123456", f.rows.last().value)
        assertEquals(listOf("Ask about finance", "Compare other lenders"), listOf(f.ask, f.compare))
        // without one of its figures, or its note, there's no offer to show
        val given = json.parseToJsonElement(fixture("lot-dealer-offers.json")).jsonObject.getValue("offers").jsonObject.getValue("finance").jsonObject
        fun read(finance: Map<String, kotlinx.serialization.json.JsonElement>) = json.decodeFromJsonElement(DealerOffers.serializer(), JsonObject(mapOf("finance" to JsonObject(finance))))
        assertEquals(f, read(given).finance)
        assertNull(read(given + ("figures" to JsonArray(given.getValue("figures").jsonArray.take(2)))).finance)
        assertNull(read(given + ("note" to JsonPrimitive(""))).finance)
        assertNull(read(given - "note").finance)
    }

    @Test fun aListingWithNoneAndALinkThatIsntSecure() {
        assertNull(TyrebiterApi.parseListing(fixture("lot-branded.json")).bundle.offers)
        assertFalse(OfferLink("See it", "http://westsidetrucks.example").opens)
        assertFalse(OfferLink("See it", "javascript:alert(1)").opens)
    }

    @Test fun askingAboutFinance() {
        assertNotNull(words.buy.enquiryKinds.lastOrNull())
        assertEquals("finance" to "Finance", words.buy.enquiryKinds.last().let { it.id to it.label })
        assertTrue(listOf("financeLead", "sendFinance", "sentFinance").all { words.buy.enquiry[it].isNotEmpty() })
    }
}
