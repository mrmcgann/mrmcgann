package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.CourierBooking
import au.com.tyrebiter.app.data.CourierEstimate
import au.com.tyrebiter.app.data.CourierForm
import au.com.tyrebiter.app.data.CourierOption
import au.com.tyrebiter.app.data.CourierOrder
import au.com.tyrebiter.app.data.CourierParty
import au.com.tyrebiter.app.data.CourierPrices
import au.com.tyrebiter.app.data.CourierWords
import au.com.tyrebiter.app.data.Couriers
import au.com.tyrebiter.app.data.EstimateOption
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.MineLines
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.Parcel
import au.com.tyrebiter.app.data.ParcelDraft
import au.com.tyrebiter.app.data.PlanPay
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.ServiceBought
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.TemplateDraft
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.askAboutCourier
import au.com.tyrebiter.app.data.buyCourier
import au.com.tyrebiter.app.data.cancelCourier
import au.com.tyrebiter.app.data.confirmCourier
import au.com.tyrebiter.app.data.courierEstimate
import au.com.tyrebiter.app.data.courierForm
import au.com.tyrebiter.app.data.courierLabel
import au.com.tyrebiter.app.data.courierPrices
import au.com.tyrebiter.app.data.couriers
import au.com.tyrebiter.app.data.saveListing
import au.com.tyrebiter.app.data.saveTemplate
import au.com.tyrebiter.app.data.withEstimate
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import java.io.File
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Shipping estimates and Book a courier (migration 162): the parcel, an estimate put on a listing or a template, what's wrong
 * with a booking, and what each side's told about one, word for word with the website's (tests/fixtures/words/app.json's
 * "parcelFrom", "withEstimate" and "courier…" cases), and the API's answers. The iPhone app's CourierTests read the same.
 */
class CourierTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val w = shared.words.courier
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun <T> saved(of: DeserializationStrategy<T>, name: String): T = json.decodeFromString(of, fixture(name))
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonElement?.num() = (this as? JsonPrimitive)?.doubleOrNull ?: 0.0
    private fun JsonElement?.yes() = (this as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonElement?.obj() = this as? JsonObject
    private fun draft(j: JsonElement?): ParcelDraft {
        val o = j!!.jsonObject
        return ParcelDraft(o["kind"].str()!!, o["length"].str()!!, o["width"].str()!!, o["height"].str()!!, o["weight"].str()!!, o["count"].str()!!)
    }

    @Test fun aParcel() {
        val parcels = list("parcelFrom")
        assertTrue(parcels.size >= 15)
        for (c in parcels) {
            val d = draft(c["draft"])
            assertEquals("$c", c["parcel"], d.typed.json)
            assertEquals("$c", c["problem"].str(), w.problem(d.typed))
            assertEquals("$c", c["started"].yes(), d.started)
            if (c["problem"].str() != null) continue
            val p = json.decodeFromJsonElement(Parcel.serializer(), c.getValue("parcel"))
            assertEquals("$c", c["line"].str(), CourierWords.line(p))
            assertEquals("$c", draft(c["back"]), ParcelDraft.of(p))
        }
        assertEquals(ParcelDraft(), ParcelDraft.of(null))
        assertTrue(!ParcelDraft().started && CourierWords.line(null) == "")
        assertTrue(w.limits.bag.side == 45.0 && w.limits.box.kg == 25.0 && w.limits.count == 10 && w.never.size >= 5)
        assertEquals(listOf("missed", "late", "damaged", "price", "other"), w.help.map { it.key })
    }

    @Test fun anEstimate() {
        val e = saved(CourierEstimate.serializer(), "courier-estimate.json")
        assertEquals("From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 7.5 kg.", w.asked(e))
        assertEquals(8, e.states.size)
        assertEquals(listOf("region", "city", "wide"), e.choices.map { it.key })
        val nsw = e.states.first { it.state == "NSW" }
        val act = e.states.first { it.state == "ACT" }
        assertEquals(listOf("New South Wales", "Northern Territory", "ACT"), listOf("NSW", "NT", "ACT").map(w::state))
        assertTrue(w.cell(nsw, false).let { it.startsWith("$") && it.endsWith(" (Sydney)") } && w.cell(nsw, true).endsWith(" (Dubbo)"))
        assertTrue(w.cell(act, false).endsWith(" (Canberra)") && w.cell(act, true) == "")
        assertEquals("No courier goes", w.cell(CourierEstimate.State("WA"), true))
        // put on a listing in place of the last one's, after the seller's own
        fun rows(j: JsonElement?) = j!!.jsonArray.map { it.jsonObject }.map { ShipRow(it["label"].str().orEmpty(), it["cost"].obj()?.toString() ?: ShipLines.costText(it["cost"].num()), it["to"].str()) }
        for (c in list("withEstimate")) {
            val add = json.decodeFromJsonElement(ListSerializer(EstimateOption.serializer()), c.getValue("add"))
            assertEquals("$c", rows(c["out"]), ListingForm().withShipping(rows(c["own"])).withEstimate(add, 10).shipping)
        }
        // and on a template, with how long each takes
        val t = TemplateDraft().mode("costs").rows(listOf(ShipRow("Brisbane metro", "8", "QLD"), ShipRow("Courier to Queensland", "15", "QLD"))).time(0, "1-2").time(1, "2-5")
            .withEstimate(e.choices[2].options, 10)
        assertEquals(listOf("Brisbane metro", "Courier Australia-wide"), t.form.shipping.map { it.label })
        assertEquals(listOf("QLD", "AU"), t.form.shipping.map { it.to })
        assertEquals(listOf("1-2", e.choices[2].options[0].time), t.times)
        assertTrue(t.times[1].isNotEmpty() && t.asKept.shipping.size == 2)
    }

    private fun party(j: JsonElement?): CourierParty? = j.obj()?.let { json.decodeFromJsonElement(CourierParty.serializer(), it) }

    @Test fun whatsWrongBeforeItsPaidFor() {
        val orders = list("courierProblem")
        assertTrue(orders.size >= 15)
        for (c in orders) {
            val b = c.getValue("booking").jsonObject
            val order = CourierOrder(option = b["option"].str(), day = b["day"].str(), from = party(b["from"]), to = party(b["to"]), contents = b["contents"].str().orEmpty(), note = b["note"].str().orEmpty(), agree = b["agree"].yes())
            assertEquals("$c", c["out"].str(), w.problem(order))
        }
        for (c in list("courierPickup")) assertEquals("$c", c["out"].str(), CourierWords.pickup(c["day"].str(), c["from"].str(), c["to"].str()))
        for (c in list("courierReady")) assertEquals("$c", c["out"].str() to c["agree"].str(), w.dayLine(c["role"].str().orEmpty(), c["when"].str()) to w.agreeLine(c["role"].str().orEmpty()))
        for (c in list("courierUnder")) assertEquals("$c", c["out"].str(), w.under(c["role"].str().orEmpty(), json.decodeFromJsonElement(CourierOption.serializer(), c.getValue("option"))))
        for (c in list("courierOver")) assertEquals("$c", c["out"].str(), w.over(c["price"].num(), c["paid"].str()?.toDouble()))
    }

    @Test fun whatEachSidesTold() {
        fun booking(c: JsonObject) = json.decodeFromJsonElement(CourierBooking.serializer(), c.getValue("booking"))
        for (c in list("courierTodo")) assertEquals("$c", c.getValue("out").jsonArray.map { it.str() }, w.todo(booking(c)))
        for (c in list("courierSaleLine")) assertEquals("$c", c["out"].str(), w.saleLine(booking(c), c["seller"].yes()))
        for (c in list("courierFacts")) assertEquals("$c", c.getValue("out").jsonArray.map { it.jsonArray[0].str() to it.jsonArray[1].str() }, w.facts(booking(c)))
        for (c in list("courierAsked")) assertEquals("$c", c["asked"].str() to c["answer"].str(), w.asked(c["what"].str().orEmpty()) to w.answer(c["what"].str().orEmpty()))
        // every one of the screens' words is there
        assertEquals(emptyList<String>(), listOf(
            "title", "menu", "lede", "book", "other", "none", "confirming", "tracking", "noTracking", "copy", "copied", "todo", "label", "labelWait", "labelNone", "invoice", "sale", "events", "cancel", "cancelAsk", "cancelYes",
            "cancelling", "keep", "help", "helpLead", "helpNote", "helpGo", "helpBusy", "helpClose", "notFound", "failed",
        ).filter { w.page[it].isEmpty() })
        assertEquals(emptyList<String>(), listOf(
            "title", "seller", "buyer", "other", "from", "to", "name", "company", "line1", "line2", "suburb", "state", "postcode", "phone", "phoneHint", "business", "theirs", "sellers", "contents", "contentsHint", "see", "seeing",
            "prices", "paid", "paidFree", "print", "noPrint", "day", "dayWhen", "dayHint", "dayBuyer", "agreeBuyer", "note", "noteHint", "never", "neverFoot", "agree", "terms", "cover", "pay", "unpaid", "sent", "booked", "open", "sendCost", "sentCost",
            "authenticate", "topUp", "changed", "off",
        ).filter { w.form[it].isEmpty() })
        assertEquals(emptyList<String>(), listOf("title", "lead", "open", "place", "noPlace", "go", "again", "busy", "use", "useOne", "used", "usedTemplate", "foot").filter { w.estimate[it].isEmpty() })
        assertEquals(emptyList<String>(), listOf("book", "lead", "again", "see", "label", "cost", "buyer", "track").filter { w.sale[it].isEmpty() })
        assertEquals(3, w.estimate.list("columns").size)
    }

    @Test fun theApisAnswers() {
        val form = saved(CourierForm.serializer(), "courier-form.json")
        assertTrue(form.on && form.role == "seller" && form.title == "Brembo brake calipers, front pair" && form.paid == 14.0 && form.why == null && form.authenticated)
        assertEquals("Eagle Farm QLD 4009" to "7 Example Street", form.from?.place to form.to?.line1)
        assertEquals(Parcel("box", 40.0, 30.0, 20.0, 7.5), form.parcel)
        val prices = saved(CourierPrices.serializer(), "courier-prices.json")
        assertEquals(listOf("Sample Road, Road", "Sample Express, Overnight"), prices.options.map { it.name })
        val (road, express) = prices.options
        assertTrue(road.eta == "1–2 business days" && road.pickup.size == 5 && road.pickup[0].label.startsWith("Wednesday 30") && road.between == "between 9am and 5pm" && prices.quote.isNotEmpty())
        assertEquals(w.form["signed"], express.door)
        val bought = saved(ServiceBought.serializer(), "courier-booked.json")
        assertTrue(bought.paid && bought.sale?.kind == "courier" && bought.courier?.status == "booked")
        val one = saved(CourierBooking.serializer(), "courier.json")
        assertTrue(one.mine && one.label && one.canCancel && one.canAsk && one.carrying && !one.missed && one.lookAgain == null && one.invoice != null)
        assertEquals(listOf("SR00004AU", "Sample Road, Road", "12.74", "10987"), listOf(one.number, one.name, "${one.price}", "${one.lot}"))
        assertEquals(3, w.todo(one).size)
        assertEquals("Pick-up" to "Wednesday 30 December, between 9am and 5pm", w.facts(one).first())
        val way = saved(CourierBooking.serializer(), "courier-way.json")
        assertTrue(way.title == "On its way" && way.tone == "good" && w.todo(way).isEmpty() && !way.label)
        assertEquals(listOf("On its way", "Picked up from the sender"), way.events.map { it.what })
        val noon = Instant.parse("2026-12-28T12:00:00Z")
        assertEquals(listOf("8:00 pm", "3:00 am"), way.events.map { it.time(ZoneId.of("UTC"), noon) })
        val all = saved(Couriers.serializer(), "couriers.json")
        assertTrue(all.on && all.couriers[1].sale?.refunded == true)
        assertEquals(listOf("booked", "cancelled", "collected", "delivered"), all.couriers.map { it.status })
        // on a sale, for its seller and its buyer
        val listings = json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), json.parseToJsonElement(fixture("seller-couriers.json")).jsonObject.getValue("listings"))
        val sales = listings.first().sales.mapNotNull { it.sale }
        assertEquals(listOf("book", null, "price", null, null), sales.map { it.courierCan })
        assertEquals(setOf("seller", "buyer"), sales.mapNotNull { it.courier?.role }.toSet())
        val toSend = MineLines.toSendList(listings)
        assertEquals(2, toSend.size)
        assertTrue(toSend.filter { it.courier != null }.all { it.state == "due" && it.courier!!.startsWith("Sample Road picks it up on ") })
        val coming = sales.first { it.courier?.role == "buyer" }.courier!!
        assertTrue(coming.label && coming.price == null && w.saleLine(coming, true).startsWith("Your buyer has sent a courier. Have it packed and out on Wednesday 30 December"))
        val got = saved(PurchaseDetail.serializer(), "purchase-courier.json").contacts!!
        val send = saved(PurchaseDetail.serializer(), "purchase-send.json").contacts!!
        assertTrue(got.courier?.title == "On its way" && got.courier.price == null && got.courierCan == null)
        assertTrue(send.courier == null && send.courierCan == "book" && send.delivery?.kind == "pickup")
        assertTrue(json.decodeFromString(AppConfig.serializer(), """{"couriers":true}""").couriers && !json.decodeFromString(AppConfig.serializer(), "{}").couriers)
        assertTrue(json.decodeFromString(Profile.serializer(), """{"couriers":true}""").couriers)
    }

    private class Net(private val answer: (String) -> Pair<Int, String>) : Interceptor {
        val asked = mutableListOf<String>()
        val bodies = mutableListOf<JsonObject>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            val path = r.url.encodedPath + r.url.encodedQuery?.let { "?$it" }.orEmpty()
            asked += "${r.method} $path"
            val body = Buffer().also { r.body?.writeTo(it) }.readUtf8()
            if (body.isNotEmpty()) bodies += TyrebiterApi.json.parseToJsonElement(body).jsonObject
            val (code, text) = answer(r.url.encodedPath)
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(code).message("").body(text.toResponseBody("application/json".toMediaType())).build()
        }
    }
    private fun parse(text: String) = json.parseToJsonElement(text)

    @Test fun theCalls() = runBlocking {
        val net = Net { path ->
            when (path) {
                "/api/services", "/api/services/confirm" -> 200 to fixture("courier-booked.json")
                "/api/couriers/estimate" -> 200 to fixture("courier-estimate.json")
                "/api/couriers/prices" -> 200 to fixture("courier-prices.json")
                "/api/couriers" -> 200 to fixture("couriers.json")
                "/api/couriers/form" -> 200 to fixture("courier-form.json")
                "/api/couriers/4/label" -> 409 to """{"error":"The label's on its way. Try again in a minute."}"""
                "/api/listings" -> 200 to """{"ok":true,"id":7}"""
                "/api/seller/shipping-templates" -> 200 to """{"templates":[]}"""
                else -> 200 to fixture("courier.json")
            }
        }
        val api = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build())
        val home = CourierParty(name = "Sally Seller", line1 = "12 Sample Street", suburb = "Eagle Farm", state = "QLD", postcode = "4009", phone = "0491 570 156")
        val box = ParcelDraft("box", "40", "30", "20", "7.5", "1").typed
        api.courierEstimate(home, box)
        assertEquals(parse("""{"from":{"suburb":"Eagle Farm","state":"QLD","postcode":"4009","business":false},"parcel":{"kind":"box","length":40,"width":30,"height":20,"weight":7.5,"count":1}}"""), net.bodies.last())
        api.courierForm("00000000-0000-4000-8000-000000001620")
        assertEquals("GET /api/couriers/form?invoice=00000000-0000-4000-8000-000000001620", net.asked.last())
        api.courierForm()
        assertEquals("GET /api/couriers/form", net.asked.last())
        api.courierPrices("s1", home, CourierParty(suburb = "Geelong", state = "VIC", postcode = "3220", business = true), box)
        assertEquals("s1", net.bodies.last()["invoice"].str())
        assertEquals(parse("""{"suburb":"Geelong","state":"VIC","postcode":"3220","business":true}"""), net.bodies.last()["to"])
        api.courierPrices(null, home, home, box)
        assertNull(net.bodies.last()["invoice"])
        val there = CourierParty(name = "Bo", company = "Bo's Garage", line1 = "1 High St", line2 = "Unit 2", phone = "0491570157")
        val order = CourierOrder("q", "swift", "2027-01-05", home, there, "Brake calipers", "By the door", agree = true)
        assertEquals(4L, api.buyCourier(order, PlanPay.Saved(9)).courier?.id)
        val sent = net.bodies.last()
        assertEquals(listOf("courier", "card", "9", "true"), listOf("kind", "method", "card", "app").map { sent[it].str() })
        val booking = sent.getValue("booking").jsonObject
        assertEquals(listOf("q", "swift", "2027-01-05", "Brake calipers", "By the door", "true"), listOf("quote", "option", "day", "contents", "note", "agree").map { booking[it].str() })
        assertEquals(parse("""{"name":"Sally Seller","company":null,"line1":"12 Sample Street","line2":null,"phone":"0491 570 156"}"""), booking["from"])
        assertEquals(parse("""{"name":"Bo","company":"Bo's Garage","line1":"1 High St","line2":"Unit 2","phone":"0491570157"}"""), booking["to"])
        assertEquals(4, api.couriers().couriers.size)
        assertEquals(4L, api.confirmCourier("cs_test_1")?.id)
        assertEquals(parse("""{"sessionId":"cs_test_1"}"""), net.bodies.last())
        api.cancelCourier(4)
        assertEquals("POST /api/couriers/4", net.asked.last())
        assertEquals(parse("""{"op":"cancel"}"""), net.bodies.last())
        api.askAboutCourier(4, "missed", "All day")
        assertEquals(parse("""{"op":"help","reason":"missed","note":"All day"}"""), net.bodies.last())
        try {
            api.courierLabel(4)
            fail("a label on its way was opened")
        } catch (x: ApiFailure) {
            assertTrue(x.status == 409 && x.message == "The label's on its way. Try again in a minute.")
        }
        // what it's sent in is kept with a listing and a template, and left alone unless it's given
        api.saveListing(7, "delivery", ListingForm(), parcel = box.json)
        assertEquals(box.json, net.bodies.last()["parcel"])
        api.saveListing(7, "delivery", ListingForm(), parcel = JsonNull)
        assertEquals(JsonNull, net.bodies.last()["parcel"])
        api.saveListing(7, "delivery", ListingForm())
        assertTrue("parcel" !in net.bodies.last())
        api.saveTemplate(TemplateDraft(), parcel = box.json)
        assertEquals(box.json, net.bodies.last().getValue("template").jsonObject["parcel"])
        api.saveTemplate(TemplateDraft())
        assertTrue("parcel" !in net.bodies.last().getValue("template").jsonObject)
    }

    @Test fun itsLinks() {
        assertEquals(Route.Couriers(), Route.fromLink("/account/couriers"))
        assertEquals(Route.Couriers("cs_test_a1B2"), Route.fromLink("/account/couriers?service=41&session=cs_test_a1B2"))
        assertEquals(Route.Courier(12), Route.fromLink("https://tyrebiter.com.au/account/couriers/12"))
        assertNull(Route.fromLink("/account/couriers/x"))
        assertEquals(Route.NewCourier("ab-1"), Route.fromLink("/account/couriers/new?sale=ab-1"))
        assertEquals(Route.NewCourier(), Route.fromLink("/account/couriers/new"))
        for (r in listOf(Route.Couriers(), Route.Couriers("cs_1"), Route.Courier(12), Route.NewCourier(), Route.NewCourier("ab-1"))) {
            assertEquals(r, Route.from(r.key))
            assertTrue(r.home == Tab.Account && r.menu == Route.Couriers())
        }
    }
}
