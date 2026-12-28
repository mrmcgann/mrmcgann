package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.DeliveryChoice
import au.com.tyrebiter.app.data.DeliveryDraft
import au.com.tyrebiter.app.data.DisputeSummary
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.MineLines
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.SellerSale
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.ShipTo
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TradeLines
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.WordSet
import au.com.tyrebiter.app.data.sendShipping
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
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

/**
 * Shipping, the reference site's way (migration 90): the lines held to the website's (app.json's shipTotal, shippingCell, shipTo,
 * deliverySent and delivery cases), the shared words, the choice as the buyer makes it, and the listing, the buyer's
 * purchase and the seller's sale as the API sends them (tests/fixtures/api/lot-shipping.json, lot-me-shipping.json,
 * purchase-shipping.json, purchase-shipping-later.json and seller-shipping.json). The iPhone kit's tests read the same.
 */
class ShippingTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull

    /** A choice as a case writes it. */
    private fun choice(o: JsonObject?): DeliveryChoice? = o?.let {
        DeliveryChoice(it.str("key").orEmpty(), it.str("kind").orEmpty(), it.str("label").orEmpty(), it.num("cost"), it.str("per"))
    }

    private fun address(o: JsonObject?) = ShipTo(
        o?.str("name").orEmpty(), o?.str("line1").orEmpty(), o?.str("line2"), o?.str("suburb").orEmpty(), o?.str("state").orEmpty(), o?.str("postcode").orEmpty(),
    )

    @Test fun theLinesAreTheWebsites() {
        val words = shared.words.buy.delivery
        assertEquals(9, list("shipTotal").size)
        for (c in list("shipTotal")) {
            assertEquals("$c", c.num("out"), ShipLines.shipTotal(choice(c["choice"] as? JsonObject), (c.num("quantity") ?: 1.0).toInt()))
        }
        assertEquals(11, list("shippingCell").size)
        for (c in list("shippingCell")) {
            val got = ShipLines.shippingCell(choice(c["choice"] as? JsonObject), c.num("shipping"), (c.num("quantity") ?: 1.0).toInt(), c.str("note"), words)
            assertEquals("$c", c.str("out"), got)
        }
        assertEquals(10, list("shipTo").size)
        for (c in list("shipTo")) {
            val a = address(c["address"] as? JsonObject)
            assertEquals("$c", c.str("problem"), ShipLines.shipToProblem(a))
            val clean = ShipLines.cleanShipTo(a)
            assertEquals("$c", address(c["clean"] as? JsonObject), clean)
            assertEquals("$c", c.str("line"), ShipLines.shipToLine(clean))
        }
        for (c in list("deliverySent")) assertEquals(c.str("out"), ShipLines.deliverySent(c.num("amount")!!))
        // a cost the seller types: from $0 to $20,000, to the cent
        assertEquals(35.5, ShipLines.typedCost(" $35.50 ")!!, 0.0)
        assertNull(ShipLines.typedCost(""))
        assertNull(ShipLines.typedCost("20001"))
        assertNull(ShipLines.typedCost("1.2.3"))
    }

    /** Sending it on time (migration 95): app.json's toSend cases (My listings' "To send": late, then due today, then by
     *  its day; a Buy Now only listing's purchases each once), and where it's up to as the API sends it with a sale. */
    @Test fun sendingOnTime() {
        assertEquals(3, list("toSend").size)
        for (c in list("toSend")) {
            val rows = json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), c["rows"]!!)
            val got = MineLines.toSendList(rows).map { "${it.lot}|${it.what}|${it.invoice}|${it.ref}|${it.state}|${it.sendBy}|${it.courier}" }
            val want = (c["out"] as JsonArray).map { o ->
                val x = o as JsonObject
                "${x.str("lot")?.toDouble()?.toLong()}|${x.str("what")}|${x.str("invoice")}|${x.str("ref")}|${x.str("state")}|${x.str("sendBy")}|${x.str("courier")}"
            }
            assertEquals("$c", want, got)
        }
        val sale = json.decodeFromString(SellerSale.serializer(), """{"invoice":"i","ref":"TB-1","price":60,"status":"paid","send_by":"2026-12-23","send_state":"late"}""")
        assertEquals("late", sale.sendState)
        assertTrue(ShipLines.sendByLine(sale.sendBy, true, sale.sendState)!!.startsWith("Late: it was due to be sent by Wednesday 23 December."))
        assertEquals("Contact us", shared.words.buy.delivery["contactUs"])
        assertEquals("It was due to be sent by Wednesday 23 December and isn't marked as sent yet. Ask the seller what's happening.", ShipLines.sendByLine("2026-12-23", false, "late"))
        assertEquals("To send", shared.words.mine.words["toSend"])
    }

    /** Problems with a trade (migration 96): app.json's cancelLine, cancelledLine, refundLine and disputeLine cases, the
     *  purchase and the sale as the API sends a cancelled one, and the shared words. */
    @Test fun problemsWithATrade() {
        assertEquals(6, list("cancelLine").size)
        for (c in list("cancelLine")) {
            assertEquals("$c", c.str("out"), TradeLines.cancelLine(c.str("from"), c["can"]?.jsonPrimitive?.content == "true", c["seller"]?.jsonPrimitive?.content == "true"))
        }
        assertEquals(14, list("cancelledLine").size)
        for (c in list("cancelledLine")) {
            assertEquals("$c", c.str("out"), TradeLines.cancelledLine(c.str("day"), c.str("by"), c["seller"]?.jsonPrimitive?.content == "true", c.str("reason")))
        }
        assertEquals(6, list("refundLine").size)
        for (c in list("refundLine")) {
            val total = (c["total"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
            assertEquals("$c", c.str("out"), TradeLines.refundLine(total, c.str("day"), c["seller"]?.jsonPrimitive?.content == "true"))
        }
        val words = shared.words.buy
        assertEquals(8, list("disputeLine").size)
        for (c in list("disputeLine")) {
            val d = (c["dispute"] as? JsonObject)?.let { json.decodeFromJsonElement(DisputeSummary.serializer(), it) }
            assertEquals("$c", c.str("out"), TradeLines.disputeLine(d, c["seller"]?.jsonPrimitive?.content == "true", words.dispute))
        }
        assertEquals("Cancel the sale", words.cancel["button"])
        assertTrue(words.cancel["confirmLead"].contains("{total}"))
        assertEquals("File a dispute report", words.dispute["file"])
        assertEquals(6, words.dispute.reasons.size)
        assertEquals(5, words.dispute.outcomes.size)
        val p = json.decodeFromString(PurchaseDetail.serializer(), """
            {"purchase":{"id":"i","ref":"TB-1","lot_id":7,"status":"cancelled","price":60},"lot":{"title":"Horn"},
             "contacts":{"status":"cancelled","cancelled_by":"buyer","cancelled_day":"2027-01-12","refund_due":75,"refunded_day":null,"can_cancel":false,
              "dispute":{"id":41,"status":"open","reason":"no_refund","day":"2027-01-15","closed_day":null},"dispute_until":"2099-01-01T00:00:00+10:00"}}
        """.trimIndent())
        assertEquals("buyer", p.contacts?.cancelledBy)
        assertEquals(75.0, p.contacts?.refundDue)
        assertTrue(p.contacts?.dispute?.open == true && !p.canFileDispute())
        val s = json.decodeFromString(SellerSale.serializer(), """{"invoice":"i","ref":"TB-1","price":60,"status":"paid","send_state":"late","cancel_from":"2027-01-12","can_cancel":true}""")
        assertTrue(s.canCancel && s.cancelFrom == "2027-01-12" && !s.cancelled)
    }

    /** Delivery times and sending it (migration 93): app.json's dispatch, arrive, sendBy, tracking and shipTimes cases,
     *  the courier's and tracking number's checks in the shared words, and a choice's days and estimate as the API sends them. */
    @Test fun deliveryTimes() {
        assertEquals(7, list("dispatch").size)
        for (c in list("dispatch")) {
            val handling = (c["handling"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content?.toDoubleOrNull()
            assertEquals("$c", c.str("out"), ShipLines.dispatchLine(handling, c.str("cutoff"), c.str("zone").orEmpty()))
        }
        assertEquals(5, list("arrive").size)
        for (c in list("arrive")) {
            val arrive = (c["arrive"] as? JsonArray)?.map { (it as? JsonPrimitive)?.takeUnless { p -> p is JsonNull }?.contentOrNull }
            assertEquals("$c", c.str("out"), ShipLines.arriveLine(arrive))
        }
        assertEquals(11, list("sendBy").size)
        for (c in list("sendBy")) {
            val seller = (c["seller"] as? JsonPrimitive)?.content == "true"
            assertEquals("$c", c.str("out"), ShipLines.sendByLine(c.str("day"), seller, c.str("state")))
        }
        for (c in list("tracking")) assertEquals("$c", c.str("out"), ShipLines.trackingLine(c.str("courier"), c.str("number")))
        for (c in list("shipTimes")) assertEquals("$c", c.str("label"), ShipLines.shipTimeLabel(c.str("key")))
        val words = shared.words.buy.delivery
        assertEquals("Give the courier's name in up to 40 letters and numbers.", ShipLines.sentProblem("Aus Post!!", "", words))
        assertNull(ShipLines.sentProblem("Australia Post", "33 ABC 1234", words))
        assertEquals("Give the tracking number in up to 40 letters and numbers.", ShipLines.sentProblem("", "A".repeat(41), words))
        val choice = json.decodeFromString(DeliveryChoice.serializer(), """{"key":"ship:0","kind":"ship","label":"Courier","cost":15,"days":[2,5],"arrive":["2026-12-29","2027-01-04"]}""")
        assertEquals(listOf(2, 5), choice.days)
        assertEquals("Estimated delivery: Tuesday 29 December to Monday 4 January", ShipLines.arriveLine(choice.arrive))
    }

    /** Shipping by destination (migration 94): app.json's shipPlace, reach and cardShipping cases, a card and a choice as
     *  the API sends them, and an address that must fit an option for one state. */
    @Test fun byDestination() {
        for (c in list("costText")) assertEquals("$c", c.str("out"), ShipLines.costText(c["cost"]?.jsonPrimitive?.doubleOrNull))
        assertEquals(13, list("shipPlace").size)
        for (c in list("shipPlace")) {
            val code = c.str("code")
            assertEquals("$c", c.str("place"), ShipLines.shipPlace(code))
            assertEquals("$c", c.str("name"), ShipLines.shipDestName(code))
            assertEquals("$c", c.str("only"), ShipLines.destOnly(code))
        }
        for (c in list("reach")) {
            val ch = c["choice"] as? JsonObject
            assertEquals("$c", c.str("out"), ShipLines.reachProblem(ch?.str("kind"), ch?.str("to"), c.str("state")))
        }
        assertEquals(18, list("cardShipping").size)
        for (c in list("cardShipping")) {
            val l = c["lot"] as? JsonObject
            val got = if (l == null) null else ShipLines.cardShipping(
                l.str("status"), l.str("pickup"), (l["ship_free"] as? JsonPrimitive)?.content == "true",
                (l["shipping"] as? JsonArray)?.map { o -> o.jsonObject.let { au.com.tyrebiter.app.data.ShipOption(it["label"], it["cost"], it["to"]) } } ?: emptyList(),
                (l["ship_arrange"] as? JsonPrimitive)?.content == "true",
                (l["ship_handling"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content?.toDoubleOrNull(),
                (l["ship_times"] as? JsonArray)?.map { (it as? JsonPrimitive)?.takeUnless { p -> p is JsonNull }?.contentOrNull } ?: emptyList(),
                c.str("state"),
            )
            val want = (c["out"] as? JsonObject)?.let { o -> au.com.tyrebiter.app.data.CardShipping(o.str("line") ?: "", o.str("eta"), (o["free"] as? JsonPrimitive)?.content == "true") }
            assertEquals("$c", want, got)
        }
        val card = json.decodeFromString(au.com.tyrebiter.app.data.CardLot.serializer(), """{"id":7,"title":"Wiper blade","status":"live","category":"car-parts","pickup":"allowed","shipping":[{"label":"Courier","cost":15,"to":"AU"},{"label":"Brisbane metro","cost":8,"to":"QLD"}],"ship_handling":2,"ship_times":["2-5","1-2"]}""")
        assertEquals(au.com.tyrebiter.app.data.CardShipping("$8 shipping to Queensland", "Expected delivery in 3–4 business days", false), ShipLines.cardShipping(card, "QLD"))
        assertEquals("Shipping from $8", ShipLines.cardShipping(card, null)?.line)
        val choice = json.decodeFromString(DeliveryChoice.serializer(), """{"key":"ship:1","kind":"ship","label":"Brisbane metro","cost":8,"to":"QLD"}""")
        assertEquals("QLD", choice.to)
        val words = shared.words.buy
        val draft = DeliveryDraft("ship:1", ShipTo("Mel Ship", "3 Example Rd", null, "Newtown", "NSW", "2042"))
        assertEquals("That shipping option only delivers to Queensland.", draft.problem(listOf(choice), words.delivery))
        assertNull(draft.copy(address = draft.address.copy(state = "QLD")).problem(listOf(choice), words.delivery))
        assertTrue(words.deliverTo["label"] == "Delivering to" && words.cardShip["available"] == "Shipping available" && words.shipDests.firstOrNull() == "AU" && words.shipDests.size == 9)
    }

    @Test fun theSharedWords() {
        val buy = shared.words.buy
        assertTrue(buy.delivery["title"] == "How do you want to get it?" && buy.delivery["total"] == "Total to pay the seller" && buy.delivery["addressNote"].isNotEmpty())
        assertTrue(buy.ship["free"] == "Free shipping Australia-wide" && buy.ship["freeTag"] == "Free shipping")
        val sell = shared.words.sell
        assertEquals(listOf("free", "costs", "later", "none"), sell.shipModes.map { it.id })
        assertEquals(listOf("item", "order"), sell.shipPers.map { it.id })
        assertEquals(10, sell.shipMax)
        assertEquals("false", sell.blank["ship_free"]?.jsonPrimitive?.content)
        assertEquals("item", sell.blank["ship_per"]?.jsonPrimitive?.content)
        assertEquals("Shipping & payment", sell.step("delivery"))
    }

    @Test fun theSellersFormChoosesOneWay() {
        var f = ListingForm(mapOf("ship_free" to JsonPrimitive(false), "ship_arrange" to JsonPrimitive(false), "shipping" to JsonArray(emptyList())))
        assertEquals("none", f.shipMode)
        f = f.withShipMode("costs")
        assertTrue(f.shipMode == "costs" && f.shipping.size == 1)
        f = f.withShipMode("free")
        assertTrue(f.shipMode == "free" && f.shipping.isEmpty() && !f.flag("ship_arrange"))
        f = f.withShipMode("later")
        assertTrue(f.shipMode == "later" && !f.flag("ship_free"))
    }

    @Test fun theBuyersChoice() {
        val choices = listOf(
            DeliveryChoice("pickup", "pickup", "Pick-up from Eagle Farm, QLD", 0.0),
            DeliveryChoice("ship:0", "ship", "Courier Australia-wide", 25.0, "item"),
        )
        val words = WordSet(mapOf("chooseFirst" to JsonPrimitive("Choose how you want to get it.")))
        var d = DeliveryDraft().start(choices, ShipTo("Mel Hollis", "12 Example St", null, "Paddington", "QLD", "4064"))
        assertNull(d.key)
        assertEquals("Choose how you want to get it.", d.problem(choices, words))
        d = d.copy(key = "ship:0")
        assertNull(d.problem(choices, words))
        assertEquals("ship:0", (d.body(choices)["delivery"] as JsonPrimitive).content)
        assertEquals("Paddington", (d.body(choices)["shipTo"] as JsonObject).str("suburb"))
        d = d.copy(address = d.address.copy(postcode = "40"))
        assertEquals("Add the 4-digit postcode.", d.problem(choices, words))
        d = d.copy(key = "pickup")
        assertTrue(d.problem(choices, words) == null && d.body(choices)["shipTo"] == null)
        assertEquals("pickup", DeliveryDraft().start(listOf(choices[0]), null).key)
    }

    @Test fun asTheAPISendsIt() {
        val l = TyrebiterApi.parseListing(fixture("lot-shipping.json"))
        val d = l.bundle.delivery
        assertEquals(listOf("pickup", "ship:0", "ship:1", "later"), d.map { it.key })
        assertTrue(d[1].per == "item" && d[2].cost == 8.5 && d[3].cost == null)
        assertTrue(!l.trade.shipFree && l.trade.shipPer == "item")
        val lot = l.bundle.lot
        assertEquals(
            listOf("Pick-up from Eagle Farm, QLD", "Courier Australia-wide: \$25 each", "Brisbane metro: \$8.50 each", "Shipping arranged after the sale: the seller sends you the cost"),
            BuyLines.deliveryLines(l.trade.pickup, l.trade.shipping, l.trade.shipArrange, lot.suburb, lot.state, l.trade.shipFree, l.trade.shipPer, lot.method, lot.quantity.toDouble()),
        )
        val me = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-shipping.json")).state!!
        assertEquals("Paddington", me.shipTo?.suburb)

        val words = shared.words.buy.delivery
        val p = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-shipping.json"))
        val c = p.contacts!!
        assertTrue(c.delivery?.kind == "ship" && c.shipping == 75.0 && c.total == 942.0 && p.toPay == 942.0 && c.shipTo?.postcode == "4064" && p.choices.isEmpty())
        assertEquals("\$75 (\$25 each)", ShipLines.shippingCell(c.delivery, c.shipping, p.purchase.quantity, c.shipNote, words))
        assertEquals("Pay Hal Pickering \$942.", BuyLines.purchasePay(p.who, p.toPay, null))
        val later = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-shipping-later.json"))
        val lc = later.contacts!!
        assertTrue(lc.delivery?.kind == "later" && lc.shipping == 35.5 && lc.shipNote == "Courier, tracked" && lc.total == 613.5)
        assertEquals("\$35.50 (Courier, tracked)", ShipLines.shippingCell(lc.delivery, lc.shipping, later.purchase.quantity, lc.shipNote, words))

        val listings = json.parseToJsonElement(fixture("seller-shipping.json")).jsonObject.getValue("listings")
            .let { json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }
        val mine = listings.first()
        assertEquals(2, mine.sales.size)
        val laterSale = mine.sales.first().sale!!
        assertTrue(laterSale.shipsLater && laterSale.shipping == 35.5 && laterSale.total == 613.5)
        assertEquals("Mel Hollis, 12 Example St, Paddington QLD 4064", ShipLines.shipToLine(laterSale.shipTo))
        val courier = mine.sales.last().sale!!
        assertTrue(courier.delivery?.label == "Courier Australia-wide" && courier.total == 942.0 && !courier.shipsLater)
    }

    @Test fun buyingWithAWayToGetIt() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "POST" to "/api/buy-now" -> 200 to """{"invoiceId":"00000000-0000-4000-8000-0000000000d3"}"""
                "POST" to "/api/purchase", "POST" to "/api/seller/sale" -> 200 to """{"ok":true}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api()
        val choices = listOf(DeliveryChoice("ship:0", "ship", "Courier Australia-wide", 25.0, "item"))
        val d = DeliveryDraft().start(choices, ShipTo("Mel Hollis", "12 Example St", null, "Paddington", "qld", "4064"))
        api.buyNow(10770, 3, d.body(choices))
        val sent = fake.requests.last { it.path == "/api/buy-now" }.json!!
        assertTrue(sent.str("delivery") == "ship:0" && sent.str("quantity") == "3" && (sent["shipTo"] as JsonObject).str("state") == "QLD")
        api.chooseDelivery("inv-4", mapOf("delivery" to JsonPrimitive("later")))
        assertTrue(fake.requests.last().str("action") == "delivery" && fake.requests.last().str("invoiceId") == "inv-4")
        api.sendShipping("inv-4", 35.5, "Courier, tracked")
        assertTrue(fake.requests.last().str("action") == "shipping" && fake.requests.last().str("amount") == "35.5")
    }

    /** Combined shipping, a shipping template's (migration 92): its line on the listing, offered only with another purchase
     *  from the seller on its way, sent without an address, and a purchase sent with it (lot-combine.json,
     *  lot-me-combine.json, purchase-combine.json). */
    @Test fun combinedShipping() {
        val words = shared.words.buy.delivery
        val l = TyrebiterApi.parseListing(fixture("lot-combine.json"))
        val d = l.bundle.delivery
        assertEquals(listOf("pickup", "ship:0", "ship:1", "combine", "later"), d.map { it.key })
        assertEquals(2.0, l.trade.shipCombine)
        val combine = d.first { it.kind == "combine" }
        assertTrue(combine.label == "Combine with another item you've bought from this seller" && combine.per == "item")
        val lot = l.bundle.lot
        assertEquals(
            "Combined shipping, with another item from this seller: \$2 each",
            BuyLines.deliveryLines(l.trade.pickup, l.trade.shipping, l.trade.shipArrange, lot.suburb, lot.state, l.trade.shipFree, l.trade.shipPer, lot.method,
                lot.quantity.toDouble(), l.trade.shipCombine)[3],
        )
        assertEquals("\$6 (\$2 each)", ShipLines.shippingCell(combine, ShipLines.shipTotal(combine, 3), 3, null, words))

        // only with another purchase on its way: why not, or what it goes with; never an address
        assertEquals("Only once you've bought another item from this seller that's being sent to you and isn't paid for yet.", ShipLines.combineWith(null, words))
        val with = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me-combine.json")).state!!.combine!!
        assertEquals("It's sent with your Narva spotlights, pair (TB-10432), to Mel Hollis, 12 Example St, Paddington QLD 4064.", ShipLines.combineWith(with, words))
        val draft = DeliveryDraft().start(d, null).copy(key = "combine")
        assertEquals(words["combineOnly"], draft.problem(d, words, null))
        assertNull(draft.problem(d, words, with))
        assertEquals(mapOf("delivery" to JsonPrimitive("combine")), draft.body(d))

        // a purchase sent with it
        val p = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-combine.json"))
        val c = p.contacts!!
        assertTrue(c.delivery?.kind == "combine" && c.delivery?.with == "TB-10432" && c.delivery?.withTitle == "Narva spotlights, pair" && c.shipping == 6.0 && c.total == 873.0)
        assertEquals("\$6 (\$2 each)", ShipLines.shippingCell(c.delivery, c.shipping, p.purchase.quantity, c.shipNote, words))
    }
}
