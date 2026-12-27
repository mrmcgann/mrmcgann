package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.ShippingTemplate
import au.com.tyrebiter.app.data.ShippingTemplates
import au.com.tyrebiter.app.data.TemplateDraft
import au.com.tyrebiter.app.data.TemplateLines
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.deleteTemplate
import au.com.tyrebiter.app.data.saveListing
import au.com.tyrebiter.app.data.saveTemplate
import au.com.tyrebiter.app.data.shippingTemplates
import au.com.tyrebiter.app.data.useTemplate
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Shipping templates (migrations 92 to 94), as the website's page has them: the API's answer as it gives it
 * (tests/fixtures/api/shipping-templates.json), the lines and counts word for word with the website's
 * (tests/fixtures/words/app.json's templateLines, timeRows and templateCounts), one being made, and the calls. The iPhone
 * kit's ShipTemplateTests are the same.
 */
class ShipTemplateTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val w = shared.words.templates
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.int(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.intOrNull ?: 0
    private fun JsonObject.texts(k: String) = getValue(k).jsonArray.map { (it as JsonPrimitive).content }

    @Test fun theLinesReadAsTheWebsites() {
        val lines = cases.getValue("templateLines").jsonArray.map { it.jsonObject }
        assertEquals(6, lines.size)
        for (c in lines) {
            val t = json.decodeFromJsonElement(ShippingTemplate.serializer(), c.getValue("t"))
            assertEquals("$c", c.texts("out"), w.lines(t, c.str("zone").orEmpty()))
        }
        for (c in cases.getValue("timeRows").jsonArray.map { it.jsonObject }) {
            val t = json.decodeFromJsonElement(ShippingTemplate.serializer(), c.getValue("t"))
            assertEquals("$c", c.texts("out"), TemplateLines.timeRows(t.shipFree, t.shipping.size, t.times ?: emptyList()))
        }
        val counts = cases.getValue("templateCounts").jsonObject
        fun each(key: String, say: (JsonObject) -> String) = counts.getValue(key).jsonArray.map { it.jsonObject }.forEach { assertEquals("$key $it", it.str("out"), say(it)) }
        each("on") { w.on(it.int("n")) }
        each("removeAsk") { w.removeAsk(it.int("n")) }
        each("deleted") { w.deleted(it.int("n")) }
        each("useGo") { w.useGo(it.int("n")) }
        each("saved") { w.saved(it.int("n"), it.int("kept")) }
        each("used") { w.used(it.int("n"), it.int("kept")) }
        assertEquals("Shipping templates", w["title"])
        assertEquals("On your template Pallet. Change anything here and it comes off the template.", w["pickOn", mapOf("name" to "Pallet")])
        assertTrue(w.times.any { it.id == "2-5" } && w.handling.size == 11 && w.cutoffs.first().label == "6am" && w.limits.max == 20)
    }

    @Test fun theApisAnswerDecodes() {
        val v = json.decodeFromString(ShippingTemplates.serializer(), fixture("shipping-templates.json"))
        assertEquals(listOf("Courier parcel", "Free satchel", "Pallet"), v.templates.map { it.name })
        val courier = v.templates.first()
        assertTrue(courier.listings == 2 && courier.combine == 2.0 && courier.handling == 2 && courier.cutoff == "14:00" && courier.times == listOf("2-5", "1"))
        assertEquals(
            listOf(
                "Pick-up from the seller", "Courier Australia-wide: \$15 (2–5 business days)", "Brisbane metro (Queensland only): \$8.50 (1 business day)",
                "Combined shipping, with another item from this seller: \$2",
                "Sent within 2 business days of payment (paid by 2pm Brisbane time on a business day counts from that day).",
                "On a listing of several, each shipping cost is for each item",
            ),
            w.lines(courier, "Brisbane"),
        )
        // one that's had a sale can't go on another
        assertEquals(listOf(true, true, false, true), v.listings?.map { it.can })
        assertEquals("HL-204-L", v.listings?.first()?.stockRef)
    }

    @Test fun oneBeingMade() {
        var d = TemplateDraft.blank(w.blank)
        assertTrue(d.pickup == "allowed" && d.cutoff == "12:00" && d.handling.isEmpty() && !d.ships && d.form.shipMode == "none")
        // the seller's own costs: a row to fill in, and it ships once one's named and priced
        d = d.mode("costs")
        assertTrue(d.form.shipping == listOf(ShipRow()) && d.times == listOf("") && !d.ships)
        d = d.time(0, "2-5").rows(listOf(ShipRow("Courier Australia-wide", "15", "AU")))
        // a delivery time chosen before the rest stays with its row
        assertTrue(d.ships && d.times == listOf("2-5"))
        d = d.addRow().rows(listOf(ShipRow("Courier Australia-wide", "15", "AU"), ShipRow("Brisbane metro", "8.50", "QLD"))).time(1, "1")
        assertEquals(listOf("2-5", "1"), d.times)
        d = d.copy(name = "  Courier   parcel ", combine = "", handling = "2", cutoff = "14:00")
        val sent = d.json
        assertEquals("Courier parcel", sent.str("name"))
        assertTrue(sent["combine"] == JsonPrimitive(0) && sent["handling"] == JsonPrimitive(2) && sent.str("cutoff") == "14:00" && sent.texts("times") == listOf("2-5", "1"))
        assertEquals(listOf("AU", "QLD"), sent.getValue("shipping").jsonArray.map { it.jsonObject.str("to") })
        // a price that isn't a number goes as it's typed, so the API says what's wrong with it
        assertEquals("two", d.copy(combine = "two").json.str("combine"))
        assertTrue(d.copy(handling = "", combine = null).json.let { it["handling"] == JsonNull && it["combine"] == JsonNull })
        // a cost taken off takes its time with it, and the last one combined shipping too
        d = d.removeRow(0)
        assertTrue(d.times == listOf("1") && d.form.shipping.single().label == "Brisbane metro" && d.combine != null)
        assertNull(d.removeRow(0).combine)
        // picked up, or not shipped at all: nothing left to combine or time
        val must = d.pick("must")
        assertTrue(must.combine == null && must.form.shipping.isEmpty() && !must.ships && must.pickup == "must")
        val free = d.mode("free")
        assertTrue(free.ships && free.combine == null && free.times == listOf("1") && free.form.flag("ship_free"))
        assertFalse(d.mode("later").ships)
        // one of theirs, opened and sent back as it was
        val t = json.decodeFromString(ShippingTemplates.serializer(), fixture("shipping-templates.json")).templates.first()
        val again = TemplateDraft.of(t)
        assertTrue(again.id == t.id && again.combine == "2" && again.handling == "2" && again.times == t.times)
        assertEquals(listOf(ShipRow("Courier Australia-wide", "15", "AU"), ShipRow("Brisbane metro", "8.50", "QLD")), again.form.shipping)
        assertEquals(w.lines(t, "Brisbane"), w.lines(again.asKept, "Brisbane"))
    }

    @Test fun theCallsAndAListingOnOne() = runBlocking {
        val answer = """{"id":3,"changed":2,"kept":1,"listings":2,"applied":1,"templates":[{"id":3,"name":"Pallet","listings":2}]}"""
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "GET" to "/api/seller/shipping-templates" -> 200 to """{"max":20,"templates":[]}"""
                "GET" to "/api/seller/shipping-templates?listings=1" -> 200 to fixture("shipping-templates.json")
                "POST" to "/api/seller/shipping-templates" -> 200 to answer
                "POST" to "/api/listings" -> 200 to """{"ok":true,"id":42}"""
                else -> 404 to "{}"
            }
        }
        val api = fake.api()
        assertNull(api.shippingTemplates().listings)
        assertEquals(4, api.shippingTemplates(listings = true).listings?.size)
        val saved = api.saveTemplate(TemplateDraft.blank(w.blank).copy(name = "Pallet").mode("later"))
        assertEquals("Saved. 2 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted.", w.saved(saved.changed, saved.kept))
        assertTrue(fake.requests.last().str("op") == "save" && saved.templates.single().listings == 2)
        api.deleteTemplate(3)
        assertTrue(fake.requests.last().str("op") == "delete" && fake.requests.last().str("id") == "3")
        api.useTemplate(3, listOf(10716L, 10718L))
        assertEquals("[10716,10718]", fake.requests.last().json?.get("lots").toString())

        // a listing's form on a template: its pick-up and shipping, where each cost delivers to with it; and off it
        val t = json.decodeFromString(ShippingTemplates.serializer(), fixture("shipping-templates.json")).templates.first()
        val form = ListingForm(mapOf("category" to JsonPrimitive("car-parts"), "pickup" to JsonPrimitive("none"), "ship_free" to JsonPrimitive(true))).with(t)
        assertTrue(form.text("pickup") == "allowed" && !form.flag("ship_free") && form.shipMode == "costs" && form.shipping[1].to == "QLD" && form.category == "car-parts")
        api.saveListing(null, "delivery", form, t.id)
        assertEquals("1", fake.requests.last().str("shipTemplate"))
        val row = fake.requests.last().json!!.getValue("form").jsonObject.getValue("shipping").jsonArray[0].jsonObject
        assertTrue(row.str("to") == "AU" && row["cost"]?.let { (it as JsonPrimitive).doubleOrNull } == 15.0)
        api.saveListing(42, "delivery", form)
        assertEquals(JsonNull, fake.requests.last().json?.get("shipTemplate"))
    }

    @Test fun theirScreensAndLinks() {
        assertEquals(Route.ShippingTemplates, Route.fromLink("https://tyrebiter.com.au/sell/shipping-templates"))
        assertEquals(Route.ShippingTemplates, Route.from(Route.ShippingTemplates.key))
        assertEquals(Tab.Account, Route.ShippingTemplates.home)
    }
}
