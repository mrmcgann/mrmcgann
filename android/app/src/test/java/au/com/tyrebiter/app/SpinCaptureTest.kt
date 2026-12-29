package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Capture
import au.com.tyrebiter.app.data.Lap
import au.com.tyrebiter.app.data.LapLook
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Sides
import au.com.tyrebiter.app.data.SpinJob
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.ui.SpinTaker
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import kotlin.math.roundToInt

/**
 * Taking a 360° spin (build 17): which way the device faces, which pictures a walk round takes, what it says on the way and the
 * spin it makes, held to the website's answers (app.json's spinTurned, spinTilt, spinTip, onItsSide, lapWalks, timedTurns and
 * spinJobs cases); then a whole spin taken by [SpinTaker], as the camera's screen takes one. The iPhone app's tests read the
 * same cases.
 */
class SpinCaptureTest {
    @get:Rule val folder = TemporaryFolder()
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull ?: Double.NaN
    private fun JsonObject.yes(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false
    private fun JsonObject.sides(k: String) = getValue(k).jsonObject.let { Sides(it.num("x"), it.num("y"), it.num("z")) }
    private fun JsonElement.n() = jsonPrimitive.doubleOrNull!!
    private fun JsonObject.ints(k: String) = getValue(k).jsonArray.map { it.n().toInt() }
    private fun JsonObject.pairs(k: String) = getValue(k).jsonArray.map { it as JsonArray }
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val rules = Capture(shared.words.spinMake.limits)

    @Test fun whichWayItFacesIsTheWebsites() {
        assertEquals(au.com.tyrebiter.app.data.CaptureLimits(), shared.words.spinMake.limits)
        assertEquals(18, list("spinTurned").size)
        for (c in list("spinTurned")) assertEquals("$c", c.num("out"), Capture.turned(c.sides("rate"), c.sides("up"), c.num("seconds")), 1e-9)
        assertEquals(36, list("spinTilt").size)
        for (c in list("spinTilt")) assertEquals("$c", c.num("out"), Capture.tilt(c.sides("up"), c.num("screen").toInt()), 1e-9)
        assertEquals(9, list("spinTip").size)
        for (c in list("spinTip")) assertEquals("$c", c.num("out"), Capture.tip(c.sides("up")), 1e-9)
        assertEquals(5, list("onItsSide").size)
        for (c in list("onItsSide")) assertEquals("$c", c.yes("out"), Capture.onItsSide(c.yes("wide"), c.num("tilt")))
        assertEquals(3, list("startingAt").size)
        for (c in list("startingAt")) assertEquals("$c", c.ints("out"), Capture.startingAt((0 until c.num("n").toInt()).toList(), c.num("first").toInt()))
    }

    @Test fun aWalkRoundTakesTheWebsitesPictures() {
        assertEquals(9, list("lapWalks").size)
        list("lapWalks").forEachIndexed { n, c ->
            var lap = Lap()
            val takes = mutableListOf<List<Int>>()
            val says = mutableListOf<Pair<Int, String>>()
            var done: Int? = null
            c.pairs("looks").forEachIndexed { i, l ->
                val step = rules.step(lap, LapLook(l[0].n(), l[1].n(), l[2].n(), l[3].n() == 1.0, if (i == 0) 0.0 else c.num("seconds")))
                lap = step.lap
                step.take?.let { takes += listOf(i, it) }
                if (says.lastOrNull()?.second != step.hint.key) says += i to step.hint.key
                if (step.done && done == null) done = i
            }
            assertEquals("walk $n takes", c.pairs("takes").map { t -> t.map { it.n().toInt() } }, takes)
            assertEquals("walk $n says", c.pairs("says").map { it[0].n().toInt() to it[1].jsonPrimitive.content }, says)
            assertEquals("walk $n done", (c["done"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.doubleOrNull?.toInt(), done)
            assertEquals("walk $n enough", c.yes("enough"), rules.enough(lap))
            assertEquals("walk $n part", c.num("part"), rules.part(lap), 1e-6)
            assertEquals("walk $n pictures", c.ints("pictures"), rules.pictures(lap))
        }
    }

    @Test fun byTheClockTakesTheWebsitesPictures() {
        assertEquals(6, list("timedTurns").size)
        for (c in list("timedTurns")) {
            val turn = c.num("turn")
            val fps = c.num("fps")
            var timed = rules.timed()
            var taken = 0
            var dropped = 0
            for (i in 0..(turn * fps).roundToInt()) {
                val step = rules.step(timed, i / fps)
                timed = step.timed
                if (step.take) taken++
                dropped += step.drop.size
            }
            assertEquals("$turn taken", c.num("taken").toInt(), taken)
            assertEquals("$turn kept", c.num("kept").toInt(), timed.kept.size)
            assertEquals("$turn dropped", c.num("dropped").toInt(), dropped)
            assertEquals("$turn every", c.num("every"), timed.every, 1e-9)
            assertEquals("$turn pictures", c.ints("pictures"), rules.pictures(timed, turn))
        }
    }

    @Test fun whatOneThatHasntBeenSentWaitsForIsTheWebsites() {
        assertEquals(9, list("spinJobs").size)
        for (c in list("spinJobs")) {
            val j = c.getValue("job").jsonObject
            val a = c.getValue("around").jsonObject
            val out = c.getValue("out").jsonObject
            val text = { o: JsonObject, k: String -> (o[k] as? JsonPrimitive)?.contentOrNull }
            val lots = a.getValue("lots").jsonArray.map { it.jsonObject }.map { it.num("id").toLong() to text(it, "stock_ref") }
            val (state, lot) = SpinJob(text(j, "lot")?.toLong(), text(j, "stock"), j.yes("sent"), j.yes("stopped")).state(SpinJob.Around(a.yes("online"), a.yes("wifi"), a.yes("wifiOnly"), lots))
            assertEquals("$c", text(out, "state"), state.name.lowercase())
            assertEquals("$c", text(out, "lot")?.toLong(), lot)
        }
    }

    // ---- a spin taken, as the camera's screen takes one

    /** Its top to the left, its camera pointing 5 degrees down, turned [round] degrees since the sensors started. */
    private val up = Sides(9.77, 0.0, 0.855)

    private fun SpinTaker.shoot(works: (Int) -> Boolean = { true }) {
        while (true) {
            val n = next() ?: return
            if (works(n)) file(n).writeText("picture $n")
            got(n, works(n))
        }
    }

    private fun SpinTaker.countDown() {
        start()
        assertEquals(SpinTaker.Stage.Counting, stage)
        assertEquals(3, count)
        repeat(3) { tick() }
        assertEquals(SpinTaker.Stage.Going, stage)
    }

    @Test fun aSpinIsTakenByWalkingRound() {
        val taker = SpinTaker(rules, timed = false, folder.root)
        // held upright before it starts: it says so
        taker.moved(12.0, Sides(0.0, 9.8, 0.0), 90, true, 0.02)
        assertTrue(!taker.side)
        taker.moved(14.0, up, 90, true, 0.02)
        assertTrue(taker.side && kotlin.math.abs(taker.tilt) < 0.001)
        taker.countDown()
        // round from wherever the sensors were as it started, at 8 degrees a second and 50 looks a second
        var round = 14.0
        while (taker.stage == SpinTaker.Stage.Going) {
            taker.moved(round, up, 90, true, 0.02)
            taker.shoot()
            round += 0.16
        }
        assertEquals(SpinTaker.Stage.Taken, taker.stage)
        assertEquals(36, taker.taken)
        assertEquals(List(36) { "picture $it" }, taker.pictures.map { it.readText() })
        assertTrue(round - 14 in 345.0..360.0)
    }

    @Test fun aPictureThatCantBeKeptIsFilledFromTheOneBesideIt() {
        val taker = SpinTaker(rules, timed = false, folder.root)
        taker.moved(0.0, up, 90, true, 0.02)
        taker.countDown()
        var round = 0.0
        while (taker.stage == SpinTaker.Stage.Going) {
            // the other way round, to their left
            taker.moved(-round, up, 90, true, 0.02)
            taker.shoot { it != -7 }
            round += 0.16
        }
        assertEquals(SpinTaker.Stage.Taken, taker.stage)
        assertEquals(36, taker.pictures.size)
        // in order round to the right whichever way they walked, the gap the picture beside it
        assertEquals("picture 0", taker.pictures[0].readText())
        assertEquals("picture -35", taker.pictures[1].readText())
        assertEquals("picture -1", taker.pictures[35].readText())
        assertTrue(taker.pictures[29].readText() in listOf("picture -8", "picture -6"))
    }

    @Test fun backAtTheStartByHandAndStoppedTooSoon() {
        val taker = SpinTaker(rules, timed = false, folder.root)
        taker.moved(0.0, up, 90, true, 0.02)
        taker.countDown()
        var round = 0.0
        while (round < 100) { taker.moved(round, up, 90, true, 0.02); taker.shoot(); round += 0.16 }
        assertTrue(!taker.enough)
        // not round yet: stopping is starting again, with nothing left behind
        taker.stop()
        assertEquals(SpinTaker.Stage.Ready, taker.stage)
        assertEquals(0, folder.root.listFiles()!!.size)
        taker.countDown()
        val from = round
        while (round - from < 330) { taker.moved(round, up, 90, true, 0.02); taker.shoot(); round += 0.16 }
        assertTrue(taker.enough)
        taker.stop()
        assertEquals(SpinTaker.Stage.Taken, taker.stage)
        // to where they stopped, which is where they started: one for each ten degrees
        assertEquals(33, taker.pictures.size)
    }

    @Test fun oneOnATurntableByTheClock() {
        val taker = SpinTaker(rules, timed = true, folder.root)
        taker.clock(100.0)
        taker.countDown()
        var at = 100.0
        while (at < 104) { taker.clock(at); taker.shoot(); at += 1 / 30.0 }
        taker.stop()
        // too quick for a whole turn: it says so, and waits to start again
        assertTrue(taker.stage == SpinTaker.Stage.Ready && taker.tooQuick)
        taker.countDown()
        assertTrue(!taker.tooQuick)
        val from = at
        while (at - from < 40) { taker.clock(at); taker.shoot(); at += 1 / 30.0 }
        taker.stop()
        assertEquals(SpinTaker.Stage.Taken, taker.stage)
        assertEquals(36, taker.pictures.size)
        assertEquals(36, taker.pictures.toSet().size)
        assertTrue(taker.pictures.all { it.exists() })
        // the ones it stopped needing are gone
        assertTrue(folder.root.listFiles()!!.size <= rules.limits.most)
    }

    @Test fun theLastPicturesAreWaitedForButNotForever() {
        val taker = SpinTaker(rules, timed = false, folder.root)
        taker.moved(0.0, up, 90, true, 0.02)
        taker.clock(1.0)
        taker.countDown()
        var round = 0.0
        // the camera stops answering just before the end
        while (taker.stage == SpinTaker.Stage.Going) {
            taker.moved(round, up, 90, true, 0.02)
            if (round < 335) taker.shoot()
            round += 0.16
        }
        assertEquals(SpinTaker.Stage.Finishing, taker.stage)
        taker.clock(2.0)
        assertEquals(SpinTaker.Stage.Finishing, taker.stage)
        taker.clock(3.5)
        assertEquals(SpinTaker.Stage.Taken, taker.stage)
        assertTrue(taker.pictures.size >= 34 && taker.pictures.all { it.exists() })
        // put away part way round: nothing's kept
        taker.cancel()
        assertTrue(taker.stage == SpinTaker.Stage.Ready && taker.pictures.isEmpty())
        assertNull(taker.next())
    }
}
