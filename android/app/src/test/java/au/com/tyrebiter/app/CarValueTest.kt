package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.CarValue
import au.com.tyrebiter.app.data.ListingStart
import au.com.tyrebiter.app.data.PlateValue
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.ValueAsk
import au.com.tyrebiter.app.data.ValueView
import au.com.tyrebiter.app.data.ValueWords
import au.com.tyrebiter.app.data.carValue
import au.com.tyrebiter.app.data.valuePlate
import au.com.tyrebiter.app.ui.Route
import java.io.File
import java.net.URLEncoder
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Value my car (migration 161): what's asked for, what an answer says and where the middle price sits, and starting a listing
 * with it, word for word with the website's (tests/fixtures/words/app.json's "valueAsk", "valueMakes", "valueModels",
 * "valueView", "plateView", "valueMark", "plateTopUp" and "valueStart"), and the API's answers. The iPhone app's CarValueTests
 * read the same.
 */
class CarValueTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val w = shared.words.value
    private val search = shared.words.search
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonObject.address() = entries.filter { !it.value.str().isNullOrEmpty() }.joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v.str(), "UTF-8")}" }
    private fun link(path: String) = Route.fromLink("https://tyrebiter.com.au$path")

    private class Net(private val answer: String, private val status: Int = 200) : Interceptor {
        val asked = mutableListOf<String>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            asked += "${r.method} ${r.url.encodedPath}${r.url.encodedQuery?.let { "?$it" }.orEmpty()} ${Buffer().also { r.body?.writeTo(it) }.readUtf8()}".trim()
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(status).message("").body(answer.toResponseBody("application/json".toMediaType())).build()
        }
    }
    private fun api(net: Net) = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build())

    private fun ask(o: JsonObject) = ValueAsk(
        o["cat"].str()!!, o["make"].str()!!, o["model"].str()!!, o["year"].str()!!, o["km"].str()!!, o.getValue("buying").jsonPrimitive.booleanOrNull == true,
    )

    @Test fun whatsAskedFor() {
        assertTrue(list("valueAsk").size >= 10)
        for (c in list("valueAsk")) {
            val asked = ValueAsk.from(c.getValue("q").jsonObject.address(), w, search, 2026)
            assertEquals("$c", ask(c.getValue("ask").jsonObject), asked)
            assertEquals("$c", c.getValue("params").jsonObject.address(), asked.query)
            assertEquals("$c", c.getValue("start").jsonObject.address(), asked.start.query)
            assertEquals("$c", c["what"].str(), asked.what)
            assertEquals("$c", asked, ValueAsk.from(asked.query, w, search, 2026))
        }
        // nothing asked for, or nothing we know: a car, with nothing chosen
        for (q in listOf(null, "", "&&", "make", "make=Toyata&model=HiLux", "cat=car-parts&year=1802&km=lots")) {
            val a = ValueAsk.from(q, w, search, 2026)
            assertEquals("cars", a.cat); assertFalse(a.ready); assertEquals("", a.make + a.model + a.year + a.km)
        }
    }

    @Test fun makesModelsAndYears() {
        for (c in list("valueMakes")) assertEquals("$c", c.getValue("out").jsonArray.map { it.str() }, ValueWords.makes(c["cat"].str()!!, search))
        for (c in list("valueModels")) assertEquals("$c", c.getValue("out").jsonArray.map { it.str() }, ValueWords.models(c["make"].str()!!, c["cat"].str()!!, search))
        assertEquals("2027", ValueWords.years(2026).first()); assertEquals("1960", ValueWords.years(2026).last())
        assertEquals("84000", ValueWords.km("84,000 km")); assertEquals("0", ValueWords.km("000")); assertEquals("", ValueWords.km("1234567"))
        assertEquals("What's your car worth?", w.kind("cars").title)
        assertEquals(w.kinds.first(), w.kind("car-parts"))
        assertTrue(w.kinds.all { it.title.endsWith(w.page["worth"]) })
        assertTrue(listOf("byDetails", "byPlate", "lede", "plate", "state", "go", "loading", "logIn", "topUpGo", "isnt").none { w.plate[it].isEmpty() })
    }

    private fun same(c: JsonObject, want: JsonObject, got: ValueView) {
        assertEquals("$c", want.getValue("lines").jsonArray.map { it.str() }, got.lines)
        val p = want["prices"] as? JsonObject
        assertEquals("$c", p?.let { listOf(it["low"].str(), it["mid"].str(), it["high"].str()) }, got.prices?.let { listOf(it.low, it.mid, it.high) })
        want["what"].str()?.let { assertEquals("$c", it, got.what) }
    }

    @Test fun whatItSays() {
        assertTrue(list("valueView").size >= 20)
        for (c in list("valueView")) {
            same(c, c.getValue("view").jsonObject, w.view(json.decodeFromJsonElement(CarValue.serializer(), c.getValue("v")), ask(c.getValue("ask").jsonObject), c.getValue("now").jsonPrimitive.intOrNull!!))
        }
        for (c in list("plateView")) same(c, c.getValue("view").jsonObject, w.view(json.decodeFromJsonElement(PlateValue.serializer(), c.getValue("v"))))
        for (c in list("valueMark")) {
            fun n(k: String) = c.getValue(k).jsonPrimitive.doubleOrNull!!
            assertEquals("$c", n("out").toInt(), ValueWords.mark(n("low"), n("mid"), n("high")))
        }
        for (c in list("plateTopUp")) assertEquals("$c", c["out"].str(), w.topUp(c.getValue("min").jsonPrimitive.doubleOrNull!!))
    }

    @Test fun startingAListingWithIt() {
        for (c in list("valueStart")) {
            val got = ListingStart.from(c.getValue("q").jsonObject.address())
            val want = c["form"] as? JsonObject
            assertEquals("$c", want?.let { f -> listOf("title", "make", "model", "variant", "year", "odometer").map { f[it].str() } }, got?.let { listOf(it.title, it.make, it.model, it.variant, it.year, it.odometer) })
        }
        // from the page to the first step and back again
        val asked = ValueAsk(make = "Toyota", model = "HiLux", year = "2018", km = "84000")
        assertEquals(asked.start.title, ListingStart.from(asked.start.query)?.title)
        assertEquals("84000", ListingStart.from(asked.start.query)?.odometer)
    }

    @Test fun theApisAnswers() = runBlocking {
        val net = Net(fixture("car-value.json"))
        val asked = ValueAsk(make = "Toyota", model = "HiLux", year = "2018", km = "84000")
        val v = api(net).carValue(asked)
        assertEquals(listOf("GET /api/value?cat=cars&make=Toyota&model=HiLux&year=2018&km=84000"), net.asked)
        val view = w.view(v, asked, 2026)
        assertEquals("2018 Toyota HiLux, 84,000 km", view.what)
        assertEquals(ValueView.Prices("$39,000", "$41,000", "$43,000", 50), view.prices)
        assertEquals(4, view.lines.size)
        // ones like it, in the app's own search
        for (s in listOf(v.search, v.closed)) assertTrue("$s", link(s!!) is Route.Results)

        val plates = Net(fixture("plate-value.json"))
        val p = api(plates).valuePlate("482 KQT", "QLD", "84,000")
        assertEquals(listOf("""POST /api/value/plate {"plate":"482 KQT","state":"QLD","km":"84000"}"""), plates.asked)
        assertEquals("2018 Toyota HiLux SR5", w.view(p).what)
        assertEquals("2018 Toyota HiLux SR5", p.start.title)
        assertEquals("/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2016&ymax=2020", p.search(false))
        assertEquals("/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2016&ymax=2020&view=closed", p.search(true))
        assertNull(PlateValue(make = "Foton", model = "Tunland", year = 2020).search(false))

        // off: the page says so
        try { api(Net("""{"error":"Value my car isn't on just now."}""", 404)).carValue(asked); fail() } catch (e: ApiFailure) { assertEquals(404, e.status) }
    }

    @Test fun itsPlaceInTheApp() {
        assertEquals(Route.Value(), link("/value-my-car"))
        assertEquals(Route.Value("make=Toyota&model=HiLux&year=2018"), link("/value-my-car?make=Toyota&model=HiLux&year=2018"))
        for (r in listOf(Route.Value(), Route.Value("make=Alfa+Romeo&model=C%3A3"))) assertEquals(r, Route.from(r.key))
        // a listing started from it keeps what it starts with, through the phone turning too
        val start = ValueAsk(make = "Toyota", model = "HiLux", year = "2018", km = "84000").start.query
        val r = link("/sell/new?$start") as Route.ListItem
        assertNull(r.id); assertEquals(start, r.start); assertEquals(r, Route.from(r.key))
        assertEquals("", (link("/sell/new") as Route.ListItem).start)
        assertEquals(12L, (link("/sell/new?id=12&title=Mine") as Route.ListItem).id)
        assertEquals("", (link("/sell/new?id=12&title=Mine") as Route.ListItem).start)
        // whether it's offered in the menus, and whether a number plate can be typed
        val on = json.decodeFromString(AppConfig.serializer(), """{"value":{"on":true,"shown":true,"plates":false}}""").value
        assertEquals(true, on?.shown); assertEquals(false, on?.plates)
        assertNull(json.decodeFromString(AppConfig.serializer(), "{}").value)
    }
}
