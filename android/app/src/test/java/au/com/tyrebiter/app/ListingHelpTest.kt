package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.GuideLines
import au.com.tyrebiter.app.data.GuideUse
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.PriceGuide
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

/**
 * Help writing a listing (register section 92): "Write it for me"'s words and what each category's seller can pick, word
 * for word with the website's describeTagsFor(), and the price guide's lines and suggestion, word for word with its
 * priceGuideView() (tests/fixtures/words/app.json); the API's answers and the app config saying it's set up. The iPhone
 * kit's ListingHelpTests read the same.
 */
class ListingHelpTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val sold = shared.categories.map { it.key }
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }

    @Test fun whatEachCategorysSellerCanPickIsTheWebsites() {
        val w = shared.words.listHelp.describe
        assertTrue(w["open"] == "Write it for me" && w["use"] == "Use this description" && w.limits.tags == 8 && w.limits.notes == 500)
        assertTrue(w.said.getValue("failed").startsWith("We couldn't write a description just now."))
        assertTrue(list("describeTags").size >= 16)
        for (c in list("describeTags")) {
            val cat = c.getValue("cat").jsonPrimitive.content
            val got = w.groups(cat, sold).map { g -> listOf(g.key) + g.tags.map { it.key } }
            val want = c.getValue("out").jsonArray.map { g -> listOf(g.jsonObject.getValue("key").jsonPrimitive.content) + g.jsonObject.getValue("tags").jsonArray.map { it.jsonPrimitive.content } }
            assertEquals(cat, want, got)
        }
    }

    @Test fun pickingKeepsOneConditionAndEightAtMost() {
        val w = shared.words.listHelp.describe
        val groups = w.groups("cars", sold)
        val condition = groups.first { it.key == "condition" }
        val history = groups.first { it.key == "history" }
        val use = groups.first { it.key == "use" }
        var picked = w.pick("good", condition, emptySet())
        picked = w.pick("excellent", condition, picked)
        assertEquals(setOf("excellent"), picked)
        assertEquals(emptySet<String>(), w.pick("excellent", condition, picked))
        picked = w.pick("good", condition, emptySet())
        for (k in listOf("owner", "service", "serviced", "tyres", "covered", "smoke")) picked = w.pick(k, history, picked)
        picked = w.pick("family", use, picked)
        assertEquals(8, picked.size)
        // a ninth changes nothing, but another condition takes the first one's place
        assertEquals(picked, w.pick("first", use, picked))
        val swapped = w.pick("wear", condition, picked)
        assertTrue("wear" in swapped && "good" !in swapped)
        // what's sent is in the panel's order, only what the category offers
        assertEquals(listOf("good", "owner", "service", "serviced", "tyres", "covered", "smoke", "family"), w.keys(picked + "fishing", "cars", sold))
        // a category and a title first, and short notes
        var form = ListingForm().with("category", "cars").with("title", "Ute")
        assertEquals(w.said["details"], w.problem(form, emptySet(), "", sold))
        form = form.with("title", "2018 Toyota HiLux SR5")
        assertNull(w.problem(form, emptySet(), "", sold))
        assertEquals(w.said["notes"], w.problem(form, emptySet(), "x".repeat(501), sold))
    }

    @Test fun theGuidesLinesAreTheWebsites() {
        val w = shared.words.listHelp.guide
        assertTrue(w["title"] == "Price guide" && w.limits.least == 5)
        assertTrue(list("priceGuideView").size >= 20)
        for (c in list("priceGuideView")) {
            val raw = c["g"]
            val g = if (raw == null || raw is JsonNull) null else json.decodeFromJsonElement(PriceGuide.serializer(), raw)
            val got = GuideLines.view(g, c.getValue("sale").jsonPrimitive.content, w)
            val out = c.getValue("out").jsonObject
            assertEquals("$c", out.getValue("lines").jsonArray.map { it.jsonPrimitive.content }, got.lines)
            val use = out["use"]
            if (use == null || use is JsonNull) {
                assertNull("$c", got.use)
            } else {
                val u = use.jsonObject
                assertEquals("$c", GuideUse(u.getValue("key").jsonPrimitive.content, u.getValue("amount").jsonPrimitive.doubleOrNull ?: -1.0,
                    u.getValue("label").jsonPrimitive.contentOrNull ?: ""), got.use)
            }
        }
    }

    @Test fun theAnswersDecodeAndTheAppConfigSaysWhetherItsSetUp() {
        val g = json.decodeFromString(PriceGuide.serializer(),
            """{"parts":false,"how":"near","sold":{"n":5,"low":19000,"mid":20000,"high":22000},"auctions":{"sold":5,"start":10000,"closed":7},"for_sale":{"n":5,"low":22000,"high":24000},"search":"/auctions?cat=cars&make=Toyota&model=HiLux","closed":"/auctions?cat=cars&make=Toyota&model=HiLux&view=closed"}""")
        assertTrue(g.sold?.mid == 20000.0 && g.auctions?.start == 10000.0 && g.forSale?.n == 5 && g.hasSimilar)
        assertEquals("/auctions?cat=cars&make=Toyota&model=HiLux", g.search)
        val details = json.decodeFromString(PriceGuide.serializer(), """{"why":"details","parts":true}""")
        assertTrue(details.why == "details" && details.parts && !details.hasSimilar && details.search == null)
        assertTrue(json.decodeFromString(AppConfig.serializer(), """{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{},"describe":true}""").describe)
        assertFalse(json.decodeFromString(AppConfig.serializer(), """{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{}}""").describe)
        // a form's JSON is what's sent
        val form = ListingForm().with("category", "cars").with("title", "2018 Toyota HiLux SR5")
        assertEquals(JsonObject(mapOf("category" to JsonPrimitive("cars"), "title" to JsonPrimitive("2018 Toyota HiLux SR5"))), form.json)
    }
}
