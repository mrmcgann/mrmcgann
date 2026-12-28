package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.WatchOffer
import au.com.tyrebiter.app.data.WatchOfferLines
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A business's offer to the members watching its listing (migration 84), on the listing for a member who got it: the API's
 * own answer (tests/fixtures/api/lot-me-offer.json, the member's side of lot-branded.json's listing) and its lines, word
 * for word with the website's watchOfferLines() (tests/fixtures/words/app.json). The iPhone kit's WatchOfferTests read
 * the same.
 */
class WatchOfferTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theMemberWhoGotItSeesItOnTheListing() {
        val me = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-offer.json")).state
        val o = me?.watchOffer
        assertNotNull(o)
        o!!
        assertTrue(o.id == 7L && o.store == "Westside Trucks" && o.slug == "westside-trucks" && o.kind == "discount")
        assertTrue(o.price == 30500.0 && o.was == 32500.0 && o.asking == 32500.0 && o.extra == null && o.state == "QLD")
        assertTrue(o.lastDay == "2026-12-21" && o.endsAt == "2026-12-22T00:00:00+10:00" && me.watched && !me.isSeller)
        // it goes with the listing it's on
        val listing = TyrebiterApi.parseListing(fixture("lot-branded.json"))
        val store = listing.bundle.seller?.store
        assertTrue(listing.bundle.lot.id == 10716L && listing.bundle.lot.price == o.asking && store?.slug == o.slug && store?.name == o.store)
        // a member's side without one (saved before migration 84 had any to give, or for a member who didn't get it)
        assertNull(json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-shipping.json")).state?.watchOffer)

        val lines = BuyLines.watchOfferLines(o, shared.zone(o.state).name, shared.words.buy.watchOffer)
        assertEquals("Your offer from Westside Trucks", lines.title)
        assertTrue(lines.price == "$30,500" && lines.off == "$2,000 off the asking price" && lines.extra == null)
        assertEquals("Until the end of Monday 21 December (Brisbane time).", lines.ends)
        assertEquals("Hi, I'd like to take up your offer: $30,500. What's the next step?", lines.ask)
    }

    @Test fun theLinesAreTheWebsites() {
        val words = shared.words.buy.watchOffer
        assertTrue(words["price"] == "Your price" && words["extra"] == "With it, at the asking price" && words["ask"] == "Ask about this offer")
        assertEquals("For the members watching this listing. It ends early if the listing comes down.", words["note"])
        assertTrue(list("watchOfferLines").size >= 10)
        for (c in list("watchOfferLines")) {
            val o = json.decodeFromJsonElement(WatchOffer.serializer(), c.getValue("o"))
            val got = BuyLines.watchOfferLines(o, shared.zone(o.state).name, words)
            val out = c.getValue("out").jsonObject
            val want = WatchOfferLines(out.str("title") ?: "", out.str("price"), out.str("off"), out.str("extra"), out.str("extraLabel") ?: "", out.str("ends") ?: "", out.str("ask") ?: "")
            assertEquals("$c", want, got)
        }
    }
}
