package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CarRatings
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StarLine
import au.com.tyrebiter.app.data.TyrebiterApi
import java.io.File
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Safety and fuel ratings on a car's listing (migration 158): the lines word for word with the website's
 * (tests/fixtures/words/app.json's "carRatings" and "safetyCell"), and the API's answer that carries them. The iPhone app's
 * CarRatingsTests read the same.
 */
class CarRatingsTest {
    private val json = TyrebiterApi.json
    private val w = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words.carRatings
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.here() = this?.takeIf { it !is JsonNull }
    private fun JsonElement?.str() = (here() as? JsonPrimitive)?.contentOrNull
    private fun JsonElement?.int() = (here() as? JsonPrimitive)?.intOrNull

    @Test fun whatAListingSays() {
        val all = list("carRatings")
        assertTrue(all.size >= 20)
        for (c in all) {
            val mine = w.view(c["r"].here()?.let { json.decodeFromJsonElement(CarRatings.serializer(), it) })
            val want = c["view"].here()?.jsonObject
            if (want == null) { assertNull("$c", mine); continue }
            assertEquals(want["title"].str(), mine!!.title)
            val s = want["safety"].here()?.jsonObject
            if (s == null) assertNull("$c", mine.safety) else {
                val got = mine.safety!!
                assertEquals(listOf("of", "lead", "pick", "foot", "link", "href").map { s[it].str() }, listOf(got.of, got.lead, got.pick, got.foot, got.link, got.href))
                assertEquals(s["lines"]!!.jsonArray.map { l -> StarLine(l.jsonObject["stars"].int()!!, l.jsonObject["line"].str()!!) }, got.lines)
            }
            val f = want["fuel"].here()?.jsonObject
            if (f == null) assertNull("$c", mine.fuel) else {
                assertEquals(f["lines"]!!.jsonArray.map { it.str() }, mine.fuel!!.lines)
                assertEquals(f["foot"].str(), mine.fuel!!.foot)
            }
        }
        assertTrue(w.helpAnchor.startsWith("h-") && w["about"].endsWith("›"))
    }

    @Test fun sideBySide() {
        val all = list("safetyCell")
        assertTrue(all.size >= 5)
        for (c in all) assertEquals(c["out"].str(), w.cell(c["safety"].int(), c["safety_top"].int()))
    }

    @Test fun aListingCarriesThem() {
        val v = w.view(TyrebiterApi.parseListing(fixture("lot-rated.json")).bundle.ratings)!!
        assertEquals("Safety and fuel", v.title)
        assertEquals("Toyota Corolla, 2007 to 2013", v.safety!!.of)
        assertEquals(listOf(2, 3, 3), v.safety!!.lines.map { it.stars })
        assertEquals("7.3 to 7.7 litres every 100 km", v.fuel!!.lines.first())
        // nothing on anything else
        assertNull(TyrebiterApi.parseListing(fixture("lot-buynow.json")).bundle.ratings)
    }
}
