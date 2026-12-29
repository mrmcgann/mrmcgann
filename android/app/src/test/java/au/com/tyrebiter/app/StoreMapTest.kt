package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StoreMap
import au.com.tyrebiter.app.data.StorePage
import au.com.tyrebiter.app.data.StorePin
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Locale

/**
 * A business's pin on the map (migration 166), word for word with the website (tests/fixtures/words/app.json, from
 * src/lib/storeMap.ts), and as a store's page and one of its listings carry it (tests/fixtures/api). The iPhone app's tests
 * read the same cases.
 */
class StoreMapTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words = shared.words.map
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun itsWordsAndWhereAListingIs() {
        assertEquals(listOf("Where to find us.", "Get directions", "© OpenStreetMap", "https://www.openstreetmap.org/copyright"), listOf(words["title"], words["directions"], words["credit"], words["creditHref"]))
        assertTrue(words.start == 1 && words.steps.size == 4 && words.width == 720 && words.height == 400)
        assertEquals("Map with a pin on Westside Trucks", words.alt("Westside Trucks"))
        val all = cases.getValue("elsewhereLine").jsonArray.map { it.jsonObject }
        assertEquals(14, all.size)
        all.forEach { c ->
            val listing = c.getValue("listing").jsonObject
            val pin = c.getValue("pin").jsonObject
            assertEquals("$c", c.str("out"), words.elsewhere(listing.str("suburb"), listing.str("state"), StorePin(suburb = pin.str("suburb"), state = pin.str("state"))))
        }
        // a pin that came without its address says so rather than nothing
        assertEquals("This listing is in Yatala, QLD, not at this address. Ask them where you can see it.", words.elsewhere("Yatala", "QLD", null))
    }

    @Test fun aPinAndDirectionsToIt() {
        val all = cases.getValue("pinText").jsonArray.map { it.jsonObject }
        assertEquals(4, all.size)
        val own = Locale.getDefault()
        try {
            // a phone set to a language that writes its decimals with a comma never writes a pin with one
            Locale.setDefault(Locale.GERMANY)
            all.forEach { c ->
                val map = StoreMap(c.getValue("lat").jsonPrimitive.double, c.getValue("lng").jsonPrimitive.double)
                assertEquals("$c", c.str("out"), map.pin)
                assertEquals("$c", c.str("directions"), map.directions)
            }
        } finally {
            Locale.setDefault(own)
        }
    }

    /** The API's own answers: a store's page, and one of its listings kept somewhere else. */
    @Test fun aStoreAndItsListingSayWhereItIs() {
        val map = TyrebiterApi.json.decodeFromString(StorePage.serializer(), fixture("store.json")).store.map!!
        assertTrue(map.pin == "-27.59432,152.92817" && map.steps.size == words.steps.size)
        assertEquals("/api/stores/westside-trucks/map/4b1f0c7de29a-1-light.webp", map.steps[1].picture(night = false))
        assertEquals("/api/stores/westside-trucks/map/4b1f0c7de29a-1-dark.webp", map.steps[1].picture(night = true))
        assertEquals("/a.webp", StoreMap.Step("/a.webp").picture(night = true))

        val listing = TyrebiterApi.parseListing(fixture("lot-branded.json")).bundle
        val store = listing.seller!!.store!!
        assertTrue(store.pin!!.address == "28 Example Road, Wacol QLD 4076" && store.map == map)
        assertEquals(
            "This listing is in Fortitude Valley, QLD, not at this address. Ask them where you can see it.",
            words.elsewhere(listing.lot.suburb, listing.lot.state, store.pin),
        )
        // one that hasn't put its pin on
        assertNull(TyrebiterApi.parseListing(fixture("lot-dealer.json")).bundle.seller!!.store!!.map)
    }
}
