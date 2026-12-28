package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AskingView
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.PriceWays
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.WatchBoard
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.askingView
import kotlinx.serialization.json.JsonArray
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

/**
 * How an asking price shows (migration 164; register section 118): plus GST never by itself, the full price always beside it,
 * and nothing at all for one on application. Word for word with the website's src/lib/priceWays.ts
 * (tests/fixtures/words/app.json), and read from the API's own answers. The iPhone kit's PriceWaysTests read the same.
 */
class PriceWaysTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val buy = shared.words.buy
    private val step = shared.words.sell.priceStep
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.plain(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }
    private fun JsonObject.str(k: String) = plain(k)?.contentOrNull
    private fun JsonObject.num(k: String) = plain(k)?.doubleOrNull
    private fun JsonObject.on(k: String) = plain(k)?.booleanOrNull == true
    private fun JsonObject.strings(k: String) = (this[k] as? JsonArray)?.map { (it as JsonPrimitive).content } ?: emptyList()

    @Test fun thePricesAreTheWebsites() {
        assertTrue(list("askingView").size >= 10 && list("gst").size >= 12 && list("beforeGst").size >= 7 && list("priceTypes").size >= 60)
        for (c in list("askingView")) {
            val l = c.getValue("l").jsonObject
            val out = c.getValue("out").jsonObject
            val v = PriceWays.view(l.str("price_type"), l.num("asking_price"), l.num("start_price"), buy.priceWays)
            assertEquals("$c", AskingView(out.on("poa"), out.str("price") ?: "", out.str("full")), v)
            assertEquals("$c", c.str("short"), v.short)
            assertEquals("$c", c.str("text"), PriceWays.text(v, false, buy.priceWays))
            assertEquals("$c", c.str("near"), PriceWays.text(v, l.on("near_offer"), buy.priceWays))
        }
        for (c in list("gst")) {
            assertEquals("$c", c.num("out"), PriceWays.fullPrice(c.num("before")!!, c.num("kept")))
            assertEquals("$c", c.str("shows"), step.shows(c.num("before"), c.num("kept"), buy))
        }
        for (c in list("beforeGst")) {
            assertEquals("$c", c.num("out"), PriceWays.beforeGst(c.num("full")!!))
            assertEquals("$c", c.str("sale"), step.saleShows(c.num("full"), buy))
        }
        assertTrue(list("gstLine").size >= 6)
        for (c in list("gstLine")) {
            val l = c.getValue("l").jsonObject
            assertEquals("$c", c.str("out"), PriceWays.gst(l.str("gst_status"), l.str("price_type"), buy))
        }
        for (c in list("priceTypes")) assertEquals("$c", c.strings("out"), step.ways(c.str("cat") ?: "", c.strings("ways")))
    }

    /** The rule the law asks for, over every dollar a price before GST is likely to be: the full price is never less than the
     *  price before it and its GST, never a dollar more, and always says the price before GST that was typed. */
    @Test fun theFullPriceIsNeverLessThanItsParts() {
        for (n in (1..3000) + (3001..9_000_000 step 7919)) {
            val before = n.toDouble()
            val full = PriceWays.withGst(before)
            assertTrue("$n", full * 10 >= before * 11 && full * 10 < before * 11 + 10 && PriceWays.beforeGst(full) == before)
        }
    }

    @Test fun readsTheApisListings() {
        val truck = TyrebiterApi.parseListing(fixture("lot-plus-gst.json")).bundle
        assertEquals(AskingView(false, "$65,000 + GST", "$71,500"), truck.lot.askingView(buy))
        // everything worked out from a price goes by the full one
        assertTrue(truck.lot.price == 71500.0 && truck.finance?.amount == 71500.0 && truck.lot.priceText(buy) == "$71,500")

        val made = TyrebiterApi.parseListing(fixture("lot-on-application.json")).bundle
        assertEquals(AskingView(true, "Price on application"), made.lot.askingView(buy))
        assertNull(made.finance)
        assertTrue(made.more.any { it.askingView(buy).full == "$60,500" })

        val page = json.decodeFromString(SearchPage.serializer(), fixture("search-price-ways.json"))
        assertEquals(listOf("$32,500", "$52,990", "$57,990", "$60,500", "$71,500", "Price on application"), page.lots.map { it.priceText(buy) }.sorted())
        assertEquals("Was $66,000 including GST", page.lots.first { it.id == 10718L }.sale(Words.instant("2026-12-29T02:00:00Z")!!)?.was)
    }

    @Test fun aDealerChoosesHowItShows() {
        assertEquals(listOf("asking", "plus_gst", "poa"), step.kinds.map { it.key })
        assertTrue(step.kinds.all { it.label.isNotEmpty() && it.detail.isNotEmpty() })
        // what they typed goes with it, whichever way
        var form = step.pick(ListingForm().with("category", "trucks").with("asking_price", "49500"), "plus_gst")
        assertTrue(form.text("price_before_gst") == "45000" && step.way(form) == "plus_gst")
        form = step.pick(form.with("price_before_gst", "52000"), "asking")
        assertTrue(form.text("asking_price") == "57200" && form.text("price_before_gst") == "" && step.way(form) == "asking")
        form = step.pick(form, "poa")
        assertTrue(step.way(form) == "poa" && form.text("asking_price") == "57200")
        // a boat can be on application and never plus GST; a car is neither
        assertEquals("poa", step.keep(form, "boats").text("price_type"))
        val car = step.keep(step.pick(form, "plus_gst"), "cars")
        assertTrue(car.text("price_type") == "asking" && car.text("asking_price") == "57200")
        // and a dealer who could show one, but hasn't said they're registered for GST, is told where
        val some = listOf("asking", "poa")
        assertTrue(step.gstHint("trucks", some))
        assertFalse(step.gstHint("boats", some) || step.gstHint("trucks", listOf("asking")) || step.gstHint("trucks", some + "plus_gst"))
    }

    /** Lowest or highest price first, one with no price is last. */
    @Test fun theWatchlistPutsOneWithNoPriceLast() {
        val items = TyrebiterApi.parseWatchlist("""
            {"items":[{"id":1,"title":"a","status":"live","method":"classified","price_type":"poa","watched":true},
             {"id":2,"title":"b","status":"live","method":"classified","price_type":"plus_gst","asking_price":49500,"watched":true},
             {"id":3,"title":"c","status":"live","method":"classified","asking_price":60000,"watched":true}],"searches":[],"sellers":[]}
        """).items
        val board = WatchBoard(items, "u", Words.instant("2026-12-29T02:00:00Z")!!)
        assertEquals(listOf(2L, 3L, 1L), board.live("all", "low").map { it.id })
        assertEquals(listOf(3L, 2L, 1L), board.live("all", "high").map { it.id })
    }
}
