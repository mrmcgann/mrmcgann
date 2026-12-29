package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// Taking a 360° spin in the app (build 17; register section 121): walk once round what's listed and the pictures are taken by
// themselves, one every ten degrees. The website's rules (src/lib/spinCapture.ts, which says what each is for), held to its
// answers by tests/fixtures/words/app.json's spinTurned, spinTilt, spinTip, lapWalks, timedTurns, spinJobs… cases.

/** The camera's numbers (CAPTURE and SPIN_LIMITS): shared.json's words.spinMake.limits. */
@Serializable
data class CaptureLimits(
    val marks: Int = 36, val near: Double = 3.0, val level: Double = 12.0, val tip: Double = 10.0, val fast: Double = 20.0, val finish: Double = 300.0,
    val gap: Int = 2, val countdown: Int = 3, val every: Double = 0.2, val most: Int = 160, val least: Double = 8.0, val stockMax: Int = 40,
    /** A spin's fewest pictures, how many pixels across each is drawn at most, how good a JPEG, and the most bytes it can be. */
    val minFrames: Int = 12, val longSide: Int = 1280, val quality: Double = 0.8, val frameBytes: Int = 1_048_576,
) {
    /** The degrees between one picture and the next. */
    val step: Double get() = 360.0 / marks
    /** Back round: within half a step of a whole lap. */
    val whole: Double get() = 360 - step / 2
}

/** Something along the device's own three sides, held upright: across to its right, up to its top, and out of its screen. */
@Serializable
data class Sides(val x: Double = 0.0, val y: Double = 0.0, val z: Double = 0.0) {
    val size: Double get() = sqrt(x * x + y * y + z * z)
}

/** What it says on the way round (LAP_SAYS): what matters most first. */
enum class LapHint {
    Side, Level, Gap, Slower, Tip, Walk, Keep, Nearly;

    val key: String get() = name.lowercase()
    /** Something to put right before (or while) pictures are taken. */
    val wrong: Boolean get() = this == Side || this == Level || this == Slower || this == Tip
}

/** Where a lap is up to: degrees round from the start (to their right above 0), whether they've been all the way round, the
 *  marks taken, one reached but not taken yet, how fast they're going, and how high the camera pointed at the start. */
data class Lap(
    val at: Double = 0.0, val round: Boolean = false, val taken: List<Int> = emptyList(), val owed: Int? = null, val speed: Double = 0.0, val tip: Double? = null,
)

/** One look at where it is: how far round, how level, how high it points, whether it's on its side, and the seconds since the last. */
data class LapLook(val at: Double, val tilt: Double, val tip: Double, val wide: Boolean, val seconds: Double)

/** The next look at a lap: the lap now, the mark to take this very picture for, what to say, and whether that's all the way round. */
data class LapStep(val lap: Lap, val take: Int?, val hint: LapHint, val done: Boolean)

/** By the clock: how often it takes a picture (seconds), when the next is, how many it's taken, and those kept. */
data class Timed(val every: Double, val next: Double = 0.0, val count: Int = 0, val kept: List<Shot> = emptyList()) {
    /** One kept: its number, in the order they were taken, and when. */
    data class Shot(val n: Int, val at: Double)
}

/** The next look by the clock: whether to take this very picture (its number is the count before it), and the numbers of any
 *  that aren't needed any more. */
data class TimedStep(val timed: Timed, val take: Boolean, val drop: List<Int>)

/** Taking a spin, worked out (src/lib/spinCapture.ts). */
class Capture(val limits: CaptureLimits = CaptureLimits()) {
    // ---- which way it's facing

    /** Which of the spin's pictures a mark is, however many times round. */
    private fun slot(mark: Int, of: Int = limits.marks): Int = ((mark % of) + of) % of

    /** The longest run of pictures missing, round the circle. */
    private fun longestGap(has: List<Boolean>): Int {
        if (false !in has) return 0
        val from = has.indexOf(true)
        if (from < 0) return has.size
        var longest = 0
        var run = 0
        for (k in 1..has.size) {
            if (has[(from + k) % has.size]) run = 0 else longest = max(longest, ++run)
        }
        return longest
    }

    // ---- a lap

    /** The next look (lapStep()): a picture's taken as its mark's reached; one reached while it wasn't level is taken as soon
     *  as it is, while it's still near enough. Walking either way, or back over it, takes what it hasn't got. */
    fun step(was: Lap, look: LapLook): LapStep {
        val first = was.tip == null
        val speed = if (first) 0.0 else was.speed + ((look.at - was.at) / max(look.seconds, 0.001) - was.speed) * min(1.0, look.seconds / 0.5)
        val level = look.wide && abs(look.tilt) <= limits.level
        val has = BooleanArray(limits.marks)
        was.taken.forEach { has[slot(it)] = true }
        val mark = floor(look.at / limits.step + 0.5).toInt()
        val place = mark * limits.step
        val reached = first || abs(look.at - place) <= 0.5 || (was.at < place && place <= look.at) || (look.at <= place && place < was.at)
        var owed = if (reached && !has[slot(mark)]) mark else was.owed
        var take: Int? = null
        if (owed != null) {
            if (has[slot(owed)] || abs(look.at - owed * limits.step) > limits.near) owed = null
            else if (level) {
                take = owed
                owed = null
                has[slot(take)] = true
            }
        }
        val round = was.round || abs(look.at) >= limits.whole
        val tip = was.tip ?: look.tip
        val lap = Lap(look.at, round, if (take == null) was.taken else was.taken + take, owed, speed, tip)
        val done = lap.taken.size >= limits.marks || (round && longestGap(has.toList()) <= limits.gap)
        val hint = when {
            !look.wide -> LapHint.Side
            !level -> LapHint.Level
            round && !done -> LapHint.Gap
            abs(speed) > limits.fast -> LapHint.Slower
            abs(look.tip - tip) > limits.tip -> LapHint.Tip
            abs(look.at) < limits.step -> LapHint.Walk
            abs(look.at) >= limits.finish -> LapHint.Nearly
            else -> LapHint.Keep
        }
        return LapStep(lap, take, hint, done)
    }

    /** How far round, from 0 to 1. */
    fun part(lap: Lap): Double = if (lap.round) 1.0 else abs(lap.at) / 360

    /** The marks a lap's spin is made of, in the order a spin goes (round to the right), the start first, null where one was
     *  missed: every mark once they've been all the way round, else one for each ten degrees to where they stopped. */
    private fun marks(lap: Lap): List<Int?> {
        if (lap.taken.size >= limits.marks || lap.round) return List(limits.marks) { k -> lap.taken.firstOrNull { slot(it) == k } }
        val n = floor(abs(lap.at) / limits.step + 0.5).toInt().coerceAtMost(limits.marks).coerceAtLeast(limits.minFrames)
        return List(n) { k -> (if (lap.at >= 0 || k == 0) k else k - n).takeIf { it in lap.taken } }
    }

    /** Whether they can say they're back at the start: nearly round, with nothing much missed. */
    fun enough(lap: Lap): Boolean = (lap.round || abs(lap.at) >= limits.finish) && longestGap(marks(lap).map { it != null }) <= limits.gap

    /** The spin a finished lap makes: the mark of each of its pictures, in order round to the right (so it's never the other
     *  way round, whichever way they walked), starting where they did. One that was missed is the picture nearest it. */
    fun pictures(lap: Lap): List<Int> {
        val marks = marks(lap)
        val n = marks.size
        if (marks.all { it == null }) return emptyList()
        return List(n) { k ->
            (0 until n).firstNotNullOf { far -> marks[slot(k - far, n)] ?: marks[slot(k + far, n)] }
        }
    }

    // ---- by the clock

    fun timed(): Timed = Timed(limits.every)

    private fun round6(n: Double): Double = floor(n * 1e6 + 0.5) / 1e6

    /** The next look, [at] seconds from the start (timedStep()). */
    fun step(was: Timed, at: Double): TimedStep {
        if (at < was.next) return TimedStep(was, false, emptyList())
        var kept = was.kept + Timed.Shot(was.count, at)
        var every = was.every
        var drop = emptyList<Int>()
        if (kept.size >= limits.most) {
            drop = kept.filterIndexed { i, _ -> i % 2 == 1 }.map { it.n }
            kept = kept.filterIndexed { i, _ -> i % 2 == 0 }
            every = round6(every * 2)
        }
        return TimedStep(Timed(every, round6(at + every), was.count + 1, kept), true, drop)
    }

    /** The spin it makes, stopped [at] seconds from the start as it came back to where it began: its pictures' numbers, evenly
     *  through that time, or none when it was too quick to be a whole turn. */
    fun pictures(timed: Timed, at: Double): List<Int> {
        val from = timed.kept.firstOrNull()?.at ?: 0.0
        val turn = at - from
        if (turn < limits.least || timed.kept.size < limits.minFrames) return emptyList()
        val n = min(limits.marks, timed.kept.size)
        return List(n) { k ->
            val want = from + (turn * k) / n
            timed.kept.reduce { a, b -> if (abs(b.at - want) < abs(a.at - want)) b else a }.n
        }
    }

    companion object {
        /** How far it turned round where it stands in [seconds], in degrees: to its left above 0 (someone walking round to their
         *  right). From how fast it's turning about its own sides (radians a second) and which way is up. */
        fun turned(rate: Sides, up: Sides, seconds: Double): Double {
            val size = up.size
            if (!(size > 0) || !(seconds > 0)) return 0.0
            return Math.toDegrees(((rate.x * up.x + rate.y * up.y + rate.z * up.z) / size) * seconds)
        }

        /** How far from level it's held, in degrees: 0 is level. [screen] is how its screen has turned to stay upright: 0, or 90
         *  when its top is to the left, 180, or 270 when its top is to the right (Android's Display.getRotation(), in degrees). */
        fun tilt(up: Sides, screen: Int): Double {
            val (x, y) = when (screen) {
                90 -> 1.0 to 0.0
                180 -> 0.0 to -1.0
                270 -> -1.0 to 0.0
                else -> 0.0 to 1.0
            }
            return Math.toDegrees(atan2(up.x * y - up.y * x, up.x * x + up.y * y))
        }

        /** Whether it's held on its side, for a picture wider than it's tall: its screen is, and it isn't turned more than
         *  halfway off that (a screen kept on its side while someone still holds it upright). */
        fun onItsSide(wide: Boolean, tilt: Double): Boolean = wide && abs(tilt) <= 45

        /** How far above level the camera on its back points, in degrees (below 0: down). */
        fun tip(up: Sides): Double {
            val size = up.size
            return if (size > 0) Math.toDegrees(asin((-up.z / size).coerceIn(-1.0, 1.0))) else 0.0
        }

        /** A spin's pictures turned so it opens on one of them (startingAt()). */
        fun <V> startingAt(pictures: List<V>, first: Int): List<V> = pictures.drop(first) + pictures.take(first)
    }
}

// ---- a spin that hasn't been sent

/** A spin kept on the device until it's sent (SpinJob): the listing it's of (or, for something not listed yet, its stock
 *  number), whether the spin itself is on its listing (its background's still to blur), and whether it was refused. */
@Serializable
data class SpinJob(val lot: Long? = null, val stock: String? = null, val sent: Boolean = false, val stopped: Boolean = false) {
    /** What a spin that hasn't been sent is waiting for. */
    enum class State { Listing, Stopped, Offline, Wifi, Send, Blur }

    /** What it needs to know: whether there's a connection, whether that's Wi-Fi, whether spins only go on Wi-Fi, and the
     *  business's listings (each number with its stock number). */
    data class Around(val online: Boolean, val wifi: Boolean, val wifiOnly: Boolean, val lots: List<Pair<Long, String?>>)

    /** What it's waiting for, and the listing it's for once there is one (a stock number is the same in any case). */
    fun state(around: Around): Pair<State, Long?> {
        val lot = lot ?: stock?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }?.let { mine -> around.lots.firstOrNull { it.second?.trim()?.lowercase() == mine }?.first }
        val state = when {
            lot == null -> State.Listing
            stopped -> State.Stopped
            !around.online -> State.Offline
            around.wifiOnly && !around.wifi -> State.Wifi
            sent -> State.Blur
            else -> State.Send
        }
        return state to lot
    }
}
