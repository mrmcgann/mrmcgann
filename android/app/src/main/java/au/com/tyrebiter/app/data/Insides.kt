package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.tan

/**
 * A listing's 360° photo of the inside (migration 136), Dealer 360°'s interior spin, inside its spin: its two pictures'
 * addresses (the larger 4,096 by 2,048, the smaller half that) and where it starts facing, in degrees round from the
 * photo's middle. GET /api/lots/{id}'s `spin.inside`, while the spin shows.
 */
@Serializable
data class SpinInside(val url: String = "", val small: String = "", val heading: Int = 0)

/**
 * How the inside's view starts and moves (shared.json's words.insides, the website's INSIDE_LIMITS): how wide it starts
 * (degrees across the view's shorter side), how far it zooms either way, and how far it looks up and down.
 */
@Serializable
data class InsideRules(val fovStart: Double = 75.0, val fovMin: Double = 40.0, val fovMax: Double = 100.0, val pitchMax: Double = 85.0)

/** Where the inside's view is looking: round from the photo's middle (yaw, degrees to the right), up (pitch, degrees) and
 *  how wide (fov, degrees across the view's shorter side). */
data class InsideLook(val yaw: Double, val pitch: Double, val fov: Double)

/**
 * The inside viewer's sums, the website's (insideStart(), insideDrag(), insideZoom(), insideTurn(), insideAngle(),
 * insideFacing(), insideFacingLine() and insideFocal() in src/lib/insides.ts), held to its answers by app.json's inside
 * cases. The viewer draws with them the way the website's graphics card program does.
 */
object Inside {
    /** Degrees round, 0 up to 360 (JavaScript's % keeps the sign, as Kotlin's does). */
    private fun norm(deg: Double): Double = ((deg % 360.0) + 360.0) % 360.0

    private fun clamp(x: Double, lo: Double, hi: Double): Double = min(hi, max(lo, x))

    /** Where it starts: facing the business's chosen way (heading), level, at its usual width. */
    fun start(heading: Double, rules: InsideRules = InsideRules()): InsideLook =
        InsideLook(norm(if (heading.isFinite()) heading else 0.0), 0.0, rules.fovStart)

    /** Where a drag (dx, dy pixels from where it started; right and down are positive) looks from where it started: the
     *  photo moves with the finger, so dragging right turns left and dragging down looks up. */
    fun drag(from: InsideLook, dx: Double, dy: Double, width: Double, height: Double, rules: InsideRules = InsideRules()): InsideLook {
        val per = from.fov / max(1.0, min(width, height))
        return InsideLook(norm(from.yaw - dx * per), clamp(from.pitch + dy * per, -rules.pitchMax, rules.pitchMax), from.fov)
    }

    /** Zooming by a pinch's scale (more than 1 zooms in), never past its limits either way. */
    fun zoom(from: InsideLook, factor: Double, rules: InsideRules = InsideRules()): InsideLook =
        from.copy(fov = clamp(from.fov / (if (factor > 0) factor else 1.0), rules.fovMin, rules.fovMax))

    /** Turning by degrees (TalkBack's adjusting): right and up are positive. */
    fun turn(from: InsideLook, yaw: Double, pitch: Double, rules: InsideRules = InsideRules()): InsideLook =
        InsideLook(norm(from.yaw + yaw), clamp(from.pitch + pitch, -rules.pitchMax, rules.pitchMax), from.fov)

    /** A way round as a whole number of degrees, 0 to 359 (JavaScript's Math.round: a half goes up). */
    fun angle(yaw: Double): Int = floor(norm(yaw) + 0.5).toInt() % 360

    /** How far round it's turned from where it starts (the business's front), 0 to 359. */
    fun facing(yaw: Double, heading: Double): Int = angle(yaw - heading)

    /** Where it's facing, in words (TalkBack's value): the front, the back, or turned so far right or left. */
    fun facingLine(facing: Double, words: SharedWords): String {
        val a = angle(facing)
        return when {
            a == 0 -> words.spin("facingFront")
            a == 180 -> words.spin("facingBack")
            a < 180 -> words.spin("turnedRight", mapOf("deg" to a.toString()))
            else -> words.spin("turnedLeft", mapOf("deg" to (360 - a).toString()))
        }
    }

    /** How far across and up the view reaches at a distance of 1 (the tangents of half its width each way), for a view of
     *  width by height: its fov across the shorter side. */
    fun focal(fov: Double, width: Double, height: Double): Pair<Double, Double> {
        val t = tan((clamp(fov, 1.0, 179.0) * PI) / 360.0)
        if (!(width > 0) || !(height > 0)) return t to t
        return if (width >= height) (t * width) / height to t else t to (t * height) / width
    }
}
