package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.floor
import kotlin.math.max

/**
 * A listing's 360° spin (migration 88): its pictures' addresses in order, their size, and whether dragging right goes
 * forwards through them (the walk-around went the other way round). GET /api/lots/{id}'s `spin`, while it shows one,
 * with its 360° photo of the inside when it has one (migration 136), and its hotspots (migration 144). Its pictures are
 * the blurred ones while its background is blurred.
 */
@Serializable
data class ListingSpin(
    val frames: Int = 0,
    val width: Int = 16,
    val height: Int = 9,
    val reverse: Boolean = false,
    val urls: List<String> = emptyList(),
    val inside: SpinInside? = null,
    val spots: List<ListingSpot> = emptyList(),
)

/**
 * The spin viewer's sums, the website's (spinStep(), spinFrame(), spinAngle() in src/lib/spins.ts), held to its answers
 * by app.json's spinStep, spinFrame and spinAngle cases.
 */
object Spin {
    /** JavaScript's Math.round: a half goes up (-0.5 to 0, 2.5 to 3). */
    private fun jsRound(x: Double): Double = floor(x + 0.5)

    /** How far to drag (pixels) to turn to the next picture: a whole turn in one and a quarter widths, never under 4. */
    fun step(width: Double, count: Int): Double = if (count <= 0 || width <= 0) 4.0 else max(4.0, (width * 1.25) / count)

    /** The picture a drag (dx, right is positive) turns to from the one it started on: back through them, or forwards when
     *  the walk-around went the other way round. Always 0 to count - 1. */
    fun frame(start: Int, dx: Double, step: Double, count: Int, reverse: Boolean = false): Int {
        if (count <= 0) return 0
        val moved = jsRound(dx / (if (step > 0) step else 4.0)).toInt() * (if (reverse) 1 else -1)
        return (((start + moved) % count) + count) % count
    }

    /** How far round a picture is, in degrees (TalkBack's value). */
    fun angle(frame: Int, count: Int): Int {
        if (count <= 0) return 0
        val f = ((frame % count) + count) % count
        return jsRound(f * 360.0 / count).toInt()
    }
}
