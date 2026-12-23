package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.VideoWords
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A listing's YouTube video (migration 124): a link read as the website reads it (app.json's youtubeId cases), its words,
 * who can add one, and a listing with one as the API sends it (lot-video.json). The iPhone app's tests read the same.
 */
class VideoTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())

    @Test fun aLinkIsReadAsTheWebsiteReadsIt() {
        val v = shared.words.video
        assertTrue(list("youtubeId").size >= 19)
        for (c in list("youtubeId")) {
            val id = v.id(c.str("text"))
            assertEquals("$c", c.str("out"), id)
            if (id != null) assertEquals("$c", c.str("watch"), VideoWords.watch(id))
        }
    }

    @Test fun theWordsAreTheWebsites() {
        val v = shared.words.video
        assertEquals("Video", v["title"])
        assertEquals("Add video", v["add"])
        assertEquals("A listing can have 10 photos and videos in all: remove a photo to add a video.", v.noRoom(10))
        assertEquals("Play the video of the 2019 Toyota HiLux SR5", v.playLabel("2019 Toyota HiLux SR5"))
        assertTrue(v["hint"].contains("Public or Unlisted") && v["from"].contains("press Play") && v["app"].isNotEmpty())
        // anything but a part, and a part from a business with a store
        assertTrue(VideoWords.open(parts = false, store = false) && VideoWords.open(parts = true, store = true))
        assertFalse(VideoWords.open(parts = true, store = false))
    }

    @Test fun aListingWithAVideo() {
        val l = TyrebiterApi.parseListing(fixture("lot-video.json"))
        assertEquals("Tyreb1terVd", l.video)
        assertTrue(l.bundle.spin != null)
        assertNull(TyrebiterApi.parseListing(fixture("lot-spin.json")).video)
        // only as YouTube's ids are written
        assertNull(TyrebiterApi.parseListing("""{"lot":{"id":1,"title":"x","status":"live","youtube":"https://example.com"}}""").video)
        assertNull(VideoWords.checked("short"))
    }
}
