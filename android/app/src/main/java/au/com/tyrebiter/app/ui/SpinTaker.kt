package au.com.tyrebiter.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import au.com.tyrebiter.app.data.Capture
import au.com.tyrebiter.app.data.Lap
import au.com.tyrebiter.app.data.LapHint
import au.com.tyrebiter.app.data.LapLook
import au.com.tyrebiter.app.data.Sides
import java.io.File
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * One 360° spin being taken (build 17): counting down, going round, and the pictures it's made of. It's told which way the
 * device faces ([moved]) or the time ([clock]) and says which pictures the camera's to take ([next]), by the rules every
 * platform shares ([Capture]). It knows nothing of the camera or the sensors, so the tests walk it round themselves.
 *
 * [timed]: by the clock, for something on a turntable (or a device that can't tell how far round it is). [folder]: where its
 * pictures go. Everything here is the main thread's, but [next], which the camera's own thread asks.
 */
class SpinTaker(val rules: Capture, val timed: Boolean, private val folder: File) {
    /** Ready to start, counting down, going round, waiting for the last of its pictures, or taken. */
    enum class Stage { Ready, Counting, Going, Finishing, Taken }

    var stage by mutableStateOf(Stage.Ready)
        private set
    /** The seconds left before it starts. */
    var count by mutableIntStateOf(0)
        private set
    var lap by mutableStateOf(Lap())
        private set
    var hint by mutableStateOf(LapHint.Walk)
        private set
    /** How level it's held (degrees), and whether it's on its side: known before it starts too, so they can get it right. */
    var tilt by mutableDoubleStateOf(0.0)
        private set
    var side by mutableStateOf(true)
        private set
    /** How many pictures have been taken. */
    var taken by mutableIntStateOf(0)
        private set
    /** The last try was too quick to be a whole turn (by the clock). */
    var tooQuick by mutableStateOf(false)
        private set
    /** Its pictures in order, once it's taken: round to the right, starting where they did (one may be there twice, in a gap's place). */
    var pictures by mutableStateOf<List<File>>(emptyList())
        private set

    private var clock = rules.timed()
    /** How far round the device had turned as they started, and where it is now. */
    private var from = 0.0
    private var now = 0.0
    private var began = 0.0
    private var time = 0.0
    private var closing = 0.0
    private val wanted = ConcurrentLinkedQueue<Int>()
    /** Asked for, and not written yet. */
    private val waiting = HashSet<Int>()
    private val got = HashMap<Int, File>()
    /** Not wanted any more, whenever they're written. */
    private val gone = HashSet<Int>()

    /** Whether they can say they're back where they started. */
    val enough: Boolean get() = stage == Stage.Going && !timed && rules.enough(lap)
    /** How far round, from 0 to 1. */
    val part: Double get() = rules.part(lap)
    /** Which of the spin's pictures it has, round from the start. */
    val has: List<Boolean> get() = List(rules.limits.marks) { k -> lap.taken.any { it.mod(rules.limits.marks) == k } }

    fun start() {
        if (stage != Stage.Ready) return
        clear()
        gone.clear()
        tooQuick = false
        count = rules.limits.countdown
        stage = Stage.Counting
    }

    /** A second's gone. */
    fun tick() {
        if (stage != Stage.Counting) return
        if (count > 1) count -= 1 else begin()
    }

    private fun begin() {
        count = 0
        lap = Lap()
        hint = LapHint.Walk
        clock = rules.timed()
        from = now
        began = time
        stage = Stage.Going
    }

    /** Which way it faces now: [round], how far it's turned altogether since the sensors started (degrees); [up], which of its
     *  sides is up; [wide], its screen's on its side ([screen], how it's turned to stay upright); and the seconds since the last. */
    fun moved(round: Double, up: Sides, screen: Int, wide: Boolean, seconds: Double) {
        now = round
        tilt = Capture.tilt(up, screen)
        side = Capture.onItsSide(wide, tilt)
        if (stage != Stage.Going || timed) return
        val step = rules.step(lap, LapLook(round - from, tilt, Capture.tip(up), side, seconds))
        lap = step.lap
        hint = step.hint
        step.take?.let(::want)
        if (step.done) finish()
    }

    /** The time, in seconds from any one moment: by the clock, when its pictures are taken; and how long it's waited for the last. */
    fun clock(seconds: Double) {
        time = seconds
        if (stage == Stage.Going && timed) {
            val step = rules.step(clock, seconds - began)
            val n = clock.count
            clock = step.timed
            if (step.take) want(n)
            step.drop.forEach { k ->
                gone += k
                got.remove(k)?.delete()
            }
        } else if (stage == Stage.Finishing && seconds - closing > PATIENCE) done()
    }

    private fun want(n: Int) {
        waiting += n
        wanted += n
    }

    /** The picture the camera's to take now, or none: on the camera's own thread. */
    fun next(): Int? = wanted.poll()

    /** Where picture [n] goes. */
    fun file(n: Int): File = File(folder, "taken$n.jpg")

    /** Picture [n]'s been written, or it couldn't be ([kept] false): then it's still to be taken. */
    fun got(n: Int, kept: Boolean) {
        waiting -= n
        when {
            !kept || n in gone -> {
                file(n).delete()
                if (!timed && !kept) lap = lap.copy(taken = lap.taken - n)
            }
            else -> {
                got[n] = file(n)
                taken += 1
            }
        }
        if (stage == Stage.Finishing && waiting.isEmpty()) done()
    }

    /** They're back where they started: by hand, on the way round or by the clock. */
    fun stop() {
        if (stage != Stage.Going) return
        when {
            !timed -> if (rules.enough(lap)) finish() else cancel()
            rules.pictures(clock, time - began).isEmpty() -> {
                cancel()
                tooQuick = true
            }
            else -> finish()
        }
    }

    private fun finish() {
        stage = Stage.Finishing
        closing = time
        if (waiting.isEmpty()) done()
    }

    private fun done() {
        val order = if (timed) {
            val at = closing - began
            rules.pictures(clock.copy(kept = clock.kept.filter { it.n in got }), at)
        } else {
            rules.pictures(lap.copy(taken = lap.taken.filter { it in got }))
        }
        val files = order.mapNotNull { got[it] }
        if (files.isEmpty()) return cancel()
        pictures = files
        stage = Stage.Taken
    }

    /** Stopped before it's a spin (or the app was put away): back to the start, its pictures gone. */
    fun cancel() {
        clear()
        stage = Stage.Ready
    }

    private fun clear() {
        wanted.clear()
        gone += waiting
        waiting.clear()
        got.values.forEach { it.delete() }
        got.clear()
        taken = 0
        lap = Lap()
        pictures = emptyList()
    }

    private companion object {
        /** The seconds it waits for its last pictures to be written. */
        const val PATIENCE = 2.0
    }
}
