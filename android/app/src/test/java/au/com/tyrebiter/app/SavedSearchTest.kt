package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.SavedSearch
import au.com.tyrebiter.app.data.SavedSeen
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.SearchQuery
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.parseSavedSearches
import au.com.tyrebiter.app.data.savedSearchSeen
import au.com.tyrebiter.app.data.savedSearches
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Saved searches that say how many listings are new (migration 153; register section 102): the API's answers as they're
 * saved, the counts, lines and order the website has (tests/fixtures/words/app.json's savedCounts, savedNew, savedFirst
 * and savedParams cases), what opens one, and the calls. The iPhone app's SavedSearchTests reads the same.
 */
class SavedSearchTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val words = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words
    private val w = words.saved
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()

    @Test fun theCountsAndLinesAreTheWebsites() {
        assertEquals(99 to 6, w.limits.most to w.limits.home)
        assertEquals(8, list("savedCounts").size)
        for (c in list("savedCounts")) {
            val n = (c["n"] as? JsonPrimitive)?.intOrNull
            assertEquals("$c", c.str("count"), w.count(n))
            assertEquals("$c", c.str("line"), w.line(n))
        }
        // the listing's new, never what's for sale
        assertEquals(listOf("New listing", "Your saved searches", "Your saved search."), listOf(w["tag"], w["title"], w["results"]))
    }

    @Test fun whatsNewIsWhatWentLiveSinceTheyLooked() {
        assertEquals(8, list("savedNew").size)
        for (c in list("savedNew")) assertEquals("$c", c.getValue("out").jsonPrimitive.booleanOrNull, SavedSearch.isNew(c.str("published"), c.str("since")))
    }

    @Test fun thoseWithSomethingNewComeFirst() {
        assertEquals(6, list("savedFirst").size)
        for (c in list("savedFirst")) {
            val all = c.getValue("counts").jsonArray.mapIndexed { i, n -> SavedSearch("$i", "", newCount = n.jsonPrimitive.intOrNull) }
            assertEquals("$c", c.getValue("out").jsonArray.map { it.jsonPrimitive.content }, w.first(all).map { it.id })
        }
    }

    @Test fun oneOpensAsTheWebsiteOpensIt() {
        assertEquals(5, list("savedParams").size)
        for (c in list("savedParams")) {
            val s = TyrebiterApi.json.decodeFromJsonElement(SavedSearch.serializer(), c)
            val out = c.getValue("out").jsonObject.mapValues { it.value.jsonPrimitive.content }
            assertTrue(out.isNotEmpty())
            assertEquals("$c", out, SearchQuery.read(s.openQuery, out.keys.toList()))
            assertEquals("$c", out.size, s.openQuery.split('&').size)
            // which one it is, read back from the query; the search itself never carries it
            assertEquals(s.id, SavedSearch.idIn(s.openQuery))
            assertFalse(SearchQuery.write(SearchQuery.read(s.openQuery, words.search.keys), words.search.keys).contains("saved"))
        }
        assertNull(SavedSearch.idIn("cat=cars&saved=everything"))
        assertNull(SavedSearch.idIn("cat=cars"))
    }

    @Test fun theApisAnswersReadAsTheySayThem() {
        val items = parseSavedSearches(fixture("saved-searches.json"))
        assertEquals(listOf(0, 0, 0, 5, 0, 5, 2), items.map { it.newCount })
        assertEquals("Toyota HiLux" to "cat=cars&make=Toyota&model=HiLux", items.last().label to items.last().queryString)
        assertEquals(
            mapOf("near" to "Toowoomba, QLD 4350", "within" to "100", "pickup" to "1", "sort" to "newest", "saved" to items[3].id),
            SearchQuery.read(items[3].openQuery, listOf("near", "within", "pickup", "sort", "saved")),
        )
        assertEquals(
            listOf("Within 100 km of Toowoomba, QLD 4350 · Pick-up available", "Cars · Under $30,000 · QLD", "Toyota HiLux", "Horse floats", "Caravans & motorhomes · Sleeps 4+", "Motorbikes · LAMS approved"),
            w.first(items).map { it.label },
        )
        // the watchlist's say the same
        assertEquals(listOf(3), TyrebiterApi.parseWatchlist(fixture("watchlist.json")).searches.map { it.newCount })
        // when a listing went live is on its card
        val page = TyrebiterApi.json.decodeFromString(SearchPage.serializer(), fixture("search.json"))
        page.lots.forEach { assertNotNull(Words.instant(it.publishedAt)) }
    }

    @Test fun anAlertAboutNewMatchesOpensThem() {
        assertEquals(Route.SavedSearches, Route.fromLink("/watchlist#searches"))
        assertEquals(Route.SavedSearches, Route.fromLink("https://tyrebiter.com.au/watchlist#searches"))
        assertEquals(Route.Watchlists, Route.fromLink("/watchlist"))
        assertEquals(Route.Watchlists, Route.fromLink("/watchlist#sellers"))
        assertEquals(Tab.Watchlists, Route.SavedSearches.home)
        assertEquals(Route.SavedSearches, Route.from(Route.SavedSearches.key))
    }

    @Test fun theCalls() = runBlocking {
        val id = "5a7ed5ea-0000-4000-8000-000000000001"
        val fake = FakeApi { r ->
            200 to if (r.method == "GET") """{"items":[{"id":"$id","label":"Toyota HiLux","query":{"cat":"cars"},"new_count":null}]}"""
            else """{"ok":true,"id":"$id","label":"Toyota HiLux","since":"2026-12-26T06:40:58.835703+10:00","new_count":2}"""
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        val mine = api.savedSearches()
        val look = api.savedSearchSeen(id)
        assertEquals(listOf("Toyota HiLux"), mine.map { it.label })
        assertNull(mine[0].newCount)
        assertEquals(SavedSeen(id, "2026-12-26T06:40:58.835703+10:00", 2), look)
        assertEquals(listOf("GET" to "/api/saved-searches", "POST" to "/api/saved-searches/$id/seen"), fake.requests.map { it.method to it.path })
        assertTrue(fake.requests.all { it.token == "a1" })
    }
}
