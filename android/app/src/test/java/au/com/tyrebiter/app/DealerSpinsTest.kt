package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DealerInside
import au.com.tyrebiter.app.data.DealerSpin
import au.com.tyrebiter.app.data.DealerSpins
import au.com.tyrebiter.app.data.Inside
import au.com.tyrebiter.app.data.InsideLook
import au.com.tyrebiter.app.data.InsideMaking
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpinListing
import au.com.tyrebiter.app.data.SpotDraft
import au.com.tyrebiter.app.data.SpotLimits
import au.com.tyrebiter.app.data.SpotPoint
import au.com.tyrebiter.app.data.SpotsPage
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.aim
import au.com.tyrebiter.app.data.blurNewSpins
import au.com.tyrebiter.app.data.blurSpin
import au.com.tyrebiter.app.data.dealerSpins
import au.com.tyrebiter.app.data.dealerSpots
import au.com.tyrebiter.app.data.removeInside
import au.com.tyrebiter.app.data.removeSpin
import au.com.tyrebiter.app.data.removeSpot
import au.com.tyrebiter.app.data.saveSpot
import au.com.tyrebiter.app.data.sendInside
import au.com.tyrebiter.app.data.sendSpin
import au.com.tyrebiter.app.data.turnInside
import au.com.tyrebiter.app.data.turnSpin
import au.com.tyrebiter.app.data.unblurSpin
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * A business's 360° spins in the app (build 17): the page and a listing's hotspots as the API sends them
 * (dealer-spins.json, dealer-spots.json), what's said of each and where a hotspot's placed word for word and number for number
 * with the website's (app.json's spinLine, insideLine, spotsLine, stockProblem, spinMatches, spotPlace, insideAim,
 * panoramaProblem and spotProblem cases), and the calls. The iPhone app's tests are the same.
 */
class DealerSpinsTest {
    @get:Rule val folder = TemporaryFolder()
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun JsonObject.yes(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false
    private fun JsonObject.track(k: String) = getValue(k).jsonArray.map { it.jsonObject }.map { SpotPoint(it.num("d").toInt(), it.num("x"), it.num("y")) }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val w = shared.words.spinMake

    @Test fun whatsSaidOfEachIsTheWebsites() {
        assertEquals(6, list("spinLine").size)
        for (c in list("spinLine")) assertEquals(c.text("out"), w.line(DealerSpin(frames = c.num("frames").toInt(), source = c.text("source")!!, madeAt = c.text("made_at")!!, by = c.text("by"))))
        assertEquals(2, list("insideLine").size)
        for (c in list("insideLine")) assertEquals(c.text("out"), w.line(DealerInside(madeAt = c.text("made_at")!!, by = c.text("by"))))
        assertEquals(4, list("spotsLine").size)
        for (c in list("spotsLine")) assertEquals(c.text("out"), w.line(SpinListing.Spots(c.num("outside").toInt(), c.num("inside").toInt())))
        assertEquals(6, list("stockProblem").size)
        for (c in list("stockProblem")) assertEquals("$c", c.text("out"), w.stockProblem(c.text("typed")!!))
        assertEquals(14, list("spinMatches").size)
        for (c in list("spinMatches")) {
            val l = c.getValue("listing").jsonObject
            assertEquals("$c", c.yes("out"), SpinListing(l.num("id").toLong(), l.text("title")!!, stockRef = l.text("stock_ref")).matches(c.text("text")!!))
        }
        assertEquals("12 pictures taken", w.pictures(12))
        assertEquals("1 picture taken", w.pictures(1))
        assertEquals("Hotspots (3)", w.openSpots(3))
        assertTrue(w.says.keys == au.com.tyrebiter.app.data.LapHint.entries.map { it.key }.toSet())
    }

    @Test fun aHotspotsPlacedAsTheWebsitePlacesIt() {
        assertEquals(SpotLimits(), w.spot)
        assertEquals(7, list("spotPlace").size)
        for (c in list("spotPlace")) {
            val was = SpotDraft(frame = c.num("frame").takeIf { !it.isNaN() }?.toInt(), track = c.track("track"))
            val (draft, how) = was.placed(c.num("at").toInt(), c.num("x"), c.num("y"), c.num("frames").toInt(), w.spot)
            when (val out = c.getValue("out")) {
                is JsonObject -> {
                    assertEquals("$c", SpotDraft.Placing.Placed, how)
                    assertEquals("$c", out.num("frame").toInt(), draft.frame)
                    assertEquals("$c", out.track("track"), draft.track)
                }
                else -> {
                    assertEquals("$c", (out as JsonPrimitive).content, how.name.lowercase())
                    assertEquals("$c", was, draft)
                }
            }
        }
        assertEquals(4, list("insideAim").size)
        for (c in list("insideAim")) {
            val look = c.getValue("look").jsonObject
            val (yaw, pitch) = Inside.aim(c.num("x"), c.num("y"), InsideLook(look.num("yaw"), look.num("pitch"), look.num("fov")), c.num("width"), c.num("height"), shared.words.insides)
            assertEquals("$c", c.getValue("out").jsonObject.num("yaw"), yaw, 1e-9)
            assertEquals("$c", c.getValue("out").jsonObject.num("pitch"), pitch, 1e-9)
        }
        assertEquals(6, list("spotProblem").size)
        for (c in list("spotProblem")) assertEquals("$c", c.text("out"), w.problem(SpotDraft(kind = c.text("kind")!!, label = c.text("label")!!, note = c.text("note")!!)))
        assertEquals(InsideMaking(), w.inside)
        assertEquals(8, list("panoramaProblem").size)
        for (c in list("panoramaProblem")) assertEquals("$c", c["out"].takeIf { it !is JsonNull }?.let { c.text("out") }, w.inside.problem(c.num("width").toInt(), c.num("height").toInt()))
        assertTrue(listOf("notPanorama", "tooSmall", "tooBig", "unreadable").all { w.insides[it].isNotEmpty() })
    }

    @Test fun thePageAndAListingsHotspotsAsTheApiSendsThem() {
        val page = json.decodeFromString(DealerSpins.serializer(), fixture("dealer-spins.json"))
        assertTrue(page.can && page.live && page.owner && page.blur.set && page.blur.ready && !page.blur.on && page.store == "Westside Trucks")
        val hilux = page.listings.first { it.id == 10717L }
        assertTrue(hilux.spin!!.blurred && hilux.spin.source == "app" && hilux.spin.plain.size == hilux.spin.urls.size && hilux.spin.urls.first() != hilux.spin.plain.first())
        assertEquals(3, hilux.spots.all)
        val view = hilux.spin.view(hilux.inside)
        assertTrue(view.urls.size == hilux.spin.frames && view.inside!!.heading == 90 && view.inside.url.endsWith("large.jpg"))
        assertTrue(page.listings.first { it.id == 10720L }.spin!!.let { it.reverse && it.source == "video" })
        assertTrue(page.listings.any { it.status == "draft" && it.spin == null })

        val spots = json.decodeFromString(SpotsPage.serializer(), fixture("dealer-spots.json"))
        assertTrue(spots.can && spots.lot == 10717L && spots.inside != null && spots.photos.isNotEmpty())
        val bar = spots.spots.first()
        val dot = bar.view(spots.photos)
        assertTrue(dot.frame == 18 && dot.track.size == 3 && dot.photo!!.endsWith("2.jpg") && !dot.isDamage)
        assertTrue(spots.spots.any { it.place == "inside" && it.yaw == 120.0 && it.pitch == -18.0 && it.track == null })
        // one of theirs to change, sent back as it came
        val draft = SpotDraft.of(bar)
        assertTrue(draft.placed && draft.photo == bar.photoId && draft.video == "")
        assertEquals("1", draft.json["id"].toString())
        assertEquals("""[{"d":-2,"x":0.42,"y":0.7},{"d":0,"x":0.5,"y":0.71},{"d":2,"x":0.58,"y":0.7}]""", draft.json["track"].toString())
        assertNull(draft.json["yaw"])
        val inside = SpotDraft.of(spots.spots.first { it.place == "inside" })
        assertTrue(inside.json["frame"] == null && inside.json["yaw"].toString() == "120.0" && inside.placed && !inside.unplaced().placed)
    }

    @Test fun whoseBusinessItIs() {
        val me = json.decodeFromString(Me.serializer(), """{"profile":{"id":"u","dealer":{"role":"stock","store":"Westside Trucks","slug":"westside-utes"}}}""")
        assertEquals("stock", me.profile!!.dealer!!.role)
        assertNull(json.decodeFromString(Me.serializer(), """{"profile":{"id":"u","dealer":null}}""").profile!!.dealer)
    }

    @Test fun theCalls() = runBlocking {
        val fake = FakeApi { r ->
            when {
                r.path == "/api/dealer/spins/10717/spots" && r.method == "GET" -> 200 to fixture("dealer-spots.json")
                r.path == "/api/dealer/spins/10717/spots" && r.str("op") == "save" -> 200 to """{"ok":true,"lot":10717,"spot":{"id":4,"place":"outside","kind":"damage","label":"Chip","frame":2,"track":[{"d":0,"x":0.5,"y":0.5}]}}"""
                r.path == "/api/dealer/spins" && r.method == "GET" -> 200 to fixture("dealer-spins.json")
                r.path == "/api/dealer/spins/10717" && r.str("op") == "blur" -> 200 to """{"ok":true,"blur_key":"b","urls":["https://photos.example/b/00.jpg"],"plain":["https://photos.example/a/00.jpg"]}"""
                r.path == "/api/dealer/spins/10717" && r.str("op") == "inside-turn" -> 200 to """{"ok":true,"heading":45}"""
                else -> 200 to """{"ok":true}"""
            }
        }
        val api = fake.api()
        assertEquals(8, api.dealerSpins().listings.size)
        // the pictures in order, and nothing else of them
        val pictures = listOf("one", "two", "three").mapIndexed { i, t -> folder.newFile("p$i.jpg").apply { writeText(t) } }
        var most = 0f
        api.sendSpin(10717, pictures + pictures[2], reverse = false) { most = maxOf(most, it) }
        val sent = fake.requests.last()
        assertEquals("POST" to "/api/dealer/spins", sent.method to sent.path)
        val form = sent.body!!
        assertTrue(form.contains("name=\"lotId\"") && form.contains("10717") && form.contains("name=\"source\"") && form.contains("app") && form.contains("name=\"reverse\"") && form.contains("false"))
        assertTrue(form.indexOf("one") < form.indexOf("two") && form.indexOf("two") < form.indexOf("three"))
        assertEquals(listOf("00.jpg", "01.jpg", "02.jpg", "03.jpg"), Regex("filename=\"([^\"]+)\"").findAll(form).map { it.groupValues[1] }.toList())
        assertEquals(1f, most, 0.001f)
        assertEquals("b", api.blurSpin(10717).key)
        assertEquals("""{"op":"blur"}""", fake.requests.last().body)
        api.turnSpin(10717, true)
        assertEquals("""{"op":"turn","reverse":true}""", fake.requests.last().body)
        api.unblurSpin(10717)
        assertEquals("""{"op":"blur-off"}""", fake.requests.last().body)
        api.removeSpin(10717)
        assertEquals("""{"op":"remove"}""", fake.requests.last().body)
        assertEquals(45, api.turnInside(10717, 45))
        assertEquals("""{"op":"inside-turn","heading":45}""", fake.requests.last().body)
        api.removeInside(10717)
        assertEquals("""{"op":"inside-remove"}""", fake.requests.last().body)
        api.blurNewSpins(true)
        assertEquals("/api/dealer/spins/settings" to """{"blur":true}""", fake.requests.last().let { it.path to it.body })
        api.sendInside(10717, 90, "large".toByteArray(), "small".toByteArray())
        assertTrue(fake.requests.last().let { it.path == "/api/dealer/spins/inside" && it.body!!.contains("name=\"heading\"") && it.body.contains("90") && it.body.contains("filename=\"large.jpg\"") && it.body.contains("filename=\"small.jpg\"") })
        assertEquals(10717L, api.dealerSpots(10717).lot)
        val spot = api.saveSpot(10717, SpotDraft(kind = "damage", label = "Chip", frame = 2, track = listOf(SpotPoint(0, 0.5, 0.5))))
        assertEquals(4, spot.id)
        assertEquals(
            """{"op":"save","spot":{"place":"outside","kind":"damage","label":"Chip","note":"","photo":null,"video":"","frame":2,"track":[{"d":0,"x":0.5,"y":0.5}]}}""",
            fake.requests.last().body,
        )
        api.removeSpot(10717, 4)
        assertEquals("""{"op":"remove","id":4}""", fake.requests.last().body)
    }

    @Test fun aLongCallKeepsTheMemberLoggedIn() = runBlocking {
        // a pass that ran out while a spin was being taken: refreshed once, then the pictures sent again
        val store = MemoryTokenStore(Tokens("old", "refresh"))
        val fake = FakeApi { r ->
            when {
                r.path == "/api/auth/refresh" -> 200 to """{"session":{"access_token":"new","refresh_token":"next"}}"""
                r.token == "old" -> 401 to """{"error":"Log in first.","code":"signed_out"}"""
                else -> 200 to """{"ok":true}"""
            }
        }
        val picture = folder.newFile("p.jpg").apply { writeText("one") }
        fake.api(store).sendSpin(7, listOf(picture), reverse = true)
        val posts = fake.requests.filter { it.path == "/api/dealer/spins" }
        assertEquals(listOf("old", "new"), posts.map { it.token })
        assertTrue(posts.all { it.body!!.contains("true") })
    }
}
