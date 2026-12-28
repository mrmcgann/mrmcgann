package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ListingPlan
import au.com.tyrebiter.app.data.MineLines
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.SellerQuestion
import au.com.tyrebiter.app.data.SellingDays
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StatusWords
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.answerQuestion
import au.com.tyrebiter.app.data.confirmPaid
import au.com.tyrebiter.app.data.decide
import au.com.tyrebiter.app.data.endListing
import au.com.tyrebiter.app.data.listingFeeInvoice
import au.com.tyrebiter.app.data.relistListing
import au.com.tyrebiter.app.data.reportFailedSale
import au.com.tyrebiter.app.data.sellerListings
import au.com.tyrebiter.app.data.sellerQuestions
import au.com.tyrebiter.app.data.sellerReserve
import au.com.tyrebiter.app.data.sellingDays
import au.com.tyrebiter.app.data.setReserve
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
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
import java.io.File
import java.time.Instant

/**
 * My listings, word for word with the website (tests/fixtures/words/app.json "mine", from src/lib/sellWords.ts, listItem.ts
 * and listingPlans.ts), the API's own answers (tests/fixtures/api/seller-listings.json and seller-questions.json) and the
 * calls the seller's screens make. The iPhone app's tests read the same cases.
 */
class MineTest {
    private val json = TyrebiterApi.json
    private val mine = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject.getValue("mine").jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = mine.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull ?: 0.0
    private fun JsonObject.int(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull?.toInt()
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull
    private fun listings() = json.parseToJsonElement(fixture("seller-listings.json")).jsonObject.getValue("listings").let { json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), it) }

    @Test fun myListingsSentences() {
        for (c in list("noneInTab")) assertEquals(c.str("out"), MineLines.noneInTab(c.str("label")!!))
        for (c in list("reserveMet")) assertEquals(c.str("out"), MineLines.reserveMet(c.bool("met")))
        for (c in list("passedBids")) assertEquals(c.str("out"), MineLines.passedBids(c.num("bid")))
        for (c in list("paidFor")) assertEquals(c.str("out"), MineLines.paidFor(c.str("plan")!!, c.str("run")!!))
        assertEquals(3, list("referred").size)
        for (c in list("referred")) assertEquals("$c", c.str("out"), MineLines.referred(c.num("bid"), c.str("by")))
        for (c in list("offers")) assertEquals(c.str("out"), MineLines.offers(c.str("by")))
        for (c in list("bidsTitle")) assertEquals(c.str("out"), MineLines.bidsTitle(c.int("n")!!))
        assertEquals(5, list("feeInvoice").size)
        for (c in list("feeInvoice")) assertEquals("$c", c.str("out"), MineLines.feeInvoice(c.bool("raised")!!, c.bool("upgrade")!!, c.bool("refunded")!!))
        // a free promotion our team gave it (migration 83)
        assertEquals(3, list("given").size)
        for (c in list("given")) assertEquals("$c", c.str("out"), MineLines.given(c.str("plan")!!, c.str("why").orEmpty(), shared.words.mine.words))
        for (c in list("listedFor")) assertEquals(c.str("out"), MineLines.listedFor(c.int("days")!!))
        for (c in list("ended")) assertEquals(c.str("out"), MineLines.ended(c.int("window")!!, c.int("days")!!))
        for (c in list("takenDown")) assertEquals(c.str("out"), MineLines.takenDown(c.bool("sold")!!))
    }

    @Test fun decidingTheReserveTheSaleAndQuestions() {
        for (c in list("accept")) assertEquals(c.str("out"), MineLines.accept(c.num("amount"), c.bool("referral")!!))
        for (c in list("acceptAsk")) assertEquals(c.str("out"), MineLines.acceptAsk(c.num("amount")))
        for (c in list("declineAsk")) assertEquals(c.str("out"), MineLines.declineAsk(c.num("amount")))
        for (c in list("offerAt")) assertEquals("$c", c.str("out"), MineLines.offerAt(c.num("amount"), c.str("when")))
        for (c in list("reserveTitle")) assertEquals(c.str("out"), MineLines.reserveTitle(c.num("reserve"), c.bool("met")!!))
        for (c in list("sellAt")) assertEquals(c.str("out"), MineLines.sellAt(c.num("bid")))
        for (c in list("lowerAsk")) assertEquals(c.str("out"), MineLines.lowerAsk(c.num("to")))
        for (c in list("sellAsk")) assertEquals(c.str("out"), MineLines.sellAsk(c.num("bid")))
        for (c in list("lowered")) assertEquals(c.str("out"), MineLines.lowered(c.num("to"), c.bool("met")!!))
        for (c in list("sold")) assertEquals(c.str("out"), MineLines.sold(c.num("price"), c.str("by")))
        // Buy Now only (migration 89): each purchase a sale of its own
        assertTrue(list("soldSome").size == 2 && list("saleLine").size == 3)
        for (c in list("soldSome")) assertEquals("$c", c.str("out"), MineLines.soldSome(c.int("quantity")!!, c.num("price"), c.str("by")))
        for (c in list("soldOf")) assertEquals(c.str("out"), MineLines.soldOf(c.int("sold")!!, c.int("quantity")!!))
        for (c in list("salesTitle")) assertEquals(c.str("out"), MineLines.salesTitle(c.int("n")!!))
        for (c in list("saleLine")) assertEquals("$c", c.str("out"), MineLines.saleLine(c.int("quantity")!!, c.num("price"), c.str("at")))
        for (c in list("relistLeft")) assertEquals(c.str("out"), MineLines.relistLeft(c.int("left")!!))
        for (c in list("questionsTitle")) assertEquals(c.str("out"), MineLines.questionsTitle(c.int("open")!!))
        for (c in list("answered")) assertEquals(c.str("out"), MineLines.answered(c.int("n")!!))
        assertEquals(4, list("askedDay").size)
        for (c in list("askedDay")) assertEquals("$c", c.str("out"), MineLines.askedDay(c.str("iso")))
        for (c in list("asked")) assertEquals(c.str("out"), MineLines.asked(c.str("day")!!))
    }

    @Test fun theTabItOpensOnAndWhatCanBeEdited() {
        val tabs = shared.words.mine.tabs.map { it.key }
        assertEquals(listOf("pending", "active", "referred", "sold", "unsold"), tabs)
        assertEquals(8, list("tab").size)
        for (c in list("tab")) {
            val counts = c.getValue("counts").jsonObject.mapValues { (it.value as JsonPrimitive).doubleOrNull!!.toInt() }
            assertEquals("$c", c.str("out"), MineLines.tab(c.str("asked"), counts, tabs))
        }
        assertEquals(10, list("editState").size)
        for (c in list("editState")) {
            val l = c.getValue("lot").jsonObject
            assertEquals("$c", c.str("out"), MineLines.editState(l.str("status")!!, l.str("live_state"), l.str("ends_at"), l.num("bid_count"), Instant.parse(c.str("now")),
                l.str("method"), l.int("quantity_sold") ?: 0))
        }
    }

    @Test fun aPlanAndARunInWords() {
        val sell = shared.words.sell
        assertEquals(5, list("planName").size)
        for (c in list("planName")) {
            val p = c.getValue("plan").jsonObject
            val extras = (p["extras"]?.jsonArray ?: emptyList()).mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            assertEquals("$c", c.str("out"), MineLines.planName(ListingPlan(p.str("package") ?: "", extras), sell))
        }
        for (c in list("runLine")) assertEquals("$c", c.str("out"), MineLines.runLine(c.int("days"), c.int("hour"), sell.defaultRunDays, sell.defaultEndHour))
    }

    @Test fun theSharedWords() {
        val w = shared.words.mine
        assertTrue(w.words["soldIt"] == "Mark as sold" && w.words.list("listedAgain").size == 3)
        assertEquals(StatusWords("Decision needed", "sun"), w.status["referred"])
        assertEquals("Taken down", w.statusAsking["cancelled"]?.label)
        assertEquals(listOf("no_contact", "no_pay", "pulled_out", "agreed", "other"), w.failedReasons.map { it.id })
        assertTrue(w.paidSteps.size == 4 && w.relistLine.isNotEmpty())
        // the notice of disposal is for something registered, never for parts and gear
        assertEquals(w.paidSteps, MineLines.sellerSteps(w.paidSteps, parts = false, paid = false))
        assertEquals(w.paidSteps.take(3), MineLines.sellerSteps(w.paidSteps, parts = true, paid = false))
        // and once it's paid it's all there is left to do
        assertEquals(listOf("Lodge your notice of disposal with your state's transport department within the time it allows."), MineLines.sellerSteps(w.paidSteps, parts = false, paid = true))
        assertTrue(MineLines.sellerSteps(w.paidSteps, parts = true, paid = true).isEmpty())
        assertTrue(w.decide["yes"] == "Yes" && w.reserve["line"].isNotEmpty() && w.sale["tellHint"].isNotEmpty() && w.questions["none"].isNotEmpty())
        assertTrue(w.edit["edit_bids"]!!.startsWith("It has a bid") && w.editNote.isNotEmpty() && w.editLocks["year"]!!.contains("7 days"))
    }

    @Test fun theSellersListingsAsTheAPIGivesThem() {
        val w = shared.words.mine
        val all = listings()
        assertEquals(8, all.size)
        val counts = w.counts(all)
        assertEquals(mapOf("pending" to 1, "active" to 2, "referred" to 3, "sold" to 1, "unsold" to 1), counts)
        assertEquals("referred", MineLines.tab(null, counts, w.tabs.map { it.key }))
        val at = Instant.parse("2026-12-19T03:00:00Z")

        val live = all.first { it.title.startsWith("Toyota HiLux") }
        assertTrue(live.status == "live" && live.bidCount == 1 && live.currentBid == 15000.0 && live.hasReserve && !live.reserveMet)
        assertEquals(ListingPlan("standard", listOf("highlight")), live.plan)
        assertTrue(live.runDays == 7 && live.endHour == 19 && live.bids.first().bidder.isNotEmpty() && live.fees.size == 1 && live.watchers >= 1)
        assertTrue(w.status(live).label == "Live" && live.editState(at) == "bids")

        val asking = all.first { it.asking && it.status == "live" }
        assertTrue(asking.shownPrice == 24500.0 && asking.editState(at) == "open")
        val gone = all.first { it.status == "cancelled" }
        assertTrue(gone.ended == "sold" && w.status(gone).label == "Taken down")

        val sale = all.first { it.status == "sold" }.sale!!
        assertTrue(sale.price == 25000.0 && sale.buyer?.name == "Nate Hollis" && !sale.paid && !sale.problemOpen && sale.dueAt != null)
        val offered = all.first { it.status == "offers" && it.offers.isNotEmpty() }
        assertTrue(offered.pendingOffers.first().amount == 16500.0 && offered.decisionBy != null)
        val referred = all.first { it.status == "referred" }
        assertTrue(referred.currentBid > 0 && referred.decisionBy != null && w.status(referred).label == "Decision needed")
        val draft = all.first { it.status == "draft" }
        assertTrue(!draft.feePaid && draft.fees.isEmpty() && draft.bids.isEmpty())

        val questions = json.parseToJsonElement(fixture("seller-questions.json")).jsonObject.getValue("questions").let { json.decodeFromJsonElement(ListSerializer(SellerQuestion.serializer()), it) }
        assertTrue(questions.count { it.open } == 1 && questions.first { !it.open }.answer!!.isNotEmpty() && questions.all { it.lotId == live.id })
    }

    @Test fun theSellersCalls() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "GET" to "/api/seller/listings" -> 200 to fixture("seller-listings.json")
                "GET" to "/api/seller/questions" -> 200 to fixture("seller-questions.json")
                "GET" to "/api/seller/reserve?lot=10717" -> 200 to """{"reserve":18000}"""
                "GET" to "/api/seller/reserve?lot=10718" -> 200 to """{"reserve":null}"""
                "POST" to "/api/seller/reserve" -> 200 to """{"reserve_met":true}"""
                "POST" to "/api/seller/sale" -> 200 to if (r.str("action") == "relist") """{"ok":true,"lotId":10730}""" else """{"ok":true}"""
                "POST" to "/api/seller/decide" -> 400 to """{"error":"That offer has gone."}"""
                "GET" to "/api/app/config" -> 200 to """{"prices":{"classified_days":60,"renew_days":"21","renew_window_days":0}}"""
                "GET" to "/api/listing-fee/7" -> 200 to "%PDF-1.4"
                "GET" to "/api/listing-fee/8" -> 404 to """{"error":"We couldn't find that invoice."}"""
                else -> 200 to """{"ok":true}"""
            }
        }
        val api = fake.api()
        assertEquals(8, api.sellerListings().size)
        assertEquals(2, api.sellerQuestions().size)
        api.answerQuestion("q1", "Yes, at 100,000 km.")
        assertEquals("""{"id":"q1","answer":"Yes, at 100,000 km."}""", fake.requests.last().body)
        assertEquals(18000.0, api.sellerReserve(10717))
        assertNull(api.sellerReserve(10718))
        assertTrue(api.setReserve(10717, 15000.0))
        assertEquals("""{"lotId":10717,"reserve":15000.0}""", fake.requests.last().body)
        api.setReserve(10717, null)
        assertEquals("""{"lotId":10717,"reserve":null}""", fake.requests.last().body)
        api.confirmPaid("inv-1")
        assertEquals("""{"action":"confirm_paid","invoiceId":"inv-1"}""", fake.requests.last().body)
        api.reportFailedSale("inv-1", "no_pay", "")
        assertEquals("""{"action":"report","invoiceId":"inv-1","reason":"no_pay","note":""}""", fake.requests.last().body)
        api.endListing(10718, "sold")
        assertEquals("""{"action":"end","lotId":10718,"reason":"sold"}""", fake.requests.last().body)
        assertEquals(10730L, api.relistListing(10722))
        // a tax invoice is the PDF as the API sends it; one that isn't theirs is refused in the API's words
        assertEquals("%PDF-1.4", api.listingFeeInvoice(7).decodeToString())
        assertEquals("We couldn't find that invoice.", failure { api.listingFeeInvoice(8) }.message)
        val refused = failure { api.decide(10720, "accept_offer", "o1") }
        assertEquals("That offer has gone.", refused.message)
        assertEquals("""{"lotId":10720,"action":"accept_offer","offerId":"o1"}""", fake.requests.last().body)
        assertFalse(fake.requests.any { it.path.startsWith("/api/listings") })
        // how long an asking price runs and its free renewal, from the site's settings (the usual where one isn't set)
        val days = api.sellingDays()
        assertEquals(SellingDays(60, 21, 45), days)
        val now = Instant.parse("2026-12-19T03:00:00Z")
        assertTrue(days.renewable("2026-11-10T03:00:00Z", now) && !days.renewable("2026-11-01T03:00:00Z", now) && !days.renewable(null, now))
    }

    @Test fun linksToMyListings() {
        assertEquals(Route.MyListings(), Route.fromLink("/sell/dashboard"))
        assertEquals(Route.MyListings("referred"), Route.fromLink("https://tyrebiter.com.au/sell/dashboard?tab=referred"))
        assertEquals(Route.MyListings(), Route.fromLink("/sell/dashboard?tab="))
        // they live on My Tyrebiter, and come back as themselves when the phone turns
        for (r in listOf(Route.MyListings(), Route.MyListings("sold"), Route.MyListing(10717))) {
            assertEquals(r, Route.from(r.key))
            assertEquals(Tab.Account, r.home)
        }
        assertNull(Route.from("my-listing:0"))
        assertNull(Route.from("my-listing:x"))
    }
}
