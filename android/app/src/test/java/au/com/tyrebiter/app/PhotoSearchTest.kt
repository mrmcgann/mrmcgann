package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.PhotoFound
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.ui.Route
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Search by photo (register section 82): the words the camera's panel and the results show (the website's, through
 * shared.json), what the API answers, and the app config saying it's set up. The iPhone app's PhotoSearchTests are the
 * same.
 */
class PhotoSearchTest {
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())

    @Test fun thePanelsWordsAreTheWebsites() {
        val w = shared.words.photo
        assertEquals(1568, w.limits.side)
        assertEquals("Search with a photo.", w["title"])
        assertEquals("Take a photo", w["take"])
        assertEquals("Choose a photo", w["choose"])
        assertTrue(w["privacy"].startsWith("Your photo goes to Anthropic’s Claude"))
        assertEquals("From your photo:", w["from"])
        assertTrue(w.said["notFound"]!!.startsWith("We couldn’t tell what’s in that photo."))
    }

    @Test fun theAnswerIsASearchToOpen() {
        val json = """{"ok":true,"f":{"cat":"cars","make":"Toyota","type":"ute"},"href":"/auctions?cat=cars&type=ute&make=Toyota","parts":["Toyota","Ute"],"heading":"Toyota for sale","total":4,"widened":"Nothing’s listed that matches all of that right now, so we’ve searched for Toyota, Ute instead."}"""
        val found = TyrebiterApi.json.decodeFromString(PhotoFound.serializer(), json)
        assertEquals("cat=cars&type=ute&make=Toyota", found.query)
        assertEquals("Toyota, Ute", found.line)
        assertEquals(4, found.total)
        assertTrue(found.widened!!.endsWith("instead."))
        // its link opens the results here, with the same query the results screen compares
        val route = Route.fromLink(found.href) as Route.Results
        assertEquals(found.query, route.query)
        val plain = TyrebiterApi.json.decodeFromString(PhotoFound.serializer(), """{"f":{"cat":"boats"},"href":"/auctions?cat=boats","parts":["Boats & marine"],"heading":"Boats & marine for sale","total":2,"widened":null}""")
        assertNull(plain.widened)
        assertEquals("cat=boats", plain.query)
    }

    @Test fun theAppConfigSaysWhetherItsSetUp() {
        val on = TyrebiterApi.json.decodeFromString(AppConfig.serializer(), """{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{},"photoSearch":true}""")
        assertTrue(on.photoSearch)
        val off = TyrebiterApi.json.decodeFromString(AppConfig.serializer(), """{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{}}""")
        assertFalse(off.photoSearch)
    }
}
