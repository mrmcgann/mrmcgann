package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CardStore
import au.com.tyrebiter.app.data.Compare
import au.com.tyrebiter.app.data.NotFound
import au.com.tyrebiter.app.data.ComparePick
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StoreLines
import au.com.tyrebiter.app.data.StorePage
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.compareCards
import au.com.tyrebiter.app.data.store
import au.com.tyrebiter.app.data.storeFields
import au.com.tyrebiter.app.data.stores
import au.com.tyrebiter.app.ui.Route
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.runBlocking
import java.io.File

/**
 * Stores and compare, word for word with the website (tests/fixtures/words/app.json, from src/lib/pageWords.ts, stores.ts,
 * abn.ts, compare.ts and compareRows.ts). The iPhone app's tests read the same cases.
 */
class StoresCompareTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.strings(k: String) = (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    private fun fields(l: JsonObject) = StoreLines.Fields(l.str("title"), l.str("make"), l.str("model"), l.str("year"), l.str("subtitle"), l.str("category"))

    @Test fun aStoresLines() {
        val words = shared.words.stores
        assertTrue(words["about"] == "About" && words.list["heading"] == "Stores." && words.searchFrom == 7 && words.promoSeconds == 6)
        assertEquals(4, list("storeLines").size)
        for (c in list("storeLines")) {
            val s = c.getValue("store").jsonObject
            assertEquals("$c", c.str("meta"), StoreLines.meta(s.str("suburb"), s.str("state"), s.str("licence"), s.str("abn")))
            assertEquals("$c", c.str("place"), StoreLines.place(s.str("suburb"), s.str("state"), s.str("licence")))
            assertEquals("$c", c.str("record"), StoreLines.record((s["id_verified"] as? JsonPrimitive)?.booleanOrNull == true, s.str("since"), words))
        }
        for (c in list("formatAbn")) assertEquals("$c", c.str("out"), StoreLines.formatAbn(c.str("v")))
        for (c in list("storeWords")) {
            val name = c.str("name")
            if (name != null) { assertEquals(c.str("aboutDefault"), words.aboutDefault(name)); continue }
            val n = c.getValue("n").jsonPrimitive.doubleOrNull!!.toInt()
            assertEquals(c.str("selling"), words.selling(n))
            assertEquals(c.str("all"), words.all(n))
            assertEquals(c.str("category"), words.category("Trucks", n))
            assertEquals(c.str("bannerOf"), words.bannerOf(n + 1, 5))
            assertEquals(c.str("showBanner"), words.showBanner(n + 1, 5))
            assertEquals(c.str("locationCount"), words.locationCount(n))
        }
        // one of a store's other locations (migration 109): where it is and how many it has live
        assertEquals(5, list("storeLocationLine").size)
        for (c in list("storeLocationLine")) {
            assertEquals("$c", c.str("out"), words.locationLine(c.str("suburb"), c.str("state"), c.getValue("listings").jsonPrimitive.doubleOrNull!!.toInt()))
        }
        // the makes it's an authorised dealer for (migration 111), as a sentence
        assertEquals(7, list("storeAuthorised").size)
        for (c in list("storeAuthorised")) {
            val makes = c.getValue("makes").jsonArray.map { it.jsonObject }.map { StorePage.Make(it.str("make") ?: "", it.str("slug") ?: "", it.strings("categories")) }
            assertEquals("$c", c.str("out"), words.authorised(makes))
        }
        // a store's address on its page (migration 110): its street, suburb, state and postcode
        assertEquals(7, list("storeAddress").size)
        for (c in list("storeAddress")) {
            assertEquals("$c", c.str("out"), StoreLines.address(c.str("street"), c.str("suburb"), c.str("state"), c.str("postcode")))
        }
    }

    @Test fun searchingAStore() {
        val s = cases.getValue("storeSearch").jsonObject
        val lots = s.getValue("lots").jsonArray.map { it.jsonObject }
        val want = s.getValue("categories").jsonArray.map { p -> p.jsonArray.let { it[0].jsonPrimitive.content to it[1].jsonPrimitive.doubleOrNull!!.toInt() } }
        assertEquals(want, StoreLines.categories(lots, ::fields))
        val all = s.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(all.size >= 8)
        for (c in all) {
            val got = StoreLines.search(lots, c.str("text") ?: "", c.str("cat"), ::fields).map { it.getValue("id").jsonPrimitive.doubleOrNull!!.toLong() }
            assertEquals("$c", c.getValue("out").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toLong() }, got)
        }
        val sold = shared.categories.map { it.key }
        for (c in list("storeStart")) {
            val p = c.getValue("params").jsonObject
            val out = c.getValue("out").jsonObject
            assertEquals("$c", out.str("cat") to (out.str("q") ?: ""), StoreLines.start(p.str("cat"), p.str("q"), sold))
        }
    }

    @Test fun comparesTheWebsitesWay() {
        val words = shared.words.compare
        assertTrue(words.tick == "Compare" && words.max == 4 && words.page["heading"] == "Compare." && words.sellerTypes["private"] == "Private seller")
        for (c in list("comparePicks")) {
            val want = (c["out"] as JsonArray).map { o -> o.jsonObject.let { ComparePick(it.getValue("id").jsonPrimitive.doubleOrNull!!.toLong(), it.str("title") ?: "") } }
            assertEquals("$c", want, Compare.cleanPicks(c["v"]))
        }
        for (c in list("compareIds")) assertEquals("$c", c.getValue("out").jsonArray.map { it.jsonPrimitive.doubleOrNull!!.toLong() }, Compare.ids(c.str("v")))
        for (c in list("compareWords")) {
            c.str("title")?.let { assertEquals(c.str("tickLabel"), words.tickLabel(it)) }
            (c["n"] as? JsonPrimitive)?.doubleOrNull?.let { assertEquals(c.str("tray"), words.tray(it.toInt())) }
        }
        assertEquals(5, list("compareRows").size)
        for (c in list("compareRows")) {
            val lots = c.getValue("lots").jsonArray.map { it.jsonObject }
            val want = c.getValue("rows").jsonArray.map { r ->
                r.jsonObject.let { o -> Compare.Row(o.str("label") ?: "", o.getValue("cells").jsonArray.map { (it as? JsonPrimitive)?.takeUnless { p -> p is JsonNull }?.contentOrNull }) }
            }
            assertEquals("${lots.map { it["id"] }}", want, Compare.rows(lots, { "at $it" }, words, shared))
        }
    }

    /** The API's own answers (tests/fixtures/api: stores.json, store.json and compare.json), as the app reads them. */
    @Test fun readsTheApisStoresAndCompare() = runBlocking {
        fun saved(name: String) = File("../../tests/fixtures/api/$name").readText()
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/stores" -> 200 to saved("stores.json")
                "/api/stores/westside-trucks" -> 200 to saved("store.json")
                "/api/lots/cards?ids=10599,10432,10633" -> 200 to saved("compare.json")
                else -> 404 to """{"error":"Not found"}"""
            }
        }
        val api = fake.api()
        val words = shared.words.stores

        val stores = api.stores()
        assertEquals(listOf("westside-trucks"), stores.map { it.slug })
        assertTrue(stores[0].name == "Westside Trucks" && stores[0].logoUrl != null)
        assertEquals("Wacol QLD", StoreLines.place(stores[0].suburb, stores[0].state, stores[0].licence))

        val page = api.store("Westside-Trucks")
        assertTrue(page.store.name == "Westside Trucks" && page.member == "westsidetrucks" && page.idVerified)
        assertEquals("Wacol QLD · ABN 51 824 753 556", StoreLines.meta(page.store.suburb, page.store.state, page.store.licence, page.store.abn))
        assertEquals("ID verified · Member since Monday, 2 March 2026", StoreLines.record(page.idVerified, page.since, words))
        assertEquals(listOf("Opening hours", "Payment and pick-up"), page.store.pages.map { it.title })
        assertTrue(page.store.promos.map { it.q } == listOf("tipper", "prime mover") && page.store.promos.all { it.url != null })
        // its opening hours, Monday first, and that it takes trade-ins (migration 79)
        assertTrue(page.store.tradeIns && words.days.map { it.id } == listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun") && words.days.first().label == "Monday")
        assertEquals(List(5) { "8:30 am to 5:30 pm" } + listOf("9:00 am to 1:00 pm", "Closed"), words.days.map { StoreLines.hoursLine(page.store.hours, it.id) })
        assertTrue(words["hours"] == "Opening hours" && words["tradeIns"] == "Trade-ins welcome" && words["hoursZone"] == "{city} time")
        // seven live: the search box shows, with its two categories
        assertTrue(page.lots.size == 7 && page.lots.size >= words.searchFrom)
        assertEquals(listOf("trucks" to 6, "cars" to 1), StoreLines.categories(page.lots) { it.storeFields })
        assertEquals(listOf(10588L, 10702L), StoreLines.search(page.lots, "tipper", null) { it.storeFields }.map { it.id })
        // each card carries the store's name and logo, for under the listing on a card elsewhere (the store's own page leaves it off)
        assertTrue(page.store.logoUrl != null && page.lots.all { it.store == CardStore("Westside Trucks", page.store.logoUrl) })
        // its top picks (migration 108): the two it chose, in its own order, each still among everything it has live
        assertEquals(listOf(10590L, 10704L), page.picks.map { it.id })
        assertTrue(page.picks.all { p -> page.lots.any { it.id == p.id } } && words["topPicks"] == "Top picks.")
        // its other locations (migration 109): the stores on show it's linked with, by name, each with its logo's address or none
        assertEquals(listOf("westside-trucks-toowoomba", "westside-trucks-yatala"), page.locations.map { it.slug })
        assertTrue(page.locations[0].logoUrl != null && page.locations[1].logoUrl == null && page.locations[0].colour == "#0E7490")
        assertEquals(listOf("Toowoomba QLD · 4 listings", "Yatala QLD · 12 listings"), page.locations.map { words.locationLine(it) })
        assertEquals("Explore our ranges at other locations.", words["locations"])
        // its street address and postcode (migration 110)
        assertEquals("28 Example Road, Wacol QLD 4076", StoreLines.address(page.store.street, page.store.suburb, page.store.state, page.store.postcode))
        // the makes it's an authorised dealer for (migration 111), checked on the makers' own dealer lists
        assertEquals(listOf("isuzu", "mitsubishi-fuso"), page.makes.map { it.slug })
        assertEquals(listOf("buses", "trucks"), page.makes[1].categories)
        assertEquals("Authorised dealer for Isuzu (trucks) and Mitsubishi Fuso (buses and trucks).", words.authorised(page.makes))
        // a store that isn't on show
        assertTrue(runCatching { api.store("nobody-here") }.exceptionOrNull() is NotFound)

        val (cards, facts) = api.compareCards(listOf(10599L, 10432L, 10633L))
        assertTrue(cards.map { it.id } == listOf(10599L, 10432L, 10633L) && facts.size == 3)
        // the store's listing carries it; a seller without a store on show, nothing
        assertEquals(listOf("Westside Trucks", null, null), cards.map { it.store?.name })
        // the website's own rows for these three (marketCompareRows())
        val rows = Compare.rows(facts, { "at $it" }, shared.words.compare, shared)
        assertEquals(Compare.Row("Price", listOf("$5,000 (starting price)", "$500 (starting price)", "$1,000 (starting price)")), rows[0])
        assertEquals(Compare.Row("Buy Now", listOf("No", "No", "$8,900")), rows[1])
        assertEquals(listOf("Ute", "Cars", "Cars"), rows.first { it.label == "Type" }.cells)
        assertEquals(listOf("Closes at 2026-12-24T18:00:00+10:00", "Closes at 2026-12-20T19:00:00+10:00", "Closes at 2026-12-22T18:00:00+10:00"), rows.first { it.label == "Status" }.cells)
        assertEquals(16, rows.size)
    }

    @Test fun linksToStoresAndCompare() {
        assertEquals(Route.Stores, Route.fromLink("/stores"))
        assertEquals(Route.Store("bea-trucks", "trailers", null), Route.fromLink("/stores/Bea-Trucks?cat=trailers#listings"))
        assertEquals(Route.Store("bea-trucks", null, "tipper hire"), Route.fromLink("https://tyrebiter.com.au/stores/bea-trucks?q=tipper%20hire"))
        assertEquals(Route.Compare(listOf(3L, 1L)), Route.fromLink("/compare?ids=3,1,3,x"))
        // each route keeps itself through the phone turning
        for (r in listOf(Route.Stores, Route.Store("bea-trucks", "trailers", "tipper"), Route.Store("x-y-z"), Route.Compare(listOf(4L, 9L)))) assertEquals(r, Route.from(r.key))
    }
}
