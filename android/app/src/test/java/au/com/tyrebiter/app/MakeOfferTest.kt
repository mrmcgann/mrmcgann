package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.MakeOffer
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.MyOfferLines
import au.com.tyrebiter.app.data.MyPriceOffer
import au.com.tyrebiter.app.data.PriceOffer
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.SellerOfferLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.answerOffer
import au.com.tyrebiter.app.data.makeOffer
import au.com.tyrebiter.app.data.now
import au.com.tyrebiter.app.data.replyToOffer
import au.com.tyrebiter.app.data.takeOffers
import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Make an offer, with counter-offers (migration 150): whether a listing takes them and what one can be, the member's side
 * and the seller's, word for word with the website's src/lib/makeOffer.ts (tests/fixtures/words/app.json), and the API's
 * own answers (lot-offers.json, lot-me-offers.json, seller-offers.json and purchase-arranged.json). The iPhone kit's
 * MakeOfferTests read the same.
 */
class MakeOfferTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.prim(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }
    private fun JsonObject.str(k: String) = prim(k)?.contentOrNull
    private fun JsonObject.num(k: String) = prim(k)?.doubleOrNull
    private fun JsonObject.bool(k: String) = prim(k)?.booleanOrNull ?: false
    private fun JsonObject.obj(k: String) = this[k] as? JsonObject

    @Test fun whetherItTakesOffersAndWhatOneCanBe() {
        val w = shared.words.buy.makeOffer
        assertTrue(list("takesOffers").size >= 20)
        for (c in list("takesOffers")) {
            val l = c.getValue("lot").jsonObject
            val lot = CardLot(
                id = 1, title = "x", status = l.str("status") ?: "", method = l.str("method"), takesOffers = l.bool("takes_offers"), sellerType = l.str("seller_type"),
                startsAt = l.str("starts_at"), endsAt = l.str("ends_at"), hasReserve = l.bool("has_reserve"), reserveMet = l.bool("reserve_met"),
                askingPrice = l.num("asking_price"), buyNowPrice = l.num("buy_now_price"), currentBid = l.num("current_bid"), bidCount = (l.num("bid_count") ?: 0.0).toInt(),
                quantity = (l.num("quantity") ?: 1.0).toInt(), quantitySold = (l.num("quantity_sold") ?: 0.0).toInt(),
            )
            assertEquals("$c", c.bool("out"), MakeOffer.takes(lot, Instant.parse(c.str("now"))))
            val range = c.getValue("range").jsonObject
            assertEquals("$c", MakeOffer.Range(range.num("min")!!, range.num("max")), MakeOffer.range(lot))
        }
        for (c in list("offerHint")) assertEquals("$c", c.str("out"), MakeOffer.hint(c.num("min") ?: 1.0, c.num("max"), w))
        for (c in list("offerMoney")) assertEquals("$c", c.str("out"), MakeOffer.money(c.num("amount")!!, (c.num("quantity") ?: 1.0).toInt()))
        assertTrue(list("offerProblem").size >= 15)
        for (c in list("offerProblem")) assertEquals("$c", c.str("out"), MakeOffer.problem(c.str("text") ?: "", c.num("min") ?: 1.0, c.num("max"), w))
        // the limits are the database's, as the website has them
        val limits = json.parseToJsonElement(File("src/main/assets/shared.json").readText()).jsonObject.getValue("words").jsonObject
            .getValue("buy").jsonObject.getValue("makeOffer").jsonObject.getValue("limits").jsonObject
        assertTrue(limits.num("hours") == MakeOffer.HOURS.toDouble() && limits.num("most") == MakeOffer.MOST.toDouble() && limits.num("priceMax") == MakeOffer.PRICE_MAX)
    }

    @Test fun theBuyersLinesAreTheWebsites() {
        val w = shared.words.buy.makeOffer
        assertTrue(w["title"] == "Make an offer" && w.list("ack").size == 3 && w.map("why").size == 11)
        assertTrue(list("myOfferLines").size >= 30)
        for (c in list("myOfferLines")) {
            val m = json.decodeFromJsonElement(MyPriceOffer.serializer(), c.getValue("m"))
            val zone = shared.zone(c.str("state"))
            val want = c.obj("out")?.let {
                val act = when (it.str("act")) { "takeBack" -> MyOfferLines.Act.TakeBack; "answer" -> MyOfferLines.Act.Answer; else -> null }
                MyOfferLines(it.str("title") ?: "", it.str("line") ?: "", it.str("until"), act, it.str("again"))
            }
            assertEquals("$c", want, MakeOffer.mine(m, zone, w))
            assertEquals("$c", c.str("watch"), MakeOffer.watchLine(m.offer, zone, w))
        }
        assertEquals("Take your offer back? It still counts toward your 7.", MemberWords.fill(w["takeBackAsk"], mapOf("most" to "${MakeOffer.MOST}")))
    }

    @Test fun theSellersLinesAreTheWebsites() {
        val w = shared.words.mine.offers
        assertTrue(w["title"] == "Offers" && w.map("how").size >= 19)
        for (c in list("offerDeliveryLine")) {
            assertEquals("$c", c.str("out"), MakeOffer.deliveryLine(c.obj("d")?.let { json.decodeFromJsonElement(DeliveryChoice.serializer(), it) }, c.num("shipping")))
        }
        for (c in list("counterProblem")) {
            assertEquals("$c", c.str("out"), MakeOffer.counterProblem(c.str("text") ?: "", c.num("amount")!!, c.num("max"), w))
            assertEquals("$c", c.str("hint"), MakeOffer.counterHint(c.num("amount")!!, c.num("max"), w))
        }
        assertTrue(list("sellerOfferLines").size >= 25)
        for (c in list("sellerOfferLines")) {
            val o = json.decodeFromJsonElement(PriceOffer.serializer(), c.getValue("o"))
            val zone = shared.zone(c.str("state"))
            val out = c.getValue("out").jsonObject
            assertEquals("$c", SellerOfferLines(out.str("who")!!, out.str("feedback")!!, out.str("price")!!, out.str("how")!!, out.str("until")!!), MakeOffer.seller(o, zone, w))
            c.str("earlier")?.let { assertEquals("$c", it, MakeOffer.earlierLine(o, zone, w)) }
        }
        for (c in list("offersNow")) assertEquals("$c", c.str("out"), MakeOffer.nowLine(c.bool("on"), c.str("problem"), w))
        for (c in list("acceptAsk")) {
            val o = PriceOffer(amount = c.num("amount")!!, quantity = (c.num("quantity") ?: 1.0).toInt())
            assertEquals("$c", c.str("out"), MakeOffer.acceptAsk(o, (c.num("left") ?: 1.0).toInt(), w))
        }
        for (c in list("offersToAnswer")) {
            val rows = c.getValue("rows").jsonArray.map { json.decodeFromJsonElement(MyListing.serializer(), it) }
            val want = c.getValue("out").jsonArray.map { it.jsonObject }.map { Triple(it.num("lot")!!.toLong(), it.num("offer")!!.toLong(), it.str("line")) }
            assertEquals("$c", want, MakeOffer.toAnswer(rows, shared::zone, w).map { Triple(it.lot, it.offer.id, it.line) })
        }
    }

    @Test fun theAnswersDecode() {
        val at = Instant.parse("2026-12-18T06:00:00Z")
        val listing = TyrebiterApi.parseListing(fixture("lot-offers.json"))
        val lot = listing.bundle.lot
        assertTrue(lot.takesOffers && lot.sellerType == "private" && MakeOffer.takes(lot, at))
        assertFalse(MakeOffer.takes(TyrebiterApi.parseListing(fixture("lot-asking.json")).bundle.lot, at))

        val me = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-offers.json")).state?.priceOffer!!
        assertTrue(me.can && me.left == 6 && me.max == 12000.0 && me.offer?.counter == 11500.0)
        val lines = MakeOffer.mine(me, shared.zone("QLD"), shared.words.buy.makeOffer)!!
        assertTrue(lines.act == MyOfferLines.Act.Answer && lines.line == "The seller would take $11,500." && lines.again == "You can make another offer (6 left).")

        val mine = json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), json.parseToJsonElement(fixture("seller-offers.json")).jsonObject.getValue("listings"))
        val pajero = mine.first { it.id == 10820L }.priceOffers!!
        assertTrue(pajero.on && pajero.can && pajero.open.map { it.status } == listOf("open", "countered") && pajero.earlier.map { it.status } == listOf("declined"))
        val nuts = mine.first { it.id == 10821L }
        val two = nuts.priceOffers!!.open.single()
        assertTrue(nuts.left == 5 && two.quantity == 2 && two.shipping == 30.0)
        // sold by an offer: the listing says how, and only the sale for how much
        val bonnet = mine.first { it.id == 10822L }
        assertTrue(bonnet.status == "sold" && bonnet.soldPrice == null && bonnet.shownPrice == 150.0 && bonnet.sale?.arrange == false)
        val jazz = mine.first { it.id == 10823L }
        assertTrue(jazz.shownPrice == 6000.0 && jazz.sale?.arrange == true)

        val purchase = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-arranged.json"))
        assertTrue(purchase.contacts!!.arrange && purchase.contacts!!.pay == null && purchase.contacts!!.seller?.mobile == "0491570156")
    }

    @Test fun anAuctionSoldByAnOfferNeverSaysForHowMuch() {
        val buy = shared.words.buy
        val sold = CardLot(id = 1, title = "x", status = "sold", category = "car-parts", method = "auction", currentBid = 900.0, bidCount = 4)
        assertTrue(sold.soldByOffer && sold.shownPrice == null && sold.priceLabel == buy.soldByOffer["card"] && sold.priceText(buy) == buy.soldByOffer["title"])
        val won = sold.copy(soldPrice = 950.0)
        assertTrue(!won.soldByOffer && won.priceLabel == "Sold for" && won.priceText(buy) == "$950")
        assertEquals("${buy.soldByOffer["title"]}. ${buy.soldByOffer["line"]}", au.com.tyrebiter.app.data.BuyLines.soldLine(false, null))
        assertEquals(buy.soldByOffer["short"], MemberWords.watchResult("sold", "sold", null, 900.0, method = "auction"))
        assertEquals(buy.soldByOffer["mine"], MemberWords.watchResult("sold", "won", null, 900.0, method = "classified"))
    }

    @Test fun theBidsMoveWhatAnOfferCanBe() {
        val lot = CardLot(id = 1, title = "x", status = "live", category = "car-parts", method = "auction", buyNowPrice = 400.0)
        val now = lot.now(LiveState(status = "live", currentBid = 150.0, bidCount = 2, endsAt = "2026-12-31T09:00:00Z", reserveMet = true, buyNowPrice = 400.0))
        assertTrue(MakeOffer.range(lot).min == 1.0 && MakeOffer.range(now) == MakeOffer.Range(151.0, 399.0) && now.reserveMet)
        assertEquals(lot, lot.now(null))
    }

    @Test fun theCallsAreTheApis() = runBlocking {
        val made = """{"can":false,"min":1,"max":399,"stock":1,"used":1,"left":6,"offer":{"id":7,"amount":250,"quantity":1,"status":"open","ends_at":"2026-12-28T05:42:00Z"}}"""
        val fake = FakeApi { r -> 200 to if (r.path == "/api/seller/price-offer" && r.str("op") == "accept") """{"id":7,"invoice_id":"inv-9"}""" else made }
        val api = fake.api()
        val mine = api.makeOffer(901, 250.0, delivery = mapOf("delivery" to JsonPrimitive("pickup")))
        assertTrue(mine.left == 6 && mine.offer?.waiting == true)
        api.replyToOffer(901, "withdraw")
        assertTrue(api.answerOffer(7, "accept"))
        assertFalse(api.answerOffer(7, "counter", 320.0))
        api.takeOffers(901, false)
        assertEquals(
            listOf(
                "/api/price-offer" to """{"lotId":901,"op":"make","amount":250.0,"quantity":1,"delivery":"pickup"}""",
                "/api/price-offer" to """{"lotId":901,"op":"withdraw"}""",
                "/api/seller/price-offer" to """{"offerId":7,"op":"accept"}""",
                "/api/seller/price-offer" to """{"offerId":7,"op":"counter","amount":320.0}""",
                "/api/seller/price-offer" to """{"lotId":901,"op":"switch","on":false}""",
            ),
            fake.requests.map { it.path to it.body },
        )
        // a refusal is thrown in the API's words, never swallowed
        val refused = FakeApi { 400 to """{"error":"That offer has run out."}""" }.api()
        val said = runCatching { refused.answerOffer(7, "accept") }.exceptionOrNull()
        assertEquals("That offer has run out.", said?.message)
        assertNull(runCatching { refused.takeOffers(901, true) }.getOrNull())
    }
}
