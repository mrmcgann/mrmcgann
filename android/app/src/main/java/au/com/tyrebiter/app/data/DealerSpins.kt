package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.intOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.Buffer
import okio.BufferedSink
import okio.ForwardingSink
import okio.buffer
import java.io.File
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.sqrt

// A business's 360° spins in the app (build 17; register section 121): its open listings with each one's spin, its photo of the
// inside and its hotspots, as the dealer dashboard's 360° spins page has them (src/lib/spins.ts, insides.ts, spinSpots.ts and
// spinBlur.ts), and the calls behind them. Taking a spin is SpinCapture.kt; sending it is SpinQueue.kt.

/** A spin as the business's page has it: the pictures buyers see (the blurred ones while its background is), its own then
 *  ([plain]), and how it was made, when, and by whom on the team. */
@Serializable
data class DealerSpin(
    val key: String = "", val frames: Int = 0, val width: Int = 16, val height: Int = 9, val reverse: Boolean = false, val source: String = "video",
    @SerialName("made_at") val madeAt: String = "", val by: String? = null, val urls: List<String> = emptyList(),
    @SerialName("blur_key") val blurKey: String? = null, val plain: List<String> = emptyList(),
) {
    val blurred: Boolean get() = blurKey != null

    /** As a listing shows it, to look at. */
    fun view(inside: DealerInside? = null): ListingSpin = ListingSpin(frames, width, height, reverse, urls, inside?.view)
}

/** A 360° photo of the inside as the business's page has it: its two pictures and where it starts facing. */
@Serializable
data class DealerInside(
    val key: String = "", val heading: Int = 0, @SerialName("made_at") val madeAt: String = "", val by: String? = null, val urls: Urls = Urls(),
) {
    @Serializable
    data class Urls(val large: String = "", val small: String = "")

    val view: SpinInside get() = SpinInside(urls.large, urls.small, heading)
}

/** One of the business's open listings: a draft, or one that's live or about to be. */
@Serializable
data class SpinListing(
    val id: Long, val title: String = "", val status: String = "", @SerialName("stock_ref") val stockRef: String? = null, @SerialName("cover_url") val coverUrl: String? = null,
    val spin: DealerSpin? = null, val inside: DealerInside? = null, val spots: Spots = Spots(),
) {
    @Serializable
    data class Spots(val outside: Int = 0, val inside: Int = 0) { val all: Int get() = outside + inside }

    /** Whether it's one they're looking for (spinMatches()): its title or stock number has what's typed in it, or it's its
     *  number. */
    fun matches(text: String): Boolean {
        val t = text.trim().lowercase()
        return t.isEmpty() || title.lowercase().contains(t) || stockRef.orEmpty().lowercase().contains(t) || id.toString() == t.removePrefix("#")
    }
}

/** The page: whether this member can make spins ([can]), whether the store's on show, and the background blur: on for new
 *  spins, theirs to change, and whether it can be made at all. */
@Serializable
data class DealerSpins(
    val store: String = "", val live: Boolean = true, val role: String = "", val can: Boolean = false, val blur: Blur = Blur(), val listings: List<SpinListing> = emptyList(),
) {
    @Serializable
    data class Blur(val on: Boolean = false, val set: Boolean = false, val ready: Boolean = false)

    val owner: Boolean get() = role == "owner"
}

/** A spin's background blurred: its blurred pictures, and its own. */
@Serializable
data class SpinBlurred(@SerialName("blur_key") val key: String = "", val urls: List<String> = emptyList(), val plain: List<String> = emptyList())

// ---- hotspots

/** A hotspot as the business's editor has it: where it is, its photo (one of the listing's) and its YouTube video's id. */
@Serializable
data class DealerSpot(
    val id: Int = 0, val place: String = "outside", val kind: String = "feature", val label: String = "", val note: String? = null,
    @SerialName("photo_id") val photoId: String? = null, @SerialName("photo_url") val photoUrl: String? = null, val video: String? = null,
    val frame: Int? = null, val track: List<SpotPoint>? = null, val yaw: Double? = null, val pitch: Double? = null,
) {
    /** As the viewers show it. */
    fun view(photos: List<SpotsPage.Photo> = emptyList()): ListingSpot =
        ListingSpot(id, kind, label, note, photoUrl ?: photos.firstOrNull { it.id == photoId }?.url, video, frame, track.orEmpty(), yaw, pitch)
}

/** A listing's hotspots to change: its spin, its inside and its photos to choose from. */
@Serializable
data class SpotsPage(
    val lot: Long = 0, val title: String = "", val can: Boolean = false, val spin: DealerSpin? = null, val inside: DealerInside? = null,
    val photos: List<Photo> = emptyList(), val spots: List<DealerSpot> = emptyList(),
) {
    @Serializable
    data class Photo(val id: String = "", val url: String? = null, val angle: String? = null)
}

/** The hotspot being added or changed. */
data class SpotDraft(
    val id: Int? = null, val place: String = "outside", val kind: String = "feature", val label: String = "", val note: String = "", val photo: String? = null,
    val video: String = "", val frame: Int? = null, val track: List<SpotPoint> = emptyList(), val yaw: Double? = null, val pitch: Double? = null,
) {
    val outside: Boolean get() = place == "outside"
    val placed: Boolean get() = if (outside) track.isNotEmpty() else yaw != null && pitch != null

    /** What placing it said. */
    enum class Placing { Placed, Far, Full }

    /** Placed as it's tapped on picture [at] (spotPlace()): the first tap places it there; a tap on another picture follows it
     *  round. Too far round from where it was placed, or on as many pictures as it can be, it stays as it is. */
    fun placed(at: Int, x: Double, y: Double, frames: Int, limits: SpotLimits = SpotLimits()): Pair<SpotDraft, Placing> {
        fun round4(v: Double) = floor(v.coerceIn(0.0, 1.0) * 10000 + 0.5) / 10000
        val point = { d: Int -> SpotPoint(d, round4(x), round4(y)) }
        val from = frame
        if (from == null || track.isEmpty()) return copy(frame = ((at % frames) + frames) % frames, track = listOf(point(0))) to Placing.Placed
        val d = Spots.offset(from, at, frames)
        if (abs(d) > (if (frames > 0) floor(frames * limits.reach).toInt() else 0)) return this to Placing.Far
        val rest = track.filter { it.d != d }
        if (rest.size == track.size && rest.size >= limits.points) return this to Placing.Full
        return copy(track = (rest + point(d)).sortedBy { it.d }) to Placing.Placed
    }

    /** Taken off where it was, to be placed again. */
    fun unplaced(): SpotDraft = copy(frame = null, track = emptyList(), yaw = null, pitch = null)

    /** As the viewer shows the one being placed (0: it isn't one of the saved). */
    val view: ListingSpot get() = ListingSpot(0, kind, label, null, null, null, frame, track, yaw, pitch)

    /** As the API takes it. */
    val json: JsonObject
        get() = buildJsonObject {
            id?.let { put("id", it) }
            put("place", place)
            put("kind", kind)
            put("label", label)
            put("note", note)
            put("photo", photo?.let { JsonPrimitive(it) } ?: JsonNull)
            put("video", video.trim())
            if (outside) {
                put("frame", frame)
                putJsonArray("track") { track.forEach { p -> addJsonObject { put("d", p.d); put("x", p.x); put("y", p.y) } } }
            } else {
                put("yaw", yaw)
                put("pitch", pitch)
            }
        }

    companion object {
        fun of(s: DealerSpot): SpotDraft =
            SpotDraft(s.id, s.place, s.kind, s.label, s.note.orEmpty(), s.photoId, s.video?.let { VideoWords.watch(it) }.orEmpty(), s.frame, s.track.orEmpty(), s.yaw, s.pitch)
    }
}

/** A hotspot's limits (SPOT_LIMITS). */
@Serializable
data class SpotLimits(val max: Int = 12, val labelMin: Int = 2, val labelMax: Int = 60, val noteMax: Int = 300, val points: Int = 5, val reach: Double = 0.25, val pitchMax: Double = 85.0)

// ---- the inside

/** How a 360° photo of the inside is made ready (INSIDE_LIMITS): its two pictures' sizes, the least a photo can be across, how
 *  near to twice as wide as it's tall, and the qualities tried until each is small enough to send. */
@Serializable
data class InsideMaking(
    val width: Int = 4096, val height: Int = 2048, val smallWidth: Int = 2048, val smallHeight: Int = 1024, val minWidth: Int = 4000, val ratioSlack: Double = 0.01,
    val qualities: List<Double> = listOf(0.85, 0.75, 0.65), val largeBytes: Int = 6_291_456, val smallBytes: Int = 2_097_152,
) {
    /** What's wrong with a photo chosen for the inside (panoramaProblem()), by the key of its words, or null. */
    fun problem(width: Int, height: Int): String? = when {
        width <= 0 || height <= 0 || abs(width.toDouble() / height - 2) > 2 * ratioSlack -> "notPanorama"
        width < minWidth -> "tooSmall"
        else -> null
    }
}

/** The point on the 360° photo a tap at (x, y) from a view's top left looks at (insideAim()): its yaw and pitch to a tenth of a
 *  degree, as a hotspot inside is kept. */
fun Inside.aim(x: Double, y: Double, look: InsideLook, width: Double, height: Double, rules: InsideRules = InsideRules()): Pair<Double, Double> {
    val rad = PI / 180
    val (fx, fy) = focal(look.fov, width, height)
    val vx = if (width > 0) (2 * x) / width - 1 else 0.0
    val vy = if (height > 0) 1 - (2 * y) / height else 0.0
    var dx = vx * fx
    var dy = vy * fy
    var dz = -1.0
    val n = sqrt(dx * dx + dy * dy + dz * dz)
    dx /= n
    dy /= n
    dz /= n
    val cp = cos(look.pitch * rad)
    val sp = sin(look.pitch * rad)
    val y1 = dy * cp - dz * sp
    dz = dy * sp + dz * cp
    dy = y1
    val cy = cos(look.yaw * rad)
    val sy = sin(look.yaw * rad)
    val x1 = dx * cy - dz * sy
    dz = dx * sy + dz * cy
    dx = x1
    fun tenth(v: Double) = floor(v * 10 + 0.5) / 10
    val yaw = tenth((((atan2(dx, -dz) / rad) % 360) + 360) % 360)
    val pitch = tenth((asin(dy.coerceIn(-1.0, 1.0)) / rad).coerceIn(-rules.pitchMax, rules.pitchMax))
    return (if (yaw >= 360) 0.0 else yaw) to pitch
}

// ---- the words

/**
 * Making a listing's spin in the app: shared.json's words.spinMake. The camera's numbers, the inside's and a hotspot's, what
 * it says on the way round ([says]), the app's own words ([app]), and the website's page's: [page], [blur], [spots] and
 * [insides].
 */
@Serializable
data class SpinMakeWords(
    val limits: CaptureLimits = CaptureLimits(), val inside: InsideMaking = InsideMaking(), val spot: SpotLimits = SpotLimits(),
    val says: Map<String, String> = emptyMap(), val app: WordSet = WordSet(), val page: WordSet = WordSet(), val blur: WordSet = WordSet(),
    val spots: WordSet = WordSet(), val spotErrors: Map<String, String> = emptyMap(), val insides: WordSet = WordSet(),
) {
    /** "36 pictures, taken in our app on 30 December 2026 by Sally Seller" (spinLine()). */
    fun line(s: DealerSpin): String =
        MemberWords.fill(page["from_${s.source}"], mapOf("n" to s.frames.toString(), "day" to SecurityLines.date(s.madeAt))) +
            (s.by?.let { MemberWords.fill(page["by"], mapOf("by" to it)) } ?: "")

    /** "A 360° photo, added on 30 December 2026 by Sally Seller" (insideLine()). */
    fun line(i: DealerInside): String =
        MemberWords.fill(insides["line"], mapOf("day" to SecurityLines.date(i.madeAt))) + (i.by?.let { MemberWords.fill(page["by"], mapOf("by" to it)) } ?: "")

    /** "Hotspots: 2 on the spin, 1 inside" */
    fun line(s: SpinListing.Spots): String = MemberWords.fill(
        spots[if (s.outside > 0 && s.inside > 0) "lineBoth" else if (s.outside > 0) "lineOutside" else if (s.inside > 0) "lineInside" else "line"],
        mapOf("outside" to s.outside.toString(), "inside" to s.inside.toString()),
    )

    /** "Hotspots (3)", or adding the first. */
    fun openSpots(n: Int): String = if (n > 0) MemberWords.fill(spots["openSome"], mapOf("n" to n.toString())) else spots["open"]

    /** "On 3 pictures" */
    fun points(n: Int): String = if (n == 1) spots["point"] else MemberWords.fill(spots["points"], mapOf("n" to n.toString()))

    /** "12 pictures taken" */
    fun pictures(n: Int): String = if (n == 1) app["picture"] else MemberWords.fill(app["pictures"], mapOf("n" to n.toString()))

    fun app(key: String, blank: Pair<String, String>): String = MemberWords.fill(app[key], mapOf(blank))

    /** What's wrong with a stock number typed for something that isn't listed yet (stockProblem()), or null. */
    fun stockProblem(typed: String): String? = typed.trim().let { t ->
        if (t.isEmpty()) app["stockNeeded"] else if (t.codePointCount(0, t.length) > limits.stockMax) app["stockLong"] else null
    }

    /** What's wrong with a hotspot before it's sent (spotProblem()), or null. The API says the rest: contact details, buyers' rights. */
    fun problem(d: SpotDraft): String? {
        val label = d.label.replace(SPACES, " ").trim()
        val note = d.note.replace(SPACES, " ").trim()
        return when {
            d.kind != "feature" && d.kind != "damage" -> spotErrors["kind"]
            label.length < spot.labelMin -> spotErrors["label"]
            label.length > spot.labelMax -> spotErrors["labelLong"]
            note.length > spot.noteMax -> spotErrors["noteLong"]
            else -> null
        }
    }

    private companion object { val SPACES = Regex("\\s+") }
}

// ---- the calls

private val JPEG = "image/jpeg".toMediaType()

/** A body that says how much of it has gone, from 0 to 1. */
private class Counted(private val inner: RequestBody, private val gone: (Float) -> Unit) : RequestBody() {
    override fun contentType() = inner.contentType()
    override fun contentLength() = inner.contentLength()
    override fun writeTo(sink: BufferedSink) {
        val all = contentLength().coerceAtLeast(1)
        var sent = 0L
        val out = object : ForwardingSink(sink) {
            override fun write(source: Buffer, byteCount: Long) {
                super.write(source, byteCount)
                sent += byteCount
                gone((sent.toFloat() / all).coerceIn(0f, 1f))
            }
        }.buffer()
        inner.writeTo(out)
        out.flush()
    }
}

/** The business's open listings, each with its spin, inside and hotspots. */
suspend fun TyrebiterApi.dealerSpins(): DealerSpins = decode(DealerSpins.serializer(), call("GET", "/api/dealer/spins"))

/** A spin's pictures, in order round to the right, sent as a listing's spin: only the pictures. */
suspend fun TyrebiterApi.sendSpin(lot: Long, pictures: List<File>, reverse: Boolean, gone: (Float) -> Unit = {}) {
    val body = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("lotId", lot.toString()).addFormDataPart("source", "app").addFormDataPart("reverse", reverse.toString())
    pictures.forEachIndexed { i, f -> body.addFormDataPart("frame", "%02d.jpg".format(java.util.Locale.ROOT, i), f.asRequestBody(JPEG)) }
    callBody("POST", "/api/dealer/spins", Counted(body.build(), gone), long = true)
}

/** One of a spin's buttons: turned the other way ([reverse]), taken off, its blur off, or its inside turned or taken off. */
private suspend fun TyrebiterApi.spinOp(lot: Long, op: String, more: Pair<String, JsonPrimitive>? = null, long: Boolean = false): String =
    callBody("POST", "/api/dealer/spins/$lot", TyrebiterApi.body(JsonObject(listOfNotNull("op" to JsonPrimitive(op), more).toMap())), long = long)

suspend fun TyrebiterApi.turnSpin(lot: Long, reverse: Boolean) { spinOp(lot, "turn", "reverse" to JsonPrimitive(reverse)) }
suspend fun TyrebiterApi.removeSpin(lot: Long) { spinOp(lot, "remove") }
/** Its background blurred by our servers: about ten seconds. */
suspend fun TyrebiterApi.blurSpin(lot: Long): SpinBlurred = decode(SpinBlurred.serializer(), spinOp(lot, "blur", long = true))
suspend fun TyrebiterApi.unblurSpin(lot: Long) { spinOp(lot, "blur-off") }
suspend fun TyrebiterApi.turnInside(lot: Long, heading: Int): Int =
    TyrebiterApi.json.parseToJsonElement(spinOp(lot, "inside-turn", "heading" to JsonPrimitive(heading))).jsonObject["heading"]?.jsonPrimitive?.intOrNull ?: heading
suspend fun TyrebiterApi.removeInside(lot: Long) { spinOp(lot, "inside-remove") }

/** Whether the business's new spins are blurred (its owner or a manager). */
suspend fun TyrebiterApi.blurNewSpins(on: Boolean) { call("POST", "/api/dealer/spins/settings", buildJsonObject { put("blur", on) }) }

/** A 360° photo of the inside, as its two pictures, facing the way they chose. */
suspend fun TyrebiterApi.sendInside(lot: Long, heading: Int, large: ByteArray, small: ByteArray, gone: (Float) -> Unit = {}) {
    val body = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("lotId", lot.toString()).addFormDataPart("heading", heading.toString())
        .addFormDataPart("large", "large.jpg", large.toRequestBody(JPEG)).addFormDataPart("small", "small.jpg", small.toRequestBody(JPEG)).build()
    callBody("POST", "/api/dealer/spins/inside", Counted(body, gone), long = true)
}

/** A listing's hotspots, to change. */
suspend fun TyrebiterApi.dealerSpots(lot: Long): SpotsPage = decode(SpotsPage.serializer(), call("GET", "/api/dealer/spins/$lot/spots"))

@Serializable
private data class SpotSaved(val spot: DealerSpot = DealerSpot())

suspend fun TyrebiterApi.saveSpot(lot: Long, draft: SpotDraft): DealerSpot =
    decode(SpotSaved.serializer(), call("POST", "/api/dealer/spins/$lot/spots", buildJsonObject { put("op", "save"); put("spot", draft.json) })).spot

suspend fun TyrebiterApi.removeSpot(lot: Long, id: Int) { call("POST", "/api/dealer/spins/$lot/spots", buildJsonObject { put("op", "remove"); put("id", id) }) }
