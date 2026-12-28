package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Background
import au.com.tyrebiter.app.data.BackgroundLook
import au.com.tyrebiter.app.data.BackgroundWords
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PlanChecks
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.SellerBackground
import au.com.tyrebiter.app.data.SellerBackgroundLine
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.checkAgain
import au.com.tyrebiter.app.data.planViewOf
import java.io.File
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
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
 * Background checks on vehicle listings (migration 157): the lines buyers and sellers read, word for word with the
 * website's (tests/fixtures/words/app.json's "background", "sellerBackground", "recordDay" and "registrationLine"), and the
 * API's answers that carry one. The iPhone app's BackgroundTests read the same.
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
            val now = Words.instant(c["now"].str())!!
            assertEquals("$c", c.getValue("lines").jsonArray.map { SellerBackgroundLine(it.jsonObject["key"].str() ?: "?", it.jsonObject["text"].str() ?: "?") }, w.lines(s))
            assertEquals("$c", (c["act"] as JsonPrimitive).booleanOrNull, BackgroundWords.needsLook(s))
            val again = c.getValue("again").jsonObject
            assertEquals("$c", (again["can"] as JsonPrimitive).booleanOrNull to again["why"].str(), w.canAsk(s, now))
        }
        assertTrue(w.lines(null).isEmpty() && !BackgroundWords.needsLook(null) && !w.canAsk(null, Instant.EPOCH).first)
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
    }

    @Test fun theApisAnswersCarryIt() {
        val listing = TyrebiterApi.parseListing(fixture("lot-background.json"))
        val b = listing.bundle.background!!
        assertTrue(b.state == "done" && !b.isStolen && b.isChecked)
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
        val sale = json.decodeFromString(PurchaseDetail.serializer(), fixture("purchase-background.json"))
        assertTrue(sale.background?.vin?.length == 17 && sale.background?.check?.state == "done")
        assertTrue(json.decodeFromString(AppConfig.serializer(), """{"background":{"on":true,"owing":true}}""").background?.on == true)
        assertFalse(json.decodeFromString(AppConfig.serializer(), """{"background":null}""").background?.on == true)
    }

    private class Net(private val answer: String) : Interceptor {
        val asked = mutableListOf<Pair<String, String>>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            asked += "${r.method} ${r.url.encodedPath}" to Buffer().also { r.body?.writeTo(it) }.readUtf8()
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(200).message("").body(answer.toResponseBody("application/json".toMediaType())).build()
        }
    }

    @Test fun askingForItAgain() = runBlocking {
        val net = Net("""{"state":"done","stolen":false,"owing":null,"checking":true,"again_left":2,"open":true}""")
        val s = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build()).checkAgain(12)!!
        assertTrue(s.side.checking && s.side.againLeft == 2 && s.check.stolen == false)
        assertEquals("POST /api/seller/background" to """{"lotId":12}""", net.asked.last())
        assertNull(TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(Net("null")).build()).checkAgain(12))
    }
}
