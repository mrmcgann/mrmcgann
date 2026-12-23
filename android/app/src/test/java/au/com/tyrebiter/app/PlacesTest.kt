package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.NearWords
import au.com.tyrebiter.app.data.Place
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.nearestPlace
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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
 * Searching near a place (migration 123), word for word with the website (tests/fixtures/words/app.json, from
 * src/lib/places.ts): the search's place in words, what a suggestion says, how far a listing is on its card, and
 * "Nearest first" only while a search is near a place. The iPhone app's tests read the same cases.
 */
class PlacesTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val near: NearWords = shared.words.search.near
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theWordsCameAcross() {
        assertEquals(listOf("10", "25", "50", "100", "250", "500"), near.within.map { it.value })
        assertEquals("Within 10 km", near.within.first().label)
        assertEquals("50", near.defaultWithin)
        assertEquals("near", near.sort)
        assertEquals("Near a suburb or postcode", near["title"])
        assertEquals("Suburb or postcode", near["placeholder"])
        assertEquals("Search everywhere", near["clear"])
        assertEquals("50", near.within("75"))
        assertEquals("250", near.within("250"))
        assertEquals("50", near.within(null))
    }

    @Test fun theLinesAreTheWebsites() {
        assertTrue(list("nearLine").size >= 4)
        for (c in list("nearLine")) assertEquals("near $c", c.str("out"), near.line(c.str("near") ?: "", c.str("within")))
        for (c in list("placeLine")) {
            val p = TyrebiterApi.json.decodeFromJsonElement(Place.serializer(), c.getValue("p"))
            assertEquals("place $c", c.str("out"), near.line(p))
        }
        assertTrue(list("distanceLine").size >= 10)
        for (c in list("distanceLine")) assertEquals("distance $c", c.str("out"), near.distance((c["km"] as? JsonPrimitive)?.doubleOrNull))
        // "Nearest first" only with a place to be near
        val search = shared.words.search
        assertFalse(search.sorts("cars").any { it.id == "near" })
        assertEquals("near" to "Nearest first", search.sorts("cars", true).last().let { it.id to it.label })
    }

    @Test fun placesAndCardsReadAsTheAPIWritesThem() {
        val places = TyrebiterApi.json.decodeFromString(ListSerializer(Place.serializer()), """
            [{"name": null, "label": "4350", "state": "QLD", "postcode": "4350"}, {"name": "Toowoomba", "label": "Toowoomba, QLD 4350", "state": "QLD", "postcode": "4350"}]
        """.trimIndent())
        assertEquals(listOf("4350", "Toowoomba, QLD 4350"), places.map { it.label })
        assertNull(places[0].name)
        assertEquals("Toowoomba", places[1].name)
        val card = TyrebiterApi.json.decodeFromString(CardLot.serializer(), """{"id": 1, "title": "Ute", "status": "live", "suburb": "Highfields", "state": "QLD", "distance": 11}""")
        assertEquals(11.0, card.distance!!, 0.0)
        assertEquals("11 km away", near.distance(card.distance))
        assertNull(TyrebiterApi.json.decodeFromString(CardLot.serializer(), """{"id": 1, "title": "Ute", "status": "live"}""").distance)
    }

    /** Pick-up near me (migration 125): its words, the point rounded as the website rounds it, and the suburb asked for. */
    @Test fun pickUpNearMe() = runBlocking {
        assertEquals("Pick-up near me", near.me("button"))
        assertTrue(near.me("note").contains("We don't keep it"))
        assertEquals("Pick-up available", shared.words.search["pickup"])
        assertTrue(shared.words.search.keys.contains("pickup"))
        assertTrue(list("nearMeRound").size >= 10)
        for (c in list("nearMeRound")) {
            assertEquals("round $c", (c["out"] as JsonPrimitive).doubleOrNull!!, NearWords.round((c["x"] as JsonPrimitive).doubleOrNull!!), 0.0)
        }
        assertTrue(NearWords.round(Double.NaN).isNaN())

        // sent rounded, with nobody's name on it; the suburb as a search near it writes it
        val fake = FakeApi { r ->
            if (r.path == "/api/places/nearest" && r.body?.replace(" ", "") == """{"lat":-27.46,"lng":153.04}""")
                200 to """{"name": "Fortitude Valley", "label": "Fortitude Valley, QLD 4006", "state": "QLD", "postcode": "4006"}"""
            else 404 to """{"error": "We couldn't find a suburb near you. Pick-up near me works in Australia, so type a suburb or postcode instead."}"""
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        val place = api.nearestPlace(-27.457612, 153.0379)
        assertEquals("Fortitude Valley, QLD 4006", place.label)
        assertEquals("Fortitude Valley", place.name)
        assertEquals("POST", fake.requests.first().method)
        assertNull(fake.requests.first().token)
        val f = failure { api.nearestPlace(14.5995, 120.9842) }
        assertEquals(404, f.status)
        assertTrue(f.message.startsWith("We couldn't find a suburb near you."))
    }
}
