package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.EditSaved
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.ListingPlan
import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PlanPaid
import au.com.tyrebiter.app.data.Plans
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.addListingPhoto
import au.com.tyrebiter.app.data.listingDraft
import au.com.tyrebiter.app.data.payPlan
import au.com.tyrebiter.app.data.planView
import au.com.tyrebiter.app.data.planViewOf
import au.com.tyrebiter.app.data.saveEdit
import au.com.tyrebiter.app.data.saveListing
import au.com.tyrebiter.app.ui.Route
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * Selling, word for word with the website (tests/fixtures/words/app.json "sell", from src/lib/sellWords.ts, listItem.ts and
 * listingPlans.ts), the shared words the app ships with, the plan picker's sums and the calls List an item makes. The
 * iPhone app's tests read the same cases.
 */
class SellingTest {
    private val json = TyrebiterApi.json
    private val sell = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject.getValue("sell").jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words = shared.words.sell
    private fun list(key: String, group: JsonObject = sell) = group.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.int(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull?.toInt()
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull ?: 0.0
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true

    @Test fun theStepsSentences() {
        assertTrue(list("kind").size >= 10)
        for (c in list("kind")) assertEquals(c.str("out"), SellLines.kind(c.str("one")!!))
        for (c in list("photosLine")) assertEquals(c.str("out"), SellLines.photosLine(c.int("max")!!, c.str("one")!!, c.bool("parts")))
        for (c in list("photosMost")) assertEquals(c.str("out"), SellLines.photosMost(c.int("max")!!))
        for (c in list("adding")) assertEquals(c.str("out"), SellLines.adding(c.int("n")!!))
        for (c in list("showPhoneHint")) assertEquals(c.str("out"), SellLines.showPhoneHint(c.str("mobile")!!))
        for (c in list("phoneShown")) assertEquals("$c", c.str("out"), SellLines.phoneShown(c.str("raw")!!))
        for (c in list("askingRuns")) assertEquals(c.str("out"), SellLines.askingRuns(c.int("days")!!))
        for (c in list("days")) assertEquals(c.str("out"), SellLines.days(c.int("d")!!, c.int("usual")!!))
        for (c in list("takeTitle")) assertEquals(c.str("out"), SellLines.takeTitle(c.str("t")!!))
        for (c in list("closesLine")) assertEquals(c.str("out"), SellLines.closesLine(c.str("when")!!))
        for (c in list("titleExample")) assertEquals(c.str("out"), SellLines.titleExample(words.titleExamples[c.str("category")], c.str("suggestion")))
        // a live listing, changed until the first bid
        assertEquals(6, list("saved").size)
        for (c in list("kindLive")) assertEquals(c.str("out"), SellLines.kindLive(c.str("label")!!, c.str("one")!!))
        for (c in list("closesLive")) assertEquals(c.str("out"), SellLines.closesLive(c.str("when")!!))
        for (c in list("saved")) assertEquals("$c", c.str("out"), SellLines.saved(c.str("paid"), c.str("closes"), c["account"]?.jsonPrimitive?.content == "true"))
        for (c in list("payAndSave")) assertEquals(c.str("out"), SellLines.payAndSave(c.num("due")))
    }

    @Test fun aSuggestedTitle() {
        assertEquals(4, list("suggestTitle").size)
        for (c in list("suggestTitle")) {
            val f = c.getValue("form").jsonObject
            val got = SellLines.suggestTitle(f.str("year")!!, f.str("make")!!, f.str("model")!!, f.str("variant")!!, f.str("category") in listOf("car-parts", "car-stereos"))
            assertEquals("$c", c.str("out"), got)
        }
    }

    @Test fun theHoursAndWhenItCloses() {
        for (c in list("hourLabel")) assertEquals(c.str("out"), SellLines.hourLabel(c.int("h")!!))
        assertTrue(list("closeAt").size >= 12)
        for (c in list("closeAt")) {
            val zone = shared.zone(c.str("state"))
            val at = SellLines.closeAt(Instant.parse(c.str("start")), c.int("days"), c.int("hour"), zone)
            assertEquals("$c", Instant.parse(c.str("out")), at)
            assertEquals("$c", c.str("label"), Words.closeLabel(c.str("out"), zone))
            assertEquals("$c", c.str("closes"), Words.closesLine(c.str("out"), zone))
        }
        assertTrue(list("timeLeft").size >= 10)
        for (c in list("timeLeft")) assertEquals("$c", c.str("out"), Words.timeLeft(java.time.Duration.ofSeconds(c.int("s")!!.toLong())))
    }

    @Test fun thePlanPickersLines() {
        val plan = sell.getValue("plan").jsonObject
        for (c in list("closesLine", plan)) assertEquals(c.str("out"), SellLines.planClosesLine(c.str("when")!!))
        for (c in list("askingLine", plan)) assertEquals(c.str("out"), SellLines.planAskingLine(c.int("days")!!))
        for (c in list("pricedFor", plan)) assertEquals(c.str("out"), SellLines.pricedFor(c.str("band")!!))
        for (c in list("included", plan)) assertEquals(c.str("out"), SellLines.included(c.str("pkg")!!))
        for (c in list("subtitleHint", plan)) assertEquals(c.str("out"), SellLines.subtitleHint(c.int("max")!!))
        for (c in list("due", plan)) assertEquals(c.str("out"), SellLines.due(c.num("due")))
        assertEquals(8, list("under", plan).size)
        for (c in list("under", plan)) {
            val answer = PlanAnswer(1, if (c.bool("live")) "live" else "draft", asking = c.bool("asking"), prices = c["prices"] as? JsonObject)
            assertEquals("$c", c.str("out"), SellLines.planUnder(c.num("due"), c.bool("onAccount"), planViewOf(answer), words))
        }
        for (c in list("fromBalance", plan)) assertEquals(c.str("out"), SellLines.fromBalance(c.str("balance")!!))
        for (c in list("balanceShort", plan)) assertEquals(c.str("out"), SellLines.balanceShort(c.str("balance")!!))
        assertEquals(6, list("go", plan).size)
        for (c in list("go", plan)) assertEquals("$c", c.str("out"), SellLines.go(c.num("due"), c.bool("fromBalance"), c.bool("live")))
        for (c in list("notLive", plan)) assertEquals(c.str("out"), SellLines.notLive(c.str("why")!!))
    }

    @Test fun theSharedSellingWords() {
        assertEquals(listOf("category", "details", "photos", "price", "delivery", "confirm"), words.steps.map { it.id })
        assertEquals("Shipping & payment", words.step("delivery"))
        assertEquals(listOf("auction", "classified", "buynow"), words.saleKinds.map { it.key })
        assertTrue(words.fields.getValue("cars").any { it.key == "registration" })
        assertEquals(listOf("condition", "make", "model"), words.fields.getValue("car-parts").map { it.key })
        assertTrue(words.fields.getValue("cars").first { it.key == "transmission" }.choices.isNotEmpty())
        assertTrue(words.kinds.getValue("cars").isNotEmpty() && words.ones["cars"] == "car")
        assertTrue(words.acks.size >= 4 && words.acks.all { it.text.isNotEmpty() })
        assertEquals(listOf("subtitle", "highlight", "feature", "owing"), words.included("premium"))
        assertTrue(words.included("basic").isEmpty())
        assertEquals("How do you want to sell it?", words.list["saleHow"])
        assertEquals(3, words.list.list("terms").size)
        assertTrue(words.plan["noPromise"].isNotEmpty() && words.done["liveLineAsking"].isNotEmpty() && words.gate["authNote"].isNotEmpty())
        assertEquals("auction", words.blank["sale"]?.jsonPrimitive?.content)
        assertEquals("Edit your listing.", words.page["edit"])
        assertTrue(words.page["yours"].isNotEmpty() && words.list["keepPrice"].isNotEmpty())
    }

    @Test fun aPlansPrice() {
        val inc = words::included
        // band 2's prices, as the API sends them (listing_price())
        val pk = mapOf("basic" to 49.0, "standard" to 89.0, "premium" to 149.0)
        val ex = mapOf("subtitle" to 5.0, "highlight" to 9.0, "feature" to 29.0)
        assertEquals(87.0, Plans.price(ListingPlan("basic", listOf("feature", "highlight")), pk, ex, inc), 0.0)
        // a package's own extras cost nothing more; an unknown package is Basic
        assertEquals(89.0, Plans.price(ListingPlan("standard", listOf("subtitle")), pk, ex, inc), 0.0)
        assertEquals(ListingPlan("basic", listOf("subtitle")), Plans.clean(ListingPlan("gold", listOf("subtitle", "subtitle", "nope")), inc))
        assertTrue(Plans.has(ListingPlan("premium"), "feature", inc))
        // never moved down; more only when there's something new
        val current = ListingPlan("standard", listOf("highlight"))
        assertEquals(ListingPlan("standard", listOf("feature", "highlight")), Plans.merge(current, ListingPlan("basic", listOf("feature")), inc))
        assertFalse(Plans.more(current, ListingPlan("basic", listOf("subtitle")), inc))
        assertTrue(Plans.more(current, ListingPlan("premium"), inc))
        // parts' prices have cents
        assertEquals(3.64, Plans.price(ListingPlan("standard", listOf("feature")), mapOf("standard" to 0.81), mapOf("feature" to 2.83), inc), 0.0)
    }

    @Test fun listingAnItemsCalls() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                // a higher price band: the amount, until it's sent back as pay
                "POST" to "/api/listings" -> if (r.str("op") == "edit") {
                    if (r.json?.containsKey("pay") == true) 200 to """{"ok":true,"paid":20,"ends_at":"2026-12-26T08:00:00+00:00","extended":false}"""
                    else 402 to """{"error":"It's now in a higher price band: ${'$'}20 to pay.","code":"edit_fee","due":20,"account":true}"""
                } else {
                    200 to """{"ok":true,"id":42}"""
                }
                "GET" to "/api/listings?id=43" -> 200 to """{"id":43,"status":"live","form":{"category":"cars","sale":"auction"},"photos":[],"confirmed":true,"mediaMax":10,"edit":{"state":"open","locks":["category","state","sale","run_days","end_hour"],"closes":"2026-12-26T08:00:00+00:00"}}"""
                "GET" to "/api/listings?id=42" -> 200 to """{"id":42,"status":"draft","form":{"category":"cars","sale":"classified","asking_price":"32500","near_offer":true,"shipping":[{"label":"Brisbane","cost":0}]},"photos":[{"id":"b","path":"42/b.jpg","sort":1,"url":"https://p/b.jpg"},{"id":"a","path":"42/a.jpg","sort":0,"url":"https://p/a.jpg"}],"confirmed":true,"address":"","addressNotes":"","bank":{"name":"T Trader","bsb":"064000","account":"12345678","payid":""},"mediaMax":20,"edit":null}"""
                "POST" to "/api/listings/photos" -> 200 to """{"ok":true,"photo":{"id":"c","path":"42/c.jpg","sort":2,"url":"https://p/c.jpg"}}"""
                "GET" to "/api/listing-fee?lotId=42" -> 200 to """{"lotId":42,"status":"draft","state":"QLD","band":4,"bandText":"Under $5,000","prices":{"classified_days":60},"current":{"package":"basic","extras":[]},"paid":0,"hasPaid":false,"runDays":null,"endHour":null,"subtitle":null,"balance":"51.00","authenticated":true,"asking":true,"packagePrices":{"basic":9,"standard":29,"premium":59},"extraPrices":{"subtitle":5,"highlight":9,"feature":29}}"""
                "POST" to "/api/listing-fee" -> 200 to """{"paid":true,"live":false,"liveError":"it needs at least one photo"}"""
                else -> 404 to """{"error":"Not found."}"""
            }
        }
        val api = fake.api()
        val form = ListingForm(mapOf("category" to JsonPrimitive("cars"))).with("kind", "ute")
        assertEquals(42L, api.saveListing(null, "category", form))
        assertEquals("save", fake.requests.last().str("op"))
        assertTrue(fake.requests.last().json?.containsKey("id") == false)
        assertEquals("ute", fake.requests.last().json?.get("form")?.jsonObject?.get("kind")?.jsonPrimitive?.content)
        api.saveListing(42L, "details", form)
        assertEquals("42", fake.requests.last().str("id"))
        assertEquals("details", fake.requests.last().str("step"))

        val draft = api.listingDraft(42)
        assertEquals(listOf("a", "b"), draft.photos.map { it.id })
        assertEquals("https://p/a.jpg", draft.photos.first().url)
        assertEquals("32500", draft.form.text("asking_price"))
        assertTrue(draft.form.flag("near_offer") && draft.confirmed && draft.mediaMax == 20)
        assertEquals(ShipRow("Brisbane", "0"), draft.form.shipping.first())
        assertEquals("064000", draft.bank?.bsb)

        val photo = api.addListingPhoto(42, byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte()))
        assertEquals("c", photo.id)
        assertEquals(2, photo.sort)
        val body = fake.requests.last().body ?: ""
        assertTrue(body.contains("name=\"lotId\"") && body.contains("filename=\"photo.jpg\""))

        val view = api.planView(42)
        assertTrue(view.asking && view.band == 4 && view.balance == 51.0 && view.classifiedDays == 60)
        assertEquals(29.0, view.packagePrices.getValue("standard"), 0.0)
        val paid = api.payPlan(42, ListingPlan("standard"), buildJsonObject { put("subtitle", JsonNull) })
        assertEquals(PlanPaid(paid = true, liveError = "it needs at least one photo"), paid)
        val pay = fake.requests.last()
        assertEquals("balance", pay.str("method"))
        assertEquals("standard", pay.json?.get("plan")?.jsonObject?.get("package")?.jsonPrimitive?.content)

        // a live listing until its first bid: what stays and when it closes; a change into a higher price band asks first
        val live = api.listingDraft(43)
        assertTrue(live.status == "live" && live.edit?.state == "open" && live.edit.locks.contains("state"))
        assertEquals("2026-12-26T08:00:00+00:00", live.edit?.closes)
        val fee = failure { api.saveEdit(43, live.form) }
        assertTrue(fee.code == "edit_fee" && fee.due == 20.0 && fee.account && fee.message.contains("$20"))
        assertTrue(fake.requests.last().str("op") == "edit" && fake.requests.last().str("id") == "43" && fake.requests.last().json?.containsKey("pay") == false)
        val saved = api.saveEdit(43, live.form, pay = 20.0)
        assertEquals(EditSaved(20.0, "2026-12-26T08:00:00+00:00", false), saved)
        assertEquals("20.0", fake.requests.last().str("pay"))
    }

    @Test fun linksToListAnItem() {
        val fresh = Route.fromLink("/sell/new") as Route.ListItem
        assertNull(fresh.id)
        assertEquals(10599L, (Route.fromLink("https://tyrebiter.com.au/sell/new?id=10599") as Route.ListItem).id)
        assertNull((Route.fromLink("/sell/new?id=0") as Route.ListItem).id)
        assertNull(Route.fromLink("/sell"))
        // each opening is its own, and comes back as itself when the phone turns
        val draft = Route.ListItem(10599, 42)
        assertEquals(draft, Route.from(draft.key))
        assertEquals(fresh, Route.from(fresh.key))
        assertTrue(Route.ListItem().nonce != Route.ListItem().nonce)
        assertNull(draft.home)
    }
}
