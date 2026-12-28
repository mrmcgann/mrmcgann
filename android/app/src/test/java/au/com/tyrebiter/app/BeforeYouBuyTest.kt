package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.BackgroundLook
import au.com.tyrebiter.app.data.BeforeYouBuyWords
import au.com.tyrebiter.app.data.Partner
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.confirmReport
import au.com.tyrebiter.app.data.partners
import au.com.tyrebiter.app.data.report
import au.com.tyrebiter.app.data.reports
import au.com.tyrebiter.app.data.workshops
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Before you buy (migration 160): who can look at a listing and where they work, workshops near a place, and the vehicle
 * history reports a member has bought, word for word with the website's (tests/fixtures/words/app.json's "partnersFor",
 * "bookingPartners", "nearState", "reportGo", "workshopAway" and "workshopsFound"), and the API's answers. The iPhone app's
 * BeforeYouBuyTests read the same.
 */
class BeforeYouBuyTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val w = shared.words.beforeYouBuy
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonElement?.num() = (this as? JsonPrimitive)?.doubleOrNull ?: 0.0

    private class Net(private val answer: String) : Interceptor {
        val asked = mutableListOf<String>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            asked += "${r.method} ${r.url.encodedPath}${r.url.encodedQuery?.let { "?$it" }.orEmpty()} ${Buffer().also { r.body?.writeTo(it) }.readUtf8()}".trim()
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(200).message("").body(answer.toResponseBody("application/json".toMediaType())).build()
        }
    }
    private fun api(net: Net) = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build())

    @Test fun whoCanLookAtIt() {
        val all = list("bookingPartners").map { json.decodeFromJsonElement(Partner.serializer(), it.getValue("p")) }
        for (c in list("partnersFor")) {
            assertEquals("$c", c.getValue("out").jsonArray.map { it.str() }, BeforeYouBuyWords.partners(all, c["kind"].str()!!, c["state"].str(), c["category"].str()).map { it.slug })
        }
        for ((c, p) in list("bookingPartners").zip(all)) {
            assertEquals("$c", c["places"].str(), w.places(p) { shared.words.background.place(it) })
            assertEquals("$c", c["from"].str(), w.from(p))
            assertEquals("$c", c.getValue("facts").jsonArray.map { it.jsonObject["label"].str() to it.jsonObject["value"].str() }, w.facts(p))
        }
        assertTrue(BeforeYouBuyWords.partners(null, "inspection").isEmpty())
        assertEquals("/go/sample-inspector-a?lot=12&src=inspections", BeforeYouBuyWords.link(Partner(slug = "sample-inspector-a"), "inspections", 12))
        assertEquals("/go/sample-mechanics?src=mechanics", BeforeYouBuyWords.link(Partner(slug = "sample-mechanics"), "mechanics"))
    }

    @Test fun workshopsNearAPlace() {
        for (c in list("workshopAway")) assertEquals("$c", c["out"].str(), w.away(c["km"].num()))
        for (c in list("workshopsFound")) assertEquals("$c", c["out"].str(), w.found(c["n"].num().toInt(), c["km"].num().toInt(), c["place"].str()!!))
        for (c in list("nearState")) assertEquals("$c", c["out"].str(), BeforeYouBuyWords.state(c["near"].str()))
        for (c in list("reportGo")) assertEquals("$c", c["out"].str(), w.reportGo(c["price"].num()))
        assertEquals(3, w.steps.size)
        assertTrue(w.steps.all { it.title.isNotEmpty() && it.text.isNotEmpty() } && listOf(w.note, w.mechanicNote).all { it.contains("we may be paid a commission") } && w.waitSeconds == 20)
        // every one of the screens' words is there
        assertTrue(listOf("title", "lede", "ask", "auction", "where", "whereAll", "who", "noneAny", "off", "report", "reportGo", "mechanic").all { w.inspections[it].isNotEmpty() })
        assertTrue(listOf("title", "lede", "online", "onTyrebiter", "unknown", "store", "workshop", "off", "note").all { w.mechanics[it].isNotEmpty() })
        assertTrue(listOf("book", "find", "leaving", "example", "sponsored", "price", "report").all { w.card[it].isNotEmpty() })
        assertTrue(listOf("title", "mine", "mineLede", "empty", "emptyGo", "waiting", "slow", "failed", "pdf", "certificate", "invoice", "listing", "notFound").all { w.reports[it].isNotEmpty() })
    }

    @Test fun theApisAnswers() = runBlocking {
        val shops = Net(fixture("mechanics.json"))
        val found = api(shops).workshops("Toowoomba, QLD 4350", "50")
        assertEquals("GET /api/mechanics?near=Toowoomba%2C+QLD+4350&within=50", shops.asked.last())
        assertEquals(listOf("range-autos", "highfields-mechanical"), found.workshops?.map { it.slug })
        assertTrue(found.within == 50 && found.workshops?.get(1)?.licence == "MVRL 12345")
        assertNull(api(Net("""{"within":null,"workshops":null}""")).workshops("Nowhere").workshops)
        val partners = api(Net(fixture("partners.json"))).partners()
        // (one with nowhere to book is never shown)
        assertEquals(listOf("sample-inspector-a"), BeforeYouBuyWords.partners(partners, "inspection", "TAS", "cars").map { it.slug })
        assertEquals(listOf("sample-inspector-b"), BeforeYouBuyWords.partners(partners, "inspection", "QLD", "trucks").map { it.slug })
        assertEquals(listOf("sample-mechanics"), BeforeYouBuyWords.partners(partners, "mechanic").map { it.slug })
        assertTrue(json.decodeFromString(AppConfig.serializer(), """{"vehicle":{"check":6.6,"report":24.95,"inspections":true,"mechanics":false}}""").vehicle!!.let { it.report == 24.95 && it.inspections && !it.mechanics })
        assertTrue(json.decodeFromString(Profile.serializer(), """{"reports":true}""").reports)
    }

    @Test fun theReportsTheyveBought() = runBlocking {
        val mine = api(Net(fixture("reports.json"))).reports()
        assertEquals(listOf("waiting", "ready", "failed"), mine.map { it.status })
        assertTrue(mine[2].sale.refunded && mine.all { w.reports.map("status")[it.status]?.isNotEmpty() == true })
        val one = api(Net(fixture("report.json"))).report("r1")
        assertTrue(one.status == "ready" && one.certificate && one.foot.isNotEmpty() && one.sale.ref == "VS-00014" && one.lot == 10830L)
        assertEquals(listOf("stolen", "written", "owing", "registered", "km", "listings", "vehicle"), one.sections.map { it.key })
        assertEquals(listOf(BackgroundLook.OK, BackgroundLook.NOTE, BackgroundLook.OK, BackgroundLook.OK, BackgroundLook.OK, BackgroundLook.NONE, BackgroundLook.NONE), one.sections.map { it.mark })
        assertTrue(one.sections.all { it.title.isNotEmpty() && it.says.isNotEmpty() })
        // back from Stripe's page: the payment's recorded, and the report it bought
        val net = Net("""{"ok":true,"paid":true,"report":{"id":"abc","status":"ready"},"sale":{}}""")
        assertEquals("abc", api(net).confirmReport("cs_test_1"))
        assertEquals("""POST /api/services/confirm {"sessionId":"cs_test_1"}""", net.asked.last())
        assertNull(api(Net("""{"ok":true,"paid":true,"background":null}""")).confirmReport("cs_test_2"))
    }

    @Test fun theWebsitesPagesOpenHere() {
        assertEquals(Route.Reports(), Route.fromLink("/account/reports"))
        assertEquals(Route.Reports("cs_test_1"), Route.fromLink("https://tyrebiter.com.au/account/reports?session=cs_test_1"))
        assertEquals(Route.Reports(), Route.fromLink("/account/reports?session=nope"))
        assertEquals(Route.Report("0f1e"), Route.fromLink("/account/reports/0f1e"))
        assertEquals(Route.Inspections(12), Route.fromLink("/inspections?lot=12"))
        assertEquals(Route.Inspections(), Route.fromLink("/inspections"))
        assertEquals(Route.Mechanics("Toowoomba, QLD 4350", "25"), Route.fromLink("/mechanics?near=Toowoomba,%20QLD%204350&within=25"))
        assertEquals(Route.Mechanics(), Route.fromLink("/mechanics"))
        // a history report is bought on the website, so its page is never the app's
        assertNull(Route.fromLink("/history-report?lot=12"))
        for (r in listOf(Route.Reports(), Route.Reports("cs_1"), Route.Report("a"), Route.Inspections(3), Route.Inspections(), Route.Mechanics("4350", "10"), Route.Mechanics())) assertEquals(r, Route.from(r.key))
        assertEquals(Tab.Account, Route.Report("a").home)
        assertEquals(Route.Reports(), Route.Report("a").menu)
        assertTrue(Route.Mechanics().beside && !Route.Inspections().beside)
    }
}
