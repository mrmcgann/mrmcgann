package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.PhotoSizes
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.ui.SizedPhotoMapper
import coil3.size.Dimension
import coil3.size.Size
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
 * Photos at the size they're shown (src/lib/photoSizes.ts; Fastly's Image Optimizer): the width that covers a space and the
 * address asked for, held to the website's answers (app.json's photoPixels and sizedPhoto cases), and the image loader's
 * mapper asking for each picture at the size Coil measured. The iPhone kit's PhotoSizeTests read the same cases.
 */
class PhotoSizeTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private val photos = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).photos!!

    @Test
    fun theWidthThatCoversASpace() {
        assertTrue(list("photoPixels").size >= 8)
        for (c in list("photoPixels")) assertEquals("$c", c.num("out").toInt(), PhotoSizes.pixels(c.num("width"), c.num("height")))
    }

    @Test
    fun theAddressAskedForIsTheWebsites() {
        assertEquals(listOf(160, 320, 480, 640, 960, 1280, 1920), photos.widths)
        assertTrue(list("sizedPhoto").size >= 16)
        for (c in list("sizedPhoto")) assertEquals("$c", c.str("out"), photos.sized(c.str("url"), c.num("pixels")))
        val url = "https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg"
        // a card's photo 1080 x 810 pixels on a phone: the 1280-wide photo
        assertEquals("$url?width=1280", photos.sized(url, 1080.0, 810.0))
        // a square space taller than a 4:3 photo needs it wider than the space
        assertEquals("$url?width=480", photos.sized(url, 300.0, 300.0))
        assertNull(photos.sized(null, 300.0))
    }

    @Test
    fun theImageLoaderAsksForTheSizeCoilMeasured() {
        val url = "https://tyrebiter.com.au/media/lot-photos/12/f4a0.jpg"
        val mapper = SizedPhotoMapper(photos)
        assertEquals("$url?width=1280", mapper.address(url, Size(1080, 810)))
        // a row of fixed height and any width: asked for by its height
        assertEquals("$url?width=320", mapper.address(url, Size(Dimension.Undefined, Dimension(200))))
        // nothing measured, or not ours: as it is
        assertEquals(url, mapper.address(url, Size.ORIGINAL))
        assertEquals("https://example.com/a.jpg", mapper.address("https://example.com/a.jpg", Size(1080, 810)))
        // a 360° spin's picture is drawn at its own size
        val spin = "https://tyrebiter.com.au/media/lot-photos/spins/7c4e/00.jpg"
        assertEquals(spin, mapper.address(spin, Size(1080, 810)))
    }
}
