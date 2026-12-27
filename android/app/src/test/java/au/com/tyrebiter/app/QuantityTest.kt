package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BidBox
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.MineLines
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * Buy Now only listings with a quantity (migration 89; the reference site's multiple-quantity listings, for parts and accessories):
 * the lines held to the website's (app.json's buyOnly cases, and the selling ones in MineTest and SellingTest), the shared
 * words, and the listing, the buyer's side and the seller's sales as the API sends them (tests/fixtures/api/
 * lot-buynow.json, live-buynow.json, lot-me-buynow.json and seller-buynow.json). The iPhone kit's tests read the same.
 */
class QuantityTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String, group: JsonObject = cases) = group.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull ?: 0.0

    @Test fun theBoxsLinesAreTheWebsites() {
        assertEquals(4, list("buyOnly").size)
        for (c in list("buyOnly")) {
            val q = c.num("q").toInt()
            val total = c.num("total")
            assertEquals("$c", c.str("title"), BuyLines.buyOnlyTitle(q, total))
            assertEquals("$c", c.str("lead"), BuyLines.buyOnlyLead("Bosch alternator 12V 90A", q))
            assertEquals("$c", c.str("available"), BuyLines.availableLine(q))
            assertEquals("$c", c.str("sold"), BuyLines.soldCountLine(q))
            assertEquals("$c", c.str("bought"), BuyLines.boughtLine(q))
            assertEquals("$c", c.str("what"), BuyLines.saleWhat("Bosch alternator 12V 90A", q))
            assertEquals("$c", c.str("boughtSome"), BuyLines.purchaseBoughtSome("rory_qld", q, total / q, total))
        }
        val sell = cases.getValue("sell").jsonObject
        assertEquals(1, list("closesBuy", sell).size)
        for (c in list("closesBuy", sell)) assertEquals(c.str("out"), SellLines.closesBuy(c.str("when")!!))
    }

    @Test fun theSharedWords() {
        val buy = shared.words.buy
        assertTrue(buy.buyOnly["label"] == "Buy Now" && buy.buyOnly["soldOut"] == "Sold out." && buy.buyOnly["confirm"].isNotEmpty() && buy.buyOnly["own"].isNotEmpty())
        val sell = shared.words.sell
        assertEquals(listOf("auction", "classified", "buynow"), sell.saleKinds.map { it.key })
        assertEquals(1000, sell.quantityMax)
        assertEquals(listOf("auction", "buynow"), sell.saleKinds(parts = true).map { it.key })
        assertEquals(listOf("auction", "classified"), sell.saleKinds(parts = false).map { it.key })
        assertTrue(shared.category("car-parts")?.parts == true && shared.category("car-stereos")?.parts == true && shared.category("cars")?.parts == false)
        assertTrue(sell.list["buyOnlyPrice"].isNotEmpty() && sell.list["quantity"].isNotEmpty() && sell.list["quantityHint"].isNotEmpty() && sell.list["quantityHintLive"].isNotEmpty())
        val mine = shared.words.mine
        assertTrue(mine.editNoteBuy.isNotEmpty() && mine.edit["edit_sold"]?.startsWith("One has sold") == true)
        assertTrue(mine.words["buyOnly"] == "Buy Now" && mine.words["quantity"] == "Quantity" && mine.words["saleCancelled"].isNotEmpty() && mine.words["noneBought"].isNotEmpty())
        assertTrue(mine.sale["tellHintSome"].isNotEmpty())
        // the blank form starts with one
        assertEquals("1", sell.blank["quantity"]?.jsonPrimitive?.contentOrNull)
    }

    @Test fun aBuyNowOnlyListingAsTheAPISendsIt() {
        val l = TyrebiterApi.parseListing(fixture("lot-buynow.json"))
        val lot = l.bundle.lot
        assertTrue(lot.isBuyOnly && !lot.isAsking && lot.quantity == 12 && lot.quantitySold == 2 && lot.left == 10)
        assertTrue(lot.price == 289.0 && lot.shownPrice == 289.0 && lot.buyNow == null && lot.reserveLabel == null)
        assertEquals("Buy Now · 10 available", lot.priceLabel)
        // the box's copy of it, before the first from the edge, and the edge's own
        var box = BidBox(LiveState.of(lot, l.trade), lot.startPrice ?: 0.0)
        assertTrue(box.live.quantity == 12 && box.live.left == 10)
        val live = json.decodeFromString(LiveState.serializer(), fixture("live-buynow.json"))
        assertTrue(live.quantity == 12 && live.quantitySold == 2 && live.status == "live")
        // what's sold never goes backwards from an older copy
        box = box.apply(live.copy(quantitySold = 5, rev = live.rev + 1), Instant.now())
        assertEquals(7, box.live.left)
        box = box.apply(live, Instant.now())
        assertEquals(5, box.live.quantitySold)
        // sold out: the card says so
        val gone = lot.copy(status = "sold", quantitySold = 12)
        assertTrue(gone.left == 0 && gone.priceLabel == "Sold out")
    }

    @Test fun theBuyersSideAndTheSellersSales() {
        val me = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-buynow.json")).state!!
        assertTrue(me.purchases.size == 1 && me.bought == 2 && me.invoiceId == me.purchases.first().id)

        val listings = json.parseToJsonElement(fixture("seller-buynow.json")).jsonObject.getValue("listings")
            .let { json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }
        val mine = listings.single()
        assertTrue(mine.buyOnly && mine.quantity == 12 && mine.quantitySold == 2 && mine.left == 10 && mine.shownPrice == 289.0)
        assertEquals("sold", mine.editState(Instant.parse("2026-12-18T06:00:00Z")))
        val sale = mine.sales.single()
        assertTrue(sale.quantity == 2 && sale.price == 578.0 && sale.status == "deposit_paid")
        assertEquals("2 for $578 · 18 Dec", MineLines.saleLine(sale.quantity, sale.price, sale.at))
        val contact = sale.sale!!
        assertTrue(contact.buyOnly && contact.quantity == 2 && contact.unitPrice == 289.0 && contact.buyer?.name == "Nate Hollis" && !contact.paid)
        assertEquals("2 sold for $578. Your buyer pays you directly by Monday 21 December.", MineLines.soldSome(contact.quantity, contact.price, contact.dueAt))
        assertNull(sale.feedback)
    }

    @Test fun buyingHowMany() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "POST" to "/api/buy-now" -> 200 to """{"invoiceId":"00000000-0000-4000-8000-0000000000c3"}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api()
        assertEquals("00000000-0000-4000-8000-0000000000c3", api.buyNow(10760, 3))
        assertTrue(fake.requests.last().str("lotId") == "10760" && fake.requests.last().str("quantity") == "3")
        api.buyNow(10716)
        assertEquals("1", fake.requests.last().str("quantity"))
    }
}
