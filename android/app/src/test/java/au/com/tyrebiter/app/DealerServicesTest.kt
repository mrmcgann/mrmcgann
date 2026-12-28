package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DealerService
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StorePage
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Dealer services (migration 107; the reference site's Dealer Services), word for word with the website: the six in the reference site's
 * order, the tiles as serviceTiles() makes them (tests/fixtures/words/app.json), and a branded listing's and a store page's
 * services as the API sends them (tests/fixtures/api). The iPhone app's tests read the same cases.
 */
class DealerServicesTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theTilesTheWebsitesWay() {
        val words = shared.words.stores.services
        assertEquals(listOf("workshop", "parts", "trade_ins", "finance", "warranties", "insurance"), words.kinds.map { it.key })
        assertEquals(listOf("Workshop & servicing", "Parts & accessories", "Trade-ins", "Finance", "Warranties", "Insurance"), words.kinds.map { it.name })
        assertTrue(words.title == "Dealer services" && words.view == "View" && words.askThem == "Ask them about it" && words.linkMax == 200)
        assertEquals("Ask about finance", words.ask("finance"))
        assertEquals("Hi, I'd like to ask about trade-ins.", words.askText("trade-ins"))
        assertTrue(words.warranty.startsWith("You don't need a warranty"))
        val all = cases.getValue("serviceTiles").jsonArray.map { it.jsonObject }
        assertEquals(10, all.size)
        assertEquals("Repairer licence MVRL 12345", words.licence("MVRL 12345"))
        for (c in all) {
            val list = (c["list"] as? JsonArray)?.map { it.jsonObject }?.map { DealerService(it.str("kind") ?: "", it.str("link"), it.str("licence")) } ?: emptyList()
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { "${it.str("key")}:${it.str("link") ?: "-"}:${it.str("licence") ?: "-"}" }
            assertEquals("$c", want, words.tiles(list).map { "${it.key}:${it.link ?: "-"}:${it.licence ?: "-"}" })
        }
    }

    @Test fun aBrandedListingAndAStorePageCarryThem() {
        val store = TyrebiterApi.parseListing(fixture("lot-branded.json")).bundle.seller?.store!!
        assertTrue(store.branded)
        assertEquals(listOf("workshop", "parts", "trade_ins", "finance"), store.services.map { it.kind })
        assertEquals(listOf("https://westsidetrucks.example/service", "https://westsidetrucks.example/parts", null, null),
            shared.words.stores.services.tiles(store.services).map { it.link })
        val page = TyrebiterApi.json.decodeFromString(StorePage.serializer(), fixture("store.json"))
        assertEquals(listOf("workshop", "parts", "trade_ins", "finance"), page.store.services.map { it.kind })
        // a listing whose store has none (or isn't branded): none
        assertTrue(TyrebiterApi.parseListing(fixture("lot-spin.json")).bundle.seller?.store?.services?.isEmpty() == true)
        assertTrue(TyrebiterApi.parseListing(fixture("lot-dealer.json")).bundle.seller?.store?.services?.isEmpty() == true)
    }
}
