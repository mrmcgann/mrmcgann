package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Spin
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 360° spins (migration 88): the viewer's sums held to the website's (app.json's spinStep, spinFrame and spinAngle cases),
 * its words, and a listing with a spin as the API sends it (lot-spin.json). The iPhone app's tests read the same cases.
 */
class SpinTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())

    @Test fun theViewersSumsAreTheWebsites() {
        assertEquals(7, list("spinStep").size)
        for (c in list("spinStep")) assertEquals("$c", c.num("out"), Spin.step(c.num("width"), c.num("count").toInt()), 1e-9)
        assertEquals(12, list("spinFrame").size)
        for (c in list("spinFrame")) {
            assertEquals("$c", c.num("out").toInt(), Spin.frame(c.num("start").toInt(), c.num("dx"), c.num("step"), c.num("count").toInt(), c.bool("reverse")))
        }
        assertEquals(7, list("spinAngle").size)
        for (c in list("spinAngle")) assertEquals("$c", c.num("out").toInt(), Spin.angle(c.num("frame").toInt(), c.num("count").toInt()))
    }

    @Test fun theWordsAreTheWebsites() {
        val w = shared.words
        assertEquals("360°", w.spin("tag"))
        assertEquals("360° spin of the 2019 Toyota HiLux SR5", w.spin("label", mapOf("title" to "2019 Toyota HiLux SR5")))
        assertEquals("Loading the spin… 45%", w.spin("loading", mapOf("pct" to "45")))
        assertEquals("90° round", w.spin("angle", mapOf("deg" to "90")))
        assertTrue(listOf("hint", "open", "play", "stop", "thumb", "failed", "again").all { w.spin(it).isNotEmpty() })
    }

    @Test fun aListingWithASpin() {
        val l = TyrebiterApi.parseListing(fixture("lot-spin.json"))
        val spin = l.bundle.spin!!
        assertTrue(spin.frames == 36 && spin.urls.size == 36 && spin.width == 1280 && spin.height == 720 && !spin.reverse)
        assertTrue(spin.urls.first().endsWith("/00.jpg") && spin.urls.last().endsWith("/35.jpg"))
        assertTrue(l.bundle.lot.spin && l.bundle.more.first().spin && l.bundle.more.drop(1).none { it.spin })
        // a listing without one, and a spin with no pictures
        val plain = TyrebiterApi.parseListing(fixture("lot-branded.json"))
        assertTrue(plain.bundle.spin == null && !plain.bundle.lot.spin)
        val empty = TyrebiterApi.parseListing("""{"lot":{"id":1,"title":"x","status":"live","spin":true},"spin":{"frames":0,"urls":[]}}""")
        assertNull(empty.bundle.spin)
        assertTrue(empty.bundle.lot.spin)
    }
}
