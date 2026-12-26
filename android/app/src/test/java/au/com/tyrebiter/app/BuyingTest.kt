package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BidBox
import au.com.tyrebiter.app.data.BidRow
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.FavouriteAnswer
import au.com.tyrebiter.app.data.FavouriteState
import au.com.tyrebiter.app.data.FeedbackSummary
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.LotMeAnswer
import au.com.tyrebiter.app.data.MemberProfile
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.PurchaseItem
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipOption
import au.com.tyrebiter.app.data.StoreLines
import au.com.tyrebiter.app.data.TradeIn
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId

/**
 * Buying, word for word with the website (tests/fixtures/words/app.json, from src/lib/buyWords.ts and its neighbours),
 * and the API's own answers for a bid, a purchase and a member's page (tests/fixtures/api). The iPhone app's tests read
 * the same cases.
 */
class BuyingTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val buy = shared.words.buy
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonObject.strings(k: String) = (this[k] as? kotlinx.serialization.json.JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    private val me = "00000000-0000-4000-8000-00000000f1a5"

    @Test fun theNextBid() {
        assertTrue(list("nextBid").size >= 8)
        for (c in list("nextBid")) assertEquals("$c", c.num("out")!!, BuyLines.nextBid(c.num("current_bid") ?: 0.0, (c.num("bid_count") ?: 0.0).toInt(), c.num("start_price") ?: 0.0), 0.0)
    }

    @Test fun theBidBoxesWords() {
        val extended = buy.bid["extended"]
        assertEquals("The auction has been extended by 2 minutes.", extended)
        assertEquals(4, list("bidLines").size)
        for (c in list("bidLines")) {
            val n = c.num("n")!!
            assertEquals(c.str("help"), BuyLines.bidHelp(n))
            assertEquals(c.str("minimum"), BuyLines.bidMinimum(n))
            assertEquals(c.str("helpReserve"), BuyLines.bidHelp(n, true))
            assertEquals(c.str("outbid"), BuyLines.bidOutbid(n, n - 1))
            assertEquals(c.str("tied"), BuyLines.bidOutbid(n, n))
            assertEquals(c.str("leadingAll"), BuyLines.bidLeading(n, n))
            assertEquals(c.str("leadingAllReserve"), BuyLines.bidLeading(n, n, extended, false))
            assertEquals(c.str("leading"), BuyLines.bidLeading(n, n * 2))
            assertEquals(c.str("leadingExtended"), BuyLines.bidLeading(n, n + 1, extended))
            assertEquals(c.str("confirmTitle"), BuyLines.confirmTitle(n))
            assertEquals(c.str("confirmLead"), BuyLines.confirmLead("2018 Toyota HiLux SR5", n))
            assertEquals(c.str("confirmLeadReserve"), BuyLines.confirmLead("2018 Toyota HiLux SR5", n, true))
            assertEquals(c.str("place"), BuyLines.placeBid(n))
            assertEquals(c.str("buyTitle"), BuyLines.buyNowTitle(n))
            assertEquals(c.str("sold"), BuyLines.soldLine(false, n))
            assertEquals(c.str("soldMine"), BuyLines.soldLine(true, n))
            assertEquals(c.str("offerLast"), BuyLines.offerLast(n, "pending"))
            assertEquals(c.str("offerLastDeclined"), BuyLines.offerLast(n, "declined"))
            assertEquals(c.str("offerAsk"), BuyLines.offerAsk(n))
            assertEquals(c.str("quickHint"), BuyLines.quickBidHint(n, n + 250))
            assertEquals(c.str("quickLeading"), BuyLines.quickBidResult("a 2012 Mazda2", true, n, n + 900))
            assertEquals(c.str("quickLeadingExtended"), BuyLines.quickBidResult("a 2012 Mazda2", true, n, n + 900, extended))
            assertEquals(c.str("quickHintReserve"), BuyLines.quickBidHint(n, n + 250, true))
            assertEquals(c.str("quickLeadingAll"), BuyLines.quickBidResult("a 2012 Mazda2", true, n, n, reserveMet = false))
            assertEquals(c.str("quickOutbid"), BuyLines.quickBidResult("a 2012 Mazda2", false, n, n - 1))
            assertEquals(c.str("quickTied"), BuyLines.quickBidResult("a 2012 Mazda2", false, n, n))
        }
        for (c in list("untilClose")) assertEquals(c.str("out"), BuyLines.bidUntilClose(c.bool("hasReserve")))
        for (c in list("buyLead")) assertEquals(c.str("out"), BuyLines.buyNowLead(c.str("title").orEmpty()))
        for (c in list("sold")) assertEquals(c.str("out"), BuyLines.soldLine(false, c.num("price")))
        assertTrue(list("bigJump").size >= 6)
        for (c in list("bigJump")) {
            assertEquals("$c", c.bool("big"), BuyLines.isBigJump(c.num("typed")!!, c.num("min")!!))
            assertEquals(c.str("line"), BuyLines.bigJumpLine(c.num("typed")!!, c.num("min")!!))
        }
        for (c in list("payWays")) {
            assertEquals(c.str("out"), BuyLines.payWays(c.strings("ways"), c.bool("gst"), buy.bid["noFees"]))
            assertEquals(c.str("buyNote"), BuyLines.buyNowNote(c.strings("ways")))
        }
        for (c in list("referred")) assertEquals(c.str("out"), BuyLines.referredLine(c.bool("leading"), c.num("bid")!!, c.str("by")))
        for (c in list("offerLine")) assertEquals(c.str("out"), BuyLines.offerLine(c.str("by")))
    }

    @Test fun aPurchasesWords() {
        assertEquals(2, list("purchase").size)
        for (c in list("purchase")) {
            val ref = c.str("ref").orEmpty()
            val who = c.str("who").orEmpty()
            val price = c.num("price")!!
            val inc = c.bool("inc")
            assertEquals(c.str("record"), BuyLines.purchaseRecord(ref))
            assertEquals(c.str("bought"), BuyLines.purchaseBought(who, price))
            assertEquals(c.str("gst"), BuyLines.purchaseGst(inc))
            assertEquals(c.str("pay"), BuyLines.purchasePay(who, price, c.str("by")))
            assertEquals(c.str("cancelled"), BuyLines.purchaseCancelled(inc))
            assertEquals(c.str("pickup"), BuyLines.purchasePickup("1 Test Street, Fortitude Valley QLD 4006", if (inc) "Ring the bell at the back gate" else null))
        }
        for (c in list("purchaseTag")) {
            val (tone, words) = BuyLines.purchaseTag(c.str("status").orEmpty(), c.str("buyer_says_paid_at"))
            assertEquals("$c", c.strings("out"), listOf(tone, words))
        }
    }

    @Test fun deliveryAndPayment() {
        assertTrue(list("delivery").size >= 8)
        for (c in list("delivery")) {
            val l = c.getValue("lot").jsonObject
            val shipping = (l["shipping"] as? kotlinx.serialization.json.JsonArray)?.map { o -> o.jsonObject.let { ShipOption(it["label"], it["cost"], it["to"]) } } ?: emptyList()
            assertEquals("$l", c.strings("out"), BuyLines.deliveryLines(
                l.str("pickup"), shipping, l.bool("ship_arrange"), l.str("suburb"), l.str("state"),
                l.bool("ship_free"), l.str("ship_per"), l.str("method"), l.num("quantity"), l.num("ship_combine"),
                l.num("ship_handling"), l.str("ship_cutoff"), l.strings("ship_times"), c.str("zone") ?: "Brisbane",
            ))
        }
        for (c in list("payment")) {
            val l = c.getValue("lot").jsonObject
            assertEquals("$l", c.strings("out"), BuyLines.paymentLines(l.strings("pay_methods"), l.str("pay_note"), shared.words.pay))
        }
        // the seller's form reads a typed cost: only its digits and point count
        assertEquals(45.0, BuyLines.cleanShipping(listOf(ShipOption(JsonPrimitive("Perth"), JsonPrimitive("\$45 flat")))).first().second, 0.0)
        assertTrue(BuyLines.cleanShipping(listOf(ShipOption(JsonPrimitive("Perth"), JsonPrimitive("1.2.3")))).isEmpty())
        assertTrue(BuyLines.cleanShipping(listOf(ShipOption(JsonPrimitive("Perth"), JsonNull))).isEmpty())
        assertEquals(10, BuyLines.cleanShipping(List(12) { ShipOption(JsonPrimitive("Perth"), JsonPrimitive(5)) }).size)
    }

    @Test fun feedbackWords() {
        val fb = shared.words.feedback
        assertEquals(listOf("positive", "neutral", "negative"), fb.ratings.map { it.key })
        assertTrue(fb.commentMax == 280 && fb.changeDays == 30 && fb.rating("negative")?.label == "Negative")
        assertEquals("Choose positive, neutral or negative.", fb.ask["rating"])
        for (c in list("comment")) assertEquals(c.str("text"), c.str("out"), BuyLines.commentProblem(c.str("text").orEmpty(), fb.commentMax))
        for (c in list("summary")) {
            val s = (c["summary"] as? JsonObject)?.let { json.decodeFromJsonElement(FeedbackSummary.serializer(), it) }
            assertEquals(c.str("out"), Words.feedbackLine(s))
        }
        for (c in list("since")) assertEquals(c.str("out"), Words.sinceLine(c.str("iso")))
        for (c in list("clock")) assertEquals(c.str("iso"), c.str("out"), BuyLines.clockTime(c.str("iso"), ZoneId.of(c.str("zone")!!)))
        assertTrue(list("textOn").size >= 10)
        for (c in list("textOn")) assertEquals("$c", c.str("out"), BuyLines.textOn(c.str("hex")))
    }

    @Test fun theSharedBuyingWords() {
        assertEquals("Get authenticated to bid.", buy.gate["title"])
        assertTrue(buy.gate.map("steps")["4"]?.contains("\$10") == true)
        assertTrue(buy.confirm.list("ack").size == 3 && buy.buyNow.list("ack").size == 3)
        assertTrue(buy.closed.list("working").size == 2 && buy.closed["passed"] == "Passed in.")
        assertTrue(buy.report.list("kinds").size == 4 && buy.paySteps.size == 4)
        assertTrue(buy.rightsFor("business").contains("Australian Consumer Law") && buy.rightsFor(null).contains("private owner"))
        assertTrue(buy.rightsLineFor("private") != buy.rightsLineFor("business"))
        assertTrue(buy.seePurchase == "See your purchase" && buy.purchase["iPaid"] == "I've paid the seller")
        assertTrue(buy.lot["noFees"].startsWith("No buyer fees.") && buy.lot["unregistered"].contains("unregistered") && buy.lot["gstInc"].contains("GST"))
        // an asking price (migration 64): the website's own lines, word for word
        assertTrue(buy.asking["label"] == "Asking price" && buy.asking.list("safety").size == 3 && buy.lot["noFeesAsking"].startsWith("No buyer fees."))
        assertTrue(list("askingLine").size >= 3 && list("listedAgo").size >= 8)
        for (c in list("askingLine")) assertEquals("$c", c.str("out"), BuyLines.askingLine(c.num("price")!!, c.bool("near"), buy.asking["nearOffer"]))
        for (c in list("listedAgo")) assertEquals("$c", c.str("out"), BuyLines.listedAgo(c.str("iso"), Instant.parse(c.str("now"))))
        assertTrue(list("watchedLine").size >= 5)
        for (c in list("watchedLine")) assertEquals("$c", c.str("out"), BuyLines.watchedLine(c.num("watchers")?.toInt() ?: 0, c.bool("mine"), buy.lot))
        assertTrue(list("locatedLine").size >= 4)
        for (c in list("locatedLine")) assertEquals("$c", c.str("out"), BuyLines.locatedLine(c.str("where").orEmpty(), c.num("views")?.toInt() ?: 0, buy.lot))
        // a store's sale (migration 67): was, how much off and its end, word for word
        assertTrue(buy.onSale == "On sale" && list("saleLines").size >= 8)
        for (c in list("saleLines")) {
            val l = c["lot"] as JsonObject
            val sale = BuyLines.saleLines(l.str("method"), l.num("asking_price"), l.num("was_price"), l.str("sale_ends_at"), Instant.parse(c.str("now")))
            val out = c["out"] as? JsonObject
            assertEquals("$c", out?.let { BuyLines.Sale(it.str("was")!!, it.str("off"), it.str("ends")!!) }, sale)
        }
    }

    @Test fun anAskingPriceListing() {
        // migration 64: contacted, not bid on (the same listing as lot.json, put up with an asking price)
        val lot = TyrebiterApi.parseListing(fixture("lot-asking.json")).bundle.lot
        assertTrue(lot.isAsking && lot.askingPrice == 32500.0 && lot.price == 32500.0 && lot.nearOffer && lot.showPhone && lot.startsAt != null)
        assertTrue(lot.reserveLabel == null && lot.buyNow == null && lot.shownPrice == 32500.0)
        val auction = TyrebiterApi.parseListing(fixture("lot.json")).bundle.lot
        assertTrue(!auction.isAsking && auction.askingPrice == null && !auction.nearOffer && auction.showPhone)
    }

    @Test fun aBusinessesEnquiryForms() {
        // migration 79: the days and times a business offers in words, word for word with the website's
        assertTrue(list("enquiryDay").size >= 6 && list("enquiryTime").size >= 8)
        for (c in list("enquiryDay")) assertEquals("$c", c.str("out"), BuyLines.enquiryDay(c.str("day") ?: ""))
        for (c in list("enquiryTime")) assertEquals("$c", c.str("out"), BuyLines.enquiryTime(c.str("time") ?: ""))
        // a store's opening hours, a day at a time
        assertTrue(list("hoursLine").size >= 5)
        for (c in list("hoursLine")) {
            val hours = (c["hours"] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } } ?: emptyMap()
            assertEquals("$c", c.str("out"), StoreLines.hoursLine(hours, c.str("day") ?: ""))
        }
        // its listing carries its forms (lot-dealer.json: lot-asking.json sold through a store)
        val f = TyrebiterApi.parseListing(fixture("lot-dealer.json")).bundle.seller?.store?.forms!!
        assertTrue(f.viewing && f.tradeIn && f.state == "QLD" && f.note!!.startsWith("Test drives welcome"))
        assertEquals(listOf("2026-12-21", "2026-12-22", "2026-12-26"), f.days.map { it.day })
        assertEquals("Saturday 26 December", BuyLines.enquiryDay(f.days[2].day))
        assertEquals("5:00 pm", BuyLines.enquiryTime(f.days[0].times.last()))
        assertNull(TyrebiterApi.parseListing(fixture("lot-asking.json")).bundle.seller?.store)
        // the words: the kinds in the form's order, and a trade-in checked before it goes
        assertEquals(listOf("general", "viewing", "trade_in"), buy.enquiryKinds.map { it.id })
        assertEquals(listOf("Email", "Arrange a viewing", "Trade-in"), buy.enquiryKinds.map { it.label })
        assertTrue(buy.enquiry["zone"] == "Times are {city} time." && "{mobile}" in buy.enquiry["phone"] && buy.enquiry["sentViewing"].isNotEmpty())
        assertEquals(buy.enquiry["tradeYear"], TradeIn(year = "15", make = "Toyota", model = "Corolla").problem(buy.enquiry))
        assertEquals(buy.enquiry["tradeMakeModel"], TradeIn(year = "2015", make = "Toyota", model = " ").problem(buy.enquiry))
        assertNull(TradeIn(year = "2015", make = "Toyota", model = "Corolla").problem(buy.enquiry))
        assertEquals(listOf("watch_offer", "discover", "dealer_reply", "suggestions"), shared.words.alerts.emailOnly)
        assertTrue(shared.words.alerts.rows.any { it.id == "discover" })
        assertTrue(shared.words.alerts.rows.any { it.id == "dealer_reply" })
        assertTrue(shared.words.alerts.rows.any { it.id == "watch_offer" })
    }

    @Test fun aBrandedListing() {
        // migration 85: a business with a Premium dealer package (lot-branded.json: lot-dealer.json once branded)
        val l = TyrebiterApi.parseListing(fixture("lot-branded.json")).bundle
        val st = l.seller?.store!!
        assertTrue(st.branded && st.name == "Westside Trucks" && st.tagline == "Tippers, tilt trays and prime movers" && st.website == "https://westsidetrucks.example")
        assertTrue(st.place == "Wacol, QLD" && st.listings == 8 && (st.about?.length ?: 0) <= 450 && st.about!!.startsWith("A family business"))
        assertTrue(st.logoUrl!!.startsWith("https://photos.example/storage/store-images/") && st.bannerUrl!!.endsWith(".png"))
        assertTrue(st.hours["mon"] == listOf("08:30", "17:30") && st.hours["sun"] == null && st.promos.size == 2 && st.promos.all { it.url != null })
        assertEquals(listOf(10599L, 10701L, 10590L, 10704L), l.more.map { it.id })
        // its standard text at the end of every listing's description (migration 86)
        assertTrue(st.standardText!!.startsWith("Westside Trucks has sold work trucks from Wacol since 1998."))
        // without a package that includes it: its store, not its branding, and nothing more saved before migration 85
        val plain = TyrebiterApi.parseListing(fixture("lot-dealer.json")).bundle
        assertTrue(plain.seller?.store?.branded == false && plain.seller?.store?.promos?.isEmpty() == true && plain.more.isEmpty())
        assertNull(plain.seller?.store?.standardText)
        // the lines, word for word with the website's
        val lot = buy.lot
        assertTrue(lot["dealer"] == "About the dealer" && lot["from"] == "From" && lot["website"].isNotEmpty() && lot["dealerOther"].isNotEmpty())
        assertTrue(list("moreFromLine").size >= 2 && list("seeAllLine").size >= 5 && list("todayLine").size >= 8)
        for (c in list("moreFromLine")) assertEquals("$c", c.str("out"), BuyLines.moreFromLine(c.str("store").orEmpty(), lot))
        for (c in list("seeAllLine")) assertEquals("$c", c.str("out"), BuyLines.seeAllLine(c.num("n"), lot))
        for (c in list("todayLine")) {
            val hours = (c["hours"] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } } ?: emptyMap()
            val got = BuyLines.todayLine(hours, shared.zone(c.str("state")), java.time.Instant.parse(c.str("now")), lot)
            assertEquals("$c", c.str("out"), got)
        }
    }

    @Test fun aListingsBiddingParts() {
        val l = TyrebiterApi.parseListing(fixture("lot-bid.json"))
        val lot = l.bundle.lot
        assertTrue(lot.id == 10599L && lot.status == "live" && lot.hasReserve)
        assertTrue(l.trade.leaderId == me && l.trade.sellerType == "private" && l.trade.gstStatus == "private")
        assertTrue(l.trade.pickup == "allowed" && l.trade.payMethods == listOf("bank") && l.trade.shipping.isEmpty() && !l.trade.shipArrange && !l.trade.reserveNear)
        assertTrue(l.bundle.history.size == 4 && l.bundle.history.first().amount == 6000.0 && l.bundle.history.first().bidder == "Seelh Nvmtem")
        assertTrue(l.bundle.questions.size == 1 && l.bundle.questions.first().answer?.startsWith("Yes") == true)
        assertTrue(l.bundle.relist == null && l.bundle.seller?.name == "wanda_wings" && l.bundle.seller?.store == null && l.bundle.seller?.summary?.total == 10)

        val live = json.decodeFromString(LiveState.serializer(), fixture("live.json"))
        assertTrue(live.status == "live" && live.currentBid == 6000.0 && live.bidCount == 4 && live.hasReserve && !live.reserveMet && live.serverTime != null)
        val mine = json.decodeFromString(LotMeAnswer.serializer(), fixture("lot-me.json")).state!!
        assertTrue(mine.myMax == 6000.0 && mine.watched && mine.isLeader == true && !mine.isSeller && mine.remindHours == 1 && !mine.favouriteSeller)
        assertTrue(mine.questions.size == 2 && mine.questions.any { it.answer == null && it.status == "open" } && mine.lastOffer == null && mine.invoiceId == null)
        val history = json.decodeFromString(ListSerializer(BidRow.serializer()), fixture("history.json"))
        assertTrue(history.size == 4 && history.map { it.amount } == history.map { it.amount }.sortedDescending())
        assertEquals(FavouriteState(on = false, isSelf = false), json.decodeFromString(FavouriteAnswer.serializer(), fixture("favourite-state.json")).state)
    }

    @Test fun theBidBox() {
        val l = TyrebiterApi.parseListing(fixture("lot-bid.json"))
        val now = Instant.parse("2026-12-18T08:00:00Z")
        var box = BidBox(LiveState.of(l.bundle.lot, l.trade), l.bundle.lot.startPrice ?: 0.0)
        assertTrue(box.minNext == 6050.0 && box.shownPrice == 6000.0 && box.buyNow == null)
        assertTrue(box.leading(me) && !box.leading("someone") && !box.leading(null))
        assertTrue(!box.mine(null, null) && box.mine(null, "abc"))

        // an older copy (by the listing's change number) never shows over a newer one, and the server's clock is kept
        box = box.copy(live = box.live.copy(rev = 8))
        val older = box.live.copy(rev = 7, bidCount = 9, currentBid = 5750.0, serverTime = "2026-12-18T08:00:05Z")
        assertTrue(box.older(older))
        box = box.apply(older, now)
        assertTrue(box.live.currentBid == 6000.0 && box.skewMs == 5_000L)
        // a withdrawal does show: a lower price, fewer bids, and Buy Now back (migration 152)
        val withdrawn = box.live.copy(rev = 9, bidCount = 2, currentBid = 5500.0, buyNowPrice = 9000.0)
        assertTrue(!box.older(withdrawn))
        box = box.apply(withdrawn, now)
        assertTrue(box.minNext == 5550.0 && box.buyNow == 9000.0)
        box = box.apply(box.live.copy(rev = 10, bidCount = 5, currentBid = 6250.0), now)
        assertEquals(6300.0, box.minNext, 0.0)
        // closed by the clock, or by its state; sold shows what it sold for
        box = box.apply(box.live.copy(endsAt = "2026-12-18T08:00:03Z"), now)
        assertTrue(box.ended(now))
        box = box.apply(box.live.copy(status = "sold", soldPrice = 6400.0, winnerId = "me"), now)
        assertTrue(box.ended(now.minusSeconds(3600)) && box.shownPrice == 6400.0 && box.mine("me", null))

        // before anyone bids the opening price shows, and Buy Now until the bid reaches it
        val fresh = BidBox(LiveState(status = "live", endsAt = "2026-12-20T08:00:00Z", buyNowPrice = 9000.0), 5000.0)
        assertTrue(fresh.shownPrice == 5000.0 && fresh.minNext == 5000.0 && fresh.buyNow == 9000.0 && !fresh.ended(now))
        assertNull(fresh.copy(live = fresh.live.copy(currentBid = 9000.0, bidCount = 3)).buyNow)
    }

    @Test fun purchasesAndMembers() {
        val list = json.decodeFromString(ListSerializer(PurchaseItem.serializer()), fixture("purchases.json"))
        assertTrue(list.size == 1 && list[0].status == "paid" && list[0].title.isNotEmpty() && list[0].lotId > 0 && list[0].ref.startsWith("TB-"))
        assertTrue(list[0].shownTotal == 25000.0 && list[0].tag.second == "Paid" && list[0].lots?.backdrop == "tangerine")

        val waiting = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase.json"))
        assertTrue(waiting.awaiting && !waiting.paid && waiting.purchase.ref == "TB-100102" && waiting.purchase.price == 25000.0)
        val pay = waiting.contacts?.pay!!
        assertTrue(pay.accountName == "Sam Seller" && pay.bsb == "062-000" && pay.accountNumber == "12345678" && pay.payid == null)
        assertTrue(waiting.who == "Sam Seller" && waiting.contacts?.pickup == null && waiting.lot.gstStatus == "private")
        val fb = waiting.feedback!!
        assertTrue(fb.mine == null && fb.theirs == null && fb.role == "buyer" && fb.hasName)

        val paid = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-paid.json"))
        assertTrue(paid.paid && paid.contacts?.pickup?.address == "9 Seller Street, Penrith NSW 2750")
        val mine = paid.feedback?.mine!!
        val theirs = paid.feedback?.theirs!!
        assertTrue(mine.rating == "positive" && mine.comment == "Easy to deal with, exactly as described." && theirs.fromRole == "seller" && theirs.reply == null)
        val now = Instant.parse("2026-12-18T08:00:00Z")
        assertFalse(paid.feedback!!.open(now))
        assertTrue(paid.feedback!!.canChange(now, 30))
        assertFalse(paid.feedback!!.canChange(now.plusSeconds(31L * 86_400), 30))

        val member = json.decodeFromString(MemberProfile.serializer(), fixture("member.json"))
        assertTrue(member.name == "wanda_wings" && member.mobileVerified && !member.suspended && member.summary.total == 10 && member.summary.percent == 100.0)
        assertTrue(member.feedback.size == 10 && member.feedback.all { it.rating == "positive" && it.fromName?.contains("*") == true })
        assertEquals(1, member.lots.size)
    }

    @Test fun buyingCalls() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "GET" to "/api/lots/10599/me" -> 200 to """{"state":{"my_max":7500,"is_leader":true,"watched":true}}"""
                "POST" to "/api/bid" -> 200 to """{"max":8000,"status":"leading","current_bid":6250,"ends_at":"2026-12-20T08:10:00Z","extended":true,"live":{"id":10599,"status":"live","current_bid":6250,"bid_count":6,"ends_at":"2026-12-20T08:10:00Z","reserve_met":true,"has_reserve":true,"leader_id":"me","buy_now_price":null,"quantity":1,"quantity_sold":0,"rev":12}}"""
                "DELETE" to "/api/bid" -> 200 to """{"ok":true,"current_bid":5500,"live":{"id":10599,"status":"live","current_bid":5500,"bid_count":2,"ends_at":"2026-12-20T08:10:00Z","reserve_met":false,"has_reserve":true,"leader_id":"someone","buy_now_price":9000,"rev":14}}"""
                "POST" to "/api/buy-now" -> 200 to """{"invoiceId":"inv-1"}"""
                "POST" to "/api/offer" -> 409 to """{"error":"Please accept the current terms first."}"""
                "GET" to "/api/favourites?name=wanda_wings" -> 200 to """{"state":{"on":true,"self":false}}"""
                "GET" to "/api/purchases/inv-1" -> 404 to """{"error":"Not found."}"""
                "GET" to "/api/lots/10600/phone" -> 200 to """{"phone":"0477 000 013","tel":"+61477000013"}"""
                "GET" to "/api/lots/10601/phone" -> 400 to """{"error":"The seller's number isn't shown on this listing. Email them instead."}"""
                "POST" to "/api/lots/10600/enquiry" -> 200 to """{"ok":true,"watched":true,"replied":false}"""
                "POST" to "/api/balance" -> if (r.str("op") == "topup") {
                    200 to """{"topup":{"id":1,"reference":"TU100","amount":20,"fee":1,"total":21,"method":"card"},"clientSecret":"pi_1_secret_1"}"""
                } else {
                    200 to """{"ok":true}"""
                }
                else -> 200 to "{}"
            }
        }
        val api = fake.api()
        assertEquals(7500.0, api.lotState(10599)?.myMax)
        val bid = api.bid(10599, 8000.0)
        assertTrue(bid.leading && bid.currentBid == 6250.0 && bid.extended)
        // the listing exactly as the bid left it, for the bid box and the watchlist's row
        assertTrue(bid.live!!.let { it.bidCount == 6 && it.leaderId == "me" && it.buyNowPrice == null && it.rev == 12L })
        val off = api.withdrawBid(10599)!!
        assertTrue(off.currentBid == 5500.0 && off.bidCount == 2 && off.buyNowPrice == 9000.0 && !off.reserveMet && off.rev == 14L)
        assertEquals("inv-1", api.buyNow(10599))
        assertEquals(409, failure { api.offer(10599, 7000.0) }.status)
        assertEquals(true, api.favouriteState("wanda_wings")?.on)
        assertEquals(404, failure { api.purchase("inv-1") }.status)
        val sheet = api.cardTopUp(20.0)
        assertTrue(sheet.intentId == "pi_1" && !sheet.paid && sheet.topup.reference == "TU100")
        assertTrue(api.confirmCardTopUp("pi_1"))
        api.ask(10599, "Is there a spare key?")
        api.report(10599, "Something else", "Looks odd")
        api.leaveFeedback("inv-1", "positive", "Great")
        api.replyFeedback(101, "Thanks")
        // an asking price (migration 64): the seller's number, and emailing them
        assertEquals("0477 000 013" to "+61477000013", api.sellerPhone(10600))
        assertEquals(400, failure { api.sellerPhone(10601) }.status)
        api.emailSeller(10600, "Is it still for sale?")
        val viewing = api.emailSeller(10600, "", "viewing", viewing = "2026-12-21" to "09:30", phone = true, copy = true)
        assertTrue(viewing.ok && viewing.watched)
        api.emailSeller(10600, "It has new tyres.", "trade_in", trade = TradeIn("2015", "Toyota", "Corolla", "120500", "ABC 123"))

        val sent = fake.requests
        assertEquals("""{"lotId":10599,"max":8000.0}""", sent.first { it.path == "/api/bid" && it.method == "POST" }.body)
        assertEquals("""{"lotId":10599}""", sent.first { it.method == "DELETE" }.body)
        assertEquals("""{"lotId":10599,"amount":7000.0}""", sent.first { it.path == "/api/offer" }.body)
        assertEquals("""{"op":"topup","amount":20.0,"method":"card","sheet":true}""", sent.first { it.path == "/api/balance" }.body)
        assertEquals("""{"op":"confirm-intent","intentId":"pi_1"}""", sent.last { it.path == "/api/balance" }.body)
        assertEquals("""{"lotId":10599,"question":"Is there a spare key?"}""", sent.first { it.path == "/api/questions" }.body)
        assertEquals("""{"lotId":10599,"type":"Something else","details":"Looks odd"}""", sent.first { it.path == "/api/reports" }.body)
        assertEquals(
            listOf("""{"invoiceId":"inv-1","rating":"positive","comment":"Great"}""", """{"id":101,"reply":"Thanks"}"""),
            sent.filter { it.path == "/api/feedback" }.map { it.body },
        )
        assertEquals(
            listOf(
                """{"message":"Is it still for sale?","kind":"general","phone":false,"copy":false}""",
                """{"message":"","kind":"viewing","phone":true,"copy":true,"viewing":{"day":"2026-12-21","time":"09:30"}}""",
                """{"message":"It has new tyres.","kind":"trade_in","phone":false,"copy":false,"trade":{"year":"2015","make":"Toyota","model":"Corolla","km":"120500","rego":"ABC 123"}}""",
            ),
            sent.filter { it.path == "/api/lots/10600/enquiry" }.map { it.body },
        )
    }

    @Test fun linksToBuying() {
        assertEquals(Route.Purchase("9b1c2d3e-0000-4000-8000-000000000001"), Route.fromLink("/account/invoices/9b1c2d3e-0000-4000-8000-000000000001"))
        assertEquals(Route.Member("wanda_wings"), Route.fromLink("https://tyrebiter.com.au/members/wanda_wings"))
        assertNull(Route.fromLink("/account/invoices"))
        assertTrue(Route.Purchase("x").home == Tab.Account && Route.Purchases.home == Tab.Account && Route.Member("x").home == null)
        listOf(Route.Purchases, Route.Purchase("inv-1"), Route.Member("wanda_wings")).forEach { assertEquals(it, Route.from(it.key)) }
    }
}
