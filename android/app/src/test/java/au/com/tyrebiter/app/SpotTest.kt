package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Inside
import au.com.tyrebiter.app.data.InsideLook
import au.com.tyrebiter.app.data.ListingSpot
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpotPoint
import au.com.tyrebiter.app.data.Spots
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Hotspots on 360° spins (migration 144): the sums held to the website's (app.json's spotOffset, spotAt and insideProject
 * cases), their words, and a listing whose spin and inside have hotspots as the API sends them (lot-spots.json). The
 * iPhone app's tests read the same cases.
 */
class SpotTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())

    @Test fun theSumsAreTheWebsites() {
        assertEquals(8, list("spotOffset").size)
        for (c in list("spotOffset")) assertEquals("$c", c.num("out").toInt(), Spots.offset(c.num("from").toInt(), c.num("at").toInt(), c.num("frames").toInt()))
        assertEquals(12, list("spotAt").size)
        for (c in list("spotAt")) {
            val track = c.getValue("track").jsonArray.map { it.jsonObject }.map { SpotPoint(it.num("d").toInt(), it.num("x"), it.num("y")) }
            val frame = (c["frame"] as? JsonPrimitive)?.doubleOrNull?.toInt()
            val got = Spots.at(frame, track, c.num("at").toInt(), c.num("frames").toInt())
            val out = c["out"]
            if (out == null || out is JsonNull) assertNull("$c", got)
            else {
                assertEquals("$c x", out.jsonObject.num("x"), got!!.first, 0.0)
                assertEquals("$c y", out.jsonObject.num("y"), got.second, 0.0)
            }
        }
        assertEquals(8, list("insideProject").size)
        for (c in list("insideProject")) {
            val l = c.getValue("look").jsonObject
            val got = Inside.project(c.num("yaw"), c.num("pitch"), InsideLook(l.num("yaw"), l.num("pitch"), l.num("fov")), c.num("width"), c.num("height"))
            val out = c["out"]
            if (out == null || out is JsonNull) assertNull("$c", got)
            else {
                // a sum's last digit can differ between JavaScript's and Kotlin's sines: to the hundredth it's kept at
                assertEquals("$c x", out.jsonObject.num("x"), got!!.first, 0.011)
                assertEquals("$c y", out.jsonObject.num("y"), got.second, 0.011)
            }
        }
    }

    @Test fun theirWordsAreTheWebsites() {
        val words = shared.words.spots
        assertEquals(listOf("feature", "damage"), words.kinds.map { it.key })
        assertEquals(listOf("blue", "urgent"), words.kinds.map { it.colour })
        assertEquals("Wear or damage", words.name("damage"))
        assertEquals("Feature: Tow bar", words.dot(ListingSpot(id = 1, kind = "feature", label = "Tow bar")))
        assertEquals("1 hotspot", words.count(1))
        assertEquals("3 hotspots", words.count(3))
        assertEquals("Hide hotspots", words.word("hide"))
        assertEquals("A photo of the hotspot: Tow bar", words.word("photo", mapOf("label" to "Tow bar")))
        assertEquals("Play the video of the hotspot: Tow bar", words.video(ListingSpot(id = 1, kind = "feature", label = "Tow bar")))
    }

    @Test fun aListingWhoseSpinAndInsideHaveHotspots() {
        val spin = TyrebiterApi.parseListing(fixture("lot-spots.json")).bundle.spin!!
        assertEquals(listOf(41, 42), spin.spots.map { it.id })
        val tow = spin.spots[0]
        assertEquals("Tow bar and wiring", tow.label)
        assertEquals(18, tow.frame)
        assertEquals(3, tow.track.size)
        assertTrue(!tow.isDamage && tow.photo!!.endsWith(".jpg"))
        assertTrue(spin.spots[1].isDamage && spin.spots[1].note == null && spin.spots[1].photo == null)
        // the tow bar's YouTube video, by its id (opened in YouTube); the scratch has none, nor one that isn't an id
        assertEquals("M7lc1UVf-VE", tow.youtube)
        assertNull(spin.spots[1].youtube)
        assertNull(tow.copy(video = "https://youtu.be/M7lc1UVf-VE").youtube)
        // on the picture it's placed on, and a picture on, halfway to the next place
        assertEquals(0.5 to 0.62, Spots.at(tow, 18, spin.frames))
        assertEquals(0.5144 to 0.6167, Spots.at(tow, 19, spin.frames))
        assertNull(Spots.at(tow, 21, spin.frames))
        val inside = spin.inside!!
        assertEquals(1, inside.spots.size)
        assertEquals(332.5, inside.spots[0].yaw!!, 0.0)
        assertEquals(-24.5, inside.spots[0].pitch!!, 0.0)
        // the blurred pictures are the spin's
        assertTrue(spin.urls.first().contains("8d3e1f20-6b4a-4c9d-b2e7-5a1c0f9e8d36"))
        // a spin without any has none
        assertTrue(TyrebiterApi.parseListing(fixture("lot-inside.json")).bundle.spin!!.spots.isEmpty())
    }
}
