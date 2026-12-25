package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Inside
import au.com.tyrebiter.app.data.InsideLook
import au.com.tyrebiter.app.data.InsideRules
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 360° spins of the inside (migration 136): the viewer's sums held to the website's (app.json's insideStart, insideDrag,
 * insideZoom, insideTurn, insideAngle, insideFacing, insideFacingLine and insideFocal cases), its words, and a listing
 * whose spin has an inside as the API sends it (lot-inside.json). The iPhone app's tests read the same cases.
 */
class InsideTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun JsonObject.obj(k: String) = this.getValue(k).jsonObject
    private fun JsonObject.look() = InsideLook(num("yaw"), num("pitch"), num("fov"))
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())

    /** The same to within a hair (a sum's last digit can differ between JavaScript's and Kotlin's sines and tangents). */
    private fun near(c: JsonObject, got: InsideLook) {
        val want = c.obj("out").look()
        assertEquals("$c yaw", want.yaw, got.yaw, 1e-9)
        assertEquals("$c pitch", want.pitch, got.pitch, 1e-9)
        assertEquals("$c fov", want.fov, got.fov, 1e-9)
    }

    @Test fun theViewersSumsAreTheWebsites() {
        val rules = shared.words.insides
        assertEquals(InsideRules(), rules)
        assertEquals(6, list("insideStart").size)
        for (c in list("insideStart")) near(c, Inside.start(c.num("heading"), rules))
        assertEquals(5, list("insideDrag").size)
        for (c in list("insideDrag")) near(c, Inside.drag(c.obj("from").look(), c.num("dx"), c.num("dy"), c.num("width"), c.num("height"), rules))
        assertEquals(4, list("insideZoom").size)
        for (c in list("insideZoom")) near(c, Inside.zoom(c.obj("from").look(), c.num("factor"), rules))
        assertEquals(3, list("insideTurn").size)
        for (c in list("insideTurn")) near(c, Inside.turn(c.obj("from").look(), c.num("yaw"), c.num("pitch"), rules))
        assertEquals(7, list("insideAngle").size)
        for (c in list("insideAngle")) assertEquals("$c", c.num("out").toInt(), Inside.angle(c.num("yaw")))
        assertEquals(5, list("insideFacing").size)
        for (c in list("insideFacing")) assertEquals("$c", c.num("out").toInt(), Inside.facing(c.num("yaw"), c.num("heading")))
        assertEquals(5, list("insideFocal").size)
        for (c in list("insideFocal")) {
            val (x, y) = Inside.focal(c.num("fov"), c.num("width"), c.num("height"))
            assertEquals("$c x", c.obj("out").num("x"), x, 1e-12)
            assertEquals("$c y", c.obj("out").num("y"), y, 1e-12)
        }
    }

    @Test fun whereItsFacingInTheWebsitesWords() {
        val words = shared.words
        assertEquals(9, list("insideFacingLine").size)
        for (c in list("insideFacingLine")) assertEquals("$c", (c["out"] as JsonPrimitive).contentOrNull, Inside.facingLine(c.num("facing"), words))
        assertEquals("360° view of the inside of the 2018 Toyota HiLux SR5 dual cab", words.spin("insideLabel", mapOf("title" to "2018 Toyota HiLux SR5 dual cab")))
        assertEquals(listOf("Outside", "Inside", "360° inside"), listOf(words.spin("outside"), words.spin("inside"), words.spin("insideTag")))
        assertTrue(listOf("insideHint", "zoomIn", "lookRound", "flat").all { words.spin(it).isNotBlank() })
    }

    @Test fun aListingWhoseSpinHasAnInside() {
        val inside = TyrebiterApi.parseListing(fixture("lot-inside.json")).bundle.spin?.inside
        assertEquals(90, inside?.heading)
        assertTrue(inside?.url.orEmpty().endsWith("/lot-photos/insides/7c4e2a91-3b6d-4f08-a5c2-9e1d0b8f6a34/large.jpg"))
        assertTrue(inside?.small.orEmpty().endsWith("/small.jpg"))
        // a spin without one has none
        assertNull(TyrebiterApi.parseListing(fixture("lot-spin.json")).bundle.spin?.inside)
    }
}
