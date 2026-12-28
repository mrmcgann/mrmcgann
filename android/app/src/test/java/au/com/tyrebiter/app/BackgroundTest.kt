package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Background
import au.com.tyrebiter.app.data.BackgroundLook
import au.com.tyrebiter.app.data.BackgroundWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.OfferSide
import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PlanChecks
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.SellerBackground
import au.com.tyrebiter.app.data.SellerBackgroundLine
import au.com.tyrebiter.app.data.ServiceWays
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.buyCheck
import au.com.tyrebiter.app.data.confirmService
import au.com.tyrebiter.app.data.planViewOf
import au.com.tyrebiter.app.data.serviceWays
import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Background checks on vehicle listings (migrations 157 and 159): the lines buyers and sellers read, word for word with the
 * website's (tests/fixtures/words/app.json's "background", "sellerBackground", "offerCheck", "planCheck", "serviceWays",
 * "recordDay" and "registrationLine"), the API's answers that carry one, and buying another, which is never free. The iPhone
 * app's BackgroundTests read the same.
 */
class BackgroundTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val w = shared.words.background
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonElement?.strings() = this?.jsonArray?.map { it.str() }.orEmpty()

    @Test fun whatBuyersRead() {
        val all = list("background")
        assertTrue(all.size >= 16)
        for (c in all) {
            val b = json.decodeFromJsonElement(Background.serializer(), c.getValue("b"))
            val rows = c.getValue("rows").jsonArray.map { it.jsonObject }
            assertEquals("$c", rows.map { listOf(it["key"].str(), it["label"].str(), it["look"].str(), it["text"].str(), it["help"].str()) }, w.rows(b).map { listOf(it.key, it.label, it.look.name.lowercase(), it.text, it.help) })
            assertEquals("$c", c["why"].str(), w.whyNot(b))
            assertEquals("$c", c["foot"].strings(), w.foot(b))
            assertEquals("$c", c["footSale"].strings(), w.foot(b, sale = true))
            assertEquals("$c", c["brief"].str(), w.briefOf(b))
            assertEquals("$c", c["look"].str(), w.lookOf(b).name.lowercase())
        }
        assertTrue(w.rows(null).isEmpty() && w.whyNot(null) == null && w.foot(null).isEmpty() && w.briefOf(null).isEmpty() && w.lookOf(null) == BackgroundLook.NONE)
        assertTrue(w.covers("cars") && w.covers("trailers") && !w.covers("boats") && !w.covers("car-parts") && !w.covers(null))
        assertTrue(w["ppsrLink"] == "https://www.ppsr.gov.au" && w["title"] == "Background check")
        assertTrue(w.identity("vinHint").isNotEmpty() && w.sale("lead").isNotEmpty() && w.offer("seller").isNotEmpty())
    }

    @Test fun whatItsSellerCanDo() {
        val all = list("sellerBackground")
        assertTrue(all.size >= 18)
        for (c in all) {
            val s = json.decodeFromJsonElement(SellerBackground.serializer(), c.getValue("b"))
            assertEquals("$c", c.getValue("lines").jsonArray.map { SellerBackgroundLine(it.jsonObject["key"].str() ?: "?", it.jsonObject["text"].str() ?: "?") }, w.lines(s))
            assertEquals("$c", (c["act"] as JsonPrimitive).booleanOrNull, BackgroundWords.needsLook(s))
            val check = c.getValue("check").jsonObject
            val another = w.another(s)
            assertEquals("$c", Triple(check["go"].str(), (check["price"] as? JsonPrimitive)?.doubleOrNull, check["why"].str()), Triple(another.go, another.price, another.why))
        }
        assertTrue(w.lines(null).isEmpty() && !BackgroundWords.needsLook(null) && w.another(null).go == null)
    }

    @Test fun whatsSaidBesideAnOffer() {
        val all = list("offerCheck")
        assertTrue(all.size >= 60)
        for (c in all) {
            val b = json.decodeFromJsonElement(Background.serializer(), c.getValue("b"))
            assertEquals("$c", c["out"].str(), w.offerLine(b, OfferSide.entries.first { it.key == c["who"].str() }))
        }
        assertNull(w.offerLine(null, OfferSide.Buyer))
    }

    @Test fun whatAListingsPriceDoesAboutIt() {
        val all = list("planCheck")
        assertTrue(all.size >= 7)
        for (c in all) {
            val p = c["p"]?.takeIf { it !is JsonNull }?.let { json.decodeFromJsonElement(PlanChecks.serializer(), it) }
            assertEquals("$c", c["out"].str(), w.planLine(p, (c["price"] as? JsonPrimitive)?.doubleOrNull))
        }
    }

    @Test fun whatCanPayForAnother() {
        val all = list("serviceWays")
        assertTrue(all.size >= 60)
        fun way(k: String?) = when (k) { "account" -> PlanPay.Account; "balance" -> PlanPay.Balance; "card" -> PlanPay.NewCard; else -> null }
        for (c in all) {
            val ways = json.decodeFromJsonElement(ServiceWays.serializer(), c.getValue("w"))
            val due = (c.getValue("due") as JsonPrimitive).doubleOrNull!!
            val chosen = ways.way(due, way(c["picked"].str()))
            assertEquals("$c", way(c["way"].str()), chosen)
            for ((k, can) in c.getValue("can").jsonObject) assertEquals("$c $k", (can as JsonPrimitive).booleanOrNull, ways.can(due, way(k)!!))
            assertEquals("$c", c["go"].str(), shared.words.services.go(due, chosen))
        }
        // the card used last, unless it's run out; every way there is, cards only while they can be taken here
        val cards = json.decodeFromString(ServiceWays.serializer(), """{"balance":1,"ready":true,"cards":[{"id":5,"name":"Visa ending in 1111","exp_month":1,"exp_year":2026,"state":"expired"},{"id":6,"name":"Visa ending in 4242","exp_month":1,"exp_year":2030,"state":"ok"}]}""")
        assertEquals(PlanPay.Saved(6), cards.way(6.6, null))
        assertEquals(listOf(PlanPay.Balance, PlanPay.Saved(6), PlanPay.NewCard), cards.all(byCard = true))
        assertEquals(listOf<PlanPay>(PlanPay.Balance), cards.all(byCard = false))
    }

    @Test fun theDaysAndItsRegistration() {
        for (c in list("recordDay")) assertEquals("$c", c["out"].str(), BackgroundWords.day(c["when"].str()))
        for (c in list("registrationLine")) assertEquals("$c", c["out"].str(), BackgroundWords.registrationLine(c["registration"].str(), c["rego_state"].str(), c["rego_expiry"].str()))
    }

    @Test fun thePlanPickersPackagesAndExtras() {
        val sell = shared.words.sell
        val basic = sell.packages.first { it.key == "basic" }
        val premium = sell.packages.first { it.key == "premium" }
        val on = PlanChecks(owing = true)
        val off = PlanChecks(owing = false)
        // nothing said on anything but a vehicle, or while they're off
        assertEquals(basic.does, sell.does(basic, null))
        assertEquals(listOf("subtitle", "highlight", "feature"), sell.offered(null).map { it.key })
        assertEquals(basic.check, sell.does(basic, on).last())
        assertEquals(premium.check, sell.does(premium, on).last())
        assertNotEquals(basic.check, premium.check)
        assertEquals(listOf("subtitle", "highlight", "feature", "owing"), sell.offered(on).map { it.key })
        // money owing can't be read: every package's is the same, and it isn't offered
        assertEquals(basic.check, sell.does(premium, off).last())
        assertEquals(3, sell.offered(off).size)
        assertEquals(true, planViewOf(json.decodeFromString(PlanAnswer.serializer(), """{"lotId":7,"background":{"owing":true}}""")).checks?.owing)
        assertNull(planViewOf(json.decodeFromString(PlanAnswer.serializer(), """{"lotId":7,"background":null}""")).checks)
        val plan = planViewOf(json.decodeFromString(PlanAnswer.serializer(), fixture("plan-background.json")))
        assertTrue(plan.checks?.owing == true && (plan.extraPrices["owing"] ?: 0.0) > 0)
        // listed already, so there's nothing to say about its price
        assertTrue(plan.checks?.price == 6.6 && plan.checks?.pays == null && w.planLine(plan.checks) == null)
    }

    @Test fun theApisAnswersCarryIt() {
        val listing = TyrebiterApi.parseListing(fixture("lot-background.json"))
        val b = listing.bundle.background!!
        assertTrue(b.state == "done" && !b.isStolen && b.recheck)
        assertTrue(listing.bundle.report?.price == 24.95 && listing.bundle.inspect)
        assertEquals(listOf("stolen", "written", "registered", "owing"), w.rows(b).map { it.key })
        assertTrue(!listing.facts.regoPlate.isNullOrEmpty() && listing.facts.regoState == "QLD")
        assertTrue(TyrebiterApi.parseListing(fixture("lot-stolen.json")).bundle.background!!.isStolen)
        // a part has none, and an answer from before them reads as before
        assertNull(TyrebiterApi.parseListing(fixture("lot-buynow.json")).bundle.background)
        val mine = json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), json.parseToJsonElement(fixture("seller-background.json")).jsonObject.getValue("listings"))
        assertEquals(listOf("done", "done", "done", "unmatched", "none", "done"), mine.map { it.background?.check?.state })
        assertEquals("a 2009 Holden Commodore", mine[3].background?.side?.found)
        assertEquals(listOf("Sample Finance Pty Ltd"), mine[0].background?.side?.holders)
        assertEquals(listOf(false, true, false, false, false, false), mine.map { it.background?.canAddOwing })
        // another check can be bought for each, but the one with nothing to look up
        assertEquals(listOf(6.6, 6.6, 6.6, 6.6, null, 6.6), mine.map { w.another(it.background).price })
        val sale = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-background.json"))
        assertTrue(sale.background?.vin?.length == 17 && sale.background?.check?.state == "done")
        assertTrue(json.decodeFromString(AppConfig.serializer(), """{"background":{"on":true,"owing":true}}""").background?.on == true)
        assertFalse(json.decodeFromString(AppConfig.serializer(), """{"background":null}""").background?.on == true)
    }

    private class Net(private val answer: String, private val status: Int = 200) : Interceptor {
        val asked = mutableListOf<Pair<String, String>>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            asked += "${r.method} ${r.url.encodedPath}" to Buffer().also { r.body?.writeTo(it) }.readUtf8()
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(status).message("").body(answer.toResponseBody("application/json".toMediaType())).build()
        }
    }

    private fun api(net: Net) = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build())

    @Test fun buyingAnother() = runBlocking {
        val net = Net(fixture("service-check.json"))
        val bought = api(net).buyCheck(10834, PlanPay.Balance)
        assertTrue(bought.ok && bought.background?.side?.checking == true && bought.sale?.ref == "VS-00012")
        assertEquals(6.6, bought.sale?.amount ?: 0.0, 0.0)
        // while it's on its way there's nothing to buy, and what's said is that it's being checked
        assertTrue(w.another(bought.background).go == null && w.whyNot(bought.background?.check) == w["waiting"])
        assertEquals("POST /api/services" to """{"kind":"check","lotId":10834,"method":"balance"}""", net.asked.last())
        // each way to pay as the API reads it: a new card in Stripe's sheet, a saved one, a business's account
        val sheet = Net("""{"clientSecret":"pi_1_secret","intentId":"pi_1"}""")
        assertTrue(api(sheet).buyCheck(12, PlanPay.NewCard).let { !it.ok && it.clientSecret == "pi_1_secret" && it.intentId == "pi_1" })
        assertEquals("""{"kind":"check","lotId":12,"method":"card","app":true}""", sheet.asked.last().second)
        api(sheet).buyCheck(12, PlanPay.Saved(6))
        assertEquals("""{"kind":"check","lotId":12,"method":"card","card":6,"app":true}""", sheet.asked.last().second)
        api(sheet).buyCheck(12, PlanPay.Account)
        assertEquals("""{"kind":"check","lotId":12,"method":"account"}""", sheet.asked.last().second)
        api(net).confirmService("pi_1")
        assertEquals("POST /api/services/confirm" to """{"intentId":"pi_1"}""", net.asked.last())
        assertEquals(80.0, api(Net("""{"account":null,"autopay":null,"balance":80,"cards":[],"ready":true}""")).serviceWays().balance, 0.0)
        // a second payment for one that's paid for goes straight back, and says so for good
        val back = runCatching { api(Net("""{"error":"It had been paid for already, so we've given that payment straight back.","code":"given_back"}""", 409)).confirmService("pi_2") }.exceptionOrNull()
        assertEquals("given_back", (back as ApiFailure).code)
    }
}
