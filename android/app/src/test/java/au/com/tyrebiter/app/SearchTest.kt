package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.Facets
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.SearchQuery
import au.com.tyrebiter.app.data.SearchWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import kotlinx.serialization.json.JsonArray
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
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Search, word for word with the website (tests/fixtures/words/app.json, from src/lib/search.ts and appConfig.ts): the
 * filter groups each category shows, the makes and models in their order, the counts and words, the years, and the
 * version check; and the API's own answer for a search (tests/fixtures/api/search.json). The iPhone app's tests read the
 * same cases.
 */
class SearchTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val search: SearchWords = shared.words.search
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.strings(k: String) = (this[k] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    private fun JsonObject.filters(k: String) = (this[k] as? JsonObject)?.mapValues { it.value.jsonPrimitive.content } ?: emptyMap()
    private fun JsonObject.facets(k: String): Facets? = (this[k] as? JsonObject)?.let { TyrebiterApi.json.decodeFromJsonElement(Facets.serializer(), it) }

    @Test fun theWordsAndChoicesCameAcross() {
        assertTrue(search.keys.containsAll(listOf("q", "cat", "make", "model", "sort")))
        assertEquals("Featured first", search.sorts.first().label)
        assertEquals("1000" to "$1,000", search.prices.first().let { it.value to it.label })
        assertEquals("Queensland", search.stateName("QLD"))
        assertEquals("Any make", search["anyMake"])
        assertEquals("Save this search", search.save["save"])
        assertEquals(listOf("make", "model"), search.takes("make"))
        assertEquals(listOf("max"), search.takes("max"))
        assertTrue("km" in search.categoryClears && "type" in search.categoryClears)
        assertEquals("Time for an update.", shared.words.update.title)
        assertEquals("Update Tyrebiter", shared.words.update.button)
    }

    @Test fun partsAndGearShowTheirOwnDetails() {
        assertTrue(list("partFacts").size >= 7)
        for (c in list("partFacts")) {
            val lot = c["lot"]!!.jsonObject
            val card = CardLot(1, "A part", "live", lot.str("category"), kind = lot.str("kind"), condition = lot.str("condition"), make = lot.str("make"), model = lot.str("model"))
            val want = c["out"]!!.jsonArray.map { r -> r.jsonArray.map { it.jsonPrimitive.content }.let { it[0] to it[1] } }
            assertEquals("details $c", want, Words.partFacts(card, lot.str("variant"), shared.category(card.category)!!))
        }
    }

    @Test fun eachCategoryShowsTheWebsitesFilters() {
        assertTrue(list("filterGroups").size >= 15)
        for (c in list("filterGroups")) assertEquals("groups ${c.str("cat")}", c.strings("out"), search.groups(c.str("cat")))
        // parts and gear (migration 155): the make group's name, and the searches that go with a category
        assertTrue(list("filterMakeTitle").size >= 20)
        for (c in list("filterMakeTitle")) {
            assertEquals("make title $c", c.str("out"), search.makeTitle(c.str("cat")))
            assertEquals("any make $c", c.str("any"), search.anyMake(c.str("cat")))
        }
        assertEquals("Also see", search.also)
        assertTrue(list("alsoSee").size >= 20)
        for (c in list("alsoSee")) {
            val want = c["out"]!!.jsonArray.map { it.jsonObject.str("label") to it.jsonObject.filters("f") }
            assertEquals("also see $c", want, search.alsoSee(c.filters("f")))
        }
        // the orders each category offers (sortsFor()), and "Save this category" while only a category is chosen
        assertTrue(list("sortsFor").size >= 15)
        for (c in list("sortsFor")) {
            val near = (c["near"] as? JsonPrimitive)?.booleanOrNull == true
            assertEquals("sorts ${c.str("cat")} $near", c.strings("out"), search.sorts(c.str("cat"), near).map { it.id })
        }
        for (c in list("saveLabel")) {
            val f = (c["f"] as? kotlinx.serialization.json.JsonObject).orEmpty().mapValues { (it.value as kotlinx.serialization.json.JsonPrimitive).content }
            assertEquals("save ${c["f"]}", c.str("out"), search.saveLabel(f))
        }
        // the one order sellers can pay to be higher in (migration 165), and its line over the results
        for (c in list("paidOrder")) {
            val f = (c["f"] as? kotlinx.serialization.json.JsonObject).orEmpty().mapValues { (it.value as kotlinx.serialization.json.JsonPrimitive).content }
            assertEquals("paid ${c["f"]}", (c["out"] as kotlinx.serialization.json.JsonPrimitive).content.toBoolean(), search.paidOrder(f))
        }
        assertTrue(search["paid"].isNotEmpty() && search["paidHow"].isNotEmpty())
        assertEquals("Under 1,000,000 km", search.kms("trucks").first { it.value == "1000000" }.label)
        assertEquals(search.kms, search.kms("cars"))
    }

    @Test fun makesAndModelsComeInTheWebsitesOrder() {
        assertTrue(list("filterMakes").size >= 40)
        for (c in list("filterMakes")) assertEquals("makes $c", c.strings("out"), search.makes(c.filters("f"), c.facets("facets")))
        for (c in list("filterModels")) assertEquals("models $c", c.strings("out"), search.models(c.filters("f"), c.facets("facets")))
    }

    @Test fun aStatesDistrictsAreItsCouncilAreasAToZ() {
        assertTrue(list("filterDistricts").size >= 8)
        for (c in list("filterDistricts")) assertEquals("districts $c", c.strings("out"), search.districts(c.filters("f")))
        assertEquals(78, search.districts["QLD"]?.size)
        assertEquals(listOf("Unincorporated ACT"), search.districts["ACT"])
        // the counts come with the search's facets
        val facets = TyrebiterApi.json.decodeFromString(Facets.serializer(), """{"total":3,"states":{"QLD":3},"districts":{"Toowoomba":2,"Brisbane":1}}""")
        assertEquals(mapOf("Toowoomba" to 2, "Brisbane" to 1), facets.districts)
        assertEquals("District", search["district"])
        assertEquals("All districts", search["allDistricts"])
        assertEquals(listOf("state", "district"), search.takes("state"))
    }

    @Test fun countsYearsAndWords() {
        for (c in list("filterCount")) assertEquals(c.str("out"), SearchWords.count((c["n"] as? JsonPrimitive)?.intOrNull))
        for (c in list("filterYears")) assertEquals(c.strings("out"), search.years(c.getValue("year").jsonPrimitive.content.toInt()))
        for (c in list("filterWords")) {
            val one = c.str("one")
            if (one != null) { assertEquals(c.str("anyType"), search.anyType(one)); continue }
            val n = (c["n"] as? JsonPrimitive)?.intOrNull
            assertEquals(c.str("show"), search.show(n))
            if (n != null) assertEquals(c.str("count"), search.count(n))
        }
    }

    @Test fun anOldVersionIsAskedToUpdate() {
        assertTrue(list("versionOlder").size >= 8)
        for (c in list("versionOlder")) {
            assertEquals("older(${c.str("a")}, ${c.str("b")})", (c["out"] as JsonPrimitive).booleanOrNull, AppConfig.older(c.str("a") ?: "", c.str("b") ?: ""))
        }
        val config = TyrebiterApi.json.decodeFromString(AppConfig.serializer(), """{"minVersion":{"ios":"1.2.0","android":"1.3.0"},"stores":{"ios":null,"android":"https://play.google.com/store/apps/details?id=au.com.tyrebiter.app"},"notice":null}""")
        assertEquals("1.3.0", config.minAndroid)
        assertEquals("https://play.google.com/store/apps/details?id=au.com.tyrebiter.app", config.androidStore)
        assertEquals(null, config.notice)
    }

    @Test fun aSearchIsReadAndWrittenTheWebsitesWay() {
        val f = SearchQuery.read("cat=cars&q=hilux+under+30k&make=Toyota&page=2&nope=1&max=&state=QLD&state=NSW", search.keys)
        assertEquals(mapOf("cat" to "cars", "q" to "hilux under 30k", "make" to "Toyota", "state" to "QLD"), f)
        assertEquals("q=hilux+under+30k&cat=cars&make=Toyota&state=QLD", SearchQuery.write(f, search.keys))
        assertEquals(mapOf("q" to "bull bar & nudge"), SearchQuery.read("?q=bull%20bar%20%26%20nudge", search.keys))
        assertEquals(emptyMap<String, String>(), SearchQuery.read("", search.keys))
    }

    @Test fun readsTheApisSearchAnswer() {
        val page = TyrebiterApi.json.decodeFromString(SearchPage.serializer(), File("../../tests/fixtures/api/search.json").readText())
        // "Featured" is what a seller paid for, Premium or a dealer's boost (migration 165), never the old hand-picked column
        assertTrue(page.lots.first { it.id == 10599L }.featured && !page.lots.first { it.id == 10432L }.featured)
        val boosted = TyrebiterApi.json.decodeFromString(CardLot.serializer(), """{"id": 1, "title": "Tipper", "status": "live", "package": "basic", "boosted": true, "featured": false}""")
        assertTrue(boosted.featured && boosted.plan == "basic")
        assertTrue(page.lots.isNotEmpty())
        assertEquals("cars", page.filters["cat"])
        assertEquals("40000", page.filters["max"])
        assertEquals("Cars for sale", page.heading)
        assertEquals(listOf("max" to "Under $40,000"), page.chips.map { it.value to it.label })
        val facets = page.facets!!
        assertTrue((facets.total ?: 0) > 0)
        assertTrue(facets.cats.isNotEmpty())
        assertFalse(page.hasMore)
    }
}
