package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.floor

/** One of an outside hotspot's places (migration 144): d pictures on from the one it's placed on (0 is that one), and its
 *  share across (x) and down (y) the picture. */
@Serializable
data class SpotPoint(val d: Int = 0, val x: Double = 0.0, val y: Double = 0.0)

/**
 * A hotspot as a listing shows it (migration 144; the reference site's 360° spins feature hotspots): a feature, or wear or
 * damage, what it shows, more about it, its photo's address, its YouTube video's id, and where it is: on the outside a
 * picture of the spin and its places as it turns, inside degrees round from the photo's middle and up. GET
 * /api/lots/{id}'s `spin.spots` and `spin.inside.spots`.
 */
@Serializable
data class ListingSpot(
    val id: Int = 0,
    val kind: String = "feature",
    val label: String = "",
    val note: String? = null,
    val photo: String? = null,
    val video: String? = null,
    val frame: Int? = null,
    val track: List<SpotPoint> = emptyList(),
    val yaw: Double? = null,
    val pitch: Double? = null,
) {
    val isDamage: Boolean get() = kind == "damage"

    /** Its video's id, only one written as YouTube's ids are. */
    val youtube: String? get() = VideoWords.checked(video)
}

/**
 * The hotspots' words (shared.json "words.spots", from SPOT_KINDS and SPOT_WORDS in src/lib/spinSpots.ts): each kind's name
 * and colour (the design's own: blue, and urgent for wear or damage), and the viewer's words with their blanks.
 */
@Serializable
data class SpotWords(val kinds: List<Kind> = emptyList(), val words: Map<String, String> = emptyMap()) {
    @Serializable
    data class Kind(val key: String = "", val name: String = "", val colour: String = "")

    /** One of the viewer's words ("hide"), with its blanks filled ("{label}"). */
    fun word(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(words[key] ?: "", blanks)

    /** A kind's name: "Feature", "Wear or damage". */
    fun name(kind: String): String = kinds.firstOrNull { it.key == kind }?.name ?: kind

    /** A hotspot's name for TalkBack and its list: its kind, then what it shows. */
    fun dot(s: ListingSpot): String = word("dot", mapOf("kind" to name(s.kind), "label" to s.label))

    /** "3 hotspots", "1 hotspot" */
    fun count(n: Int): String = if (n == 1) word("one") else word("count", mapOf("n" to n.toString()))

    /** Its video's button for TalkBack: "Play the video of the hotspot: Tow bar" */
    fun video(s: ListingSpot): String = word("video", mapOf("label" to s.label))
}

/** The hotspots' sums, the website's (spotOffset() and spotAt() in src/lib/spinSpots.ts), held to its answers by app.json's
 *  spotOffset and spotAt cases. */
object Spots {
    /** JavaScript's Math.round(v * 10000) / 10000. */
    private fun round4(v: Double): Double = floor(v * 10000 + 0.5) / 10000

    /** How many pictures on from `from` the picture `at` is, the shorter way round (more than minus half the pictures, up to
     *  half). */
    fun offset(from: Int, at: Int, frames: Int): Int {
        if (frames <= 0) return 0
        var s = (((at - from) % frames) + frames) % frames
        if (s > frames / 2) s -= frames
        return s
    }

    /** Where an outside hotspot is on picture `at` of a spin of `frames` pictures (its share across and down), or null when
     *  it isn't on that one: on each picture it was placed on, and in a straight line from one to the next between them. */
    fun at(frame: Int?, track: List<SpotPoint>, at: Int, frames: Int): Pair<Double, Double>? {
        if (frames <= 0 || frame == null || track.isEmpty()) return null
        val s = offset(frame, at, frames)
        val pts = track.sortedBy { it.d }
        if (s < pts.first().d || s > pts.last().d) return null
        pts.forEachIndexed { i, p ->
            if (p.d == s) return round4(p.x) to round4(p.y)
            val q = pts.getOrNull(i + 1)
            if (q != null && s > p.d && s < q.d) {
                val t = (s - p.d).toDouble() / (q.d - p.d)
                return round4(p.x + (q.x - p.x) * t) to round4(p.y + (q.y - p.y) * t)
            }
        }
        return null
    }

    /** A hotspot on the outside, where it is on picture `at`. */
    fun at(spot: ListingSpot, at: Int, frames: Int): Pair<Double, Double>? = at(spot.frame, spot.track, at, frames)
}
