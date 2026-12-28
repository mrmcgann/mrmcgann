package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/*
 * Safety and fuel ratings on a car's listing, the reference site's way (migration 158; register section 112;
 * src/lib/carRatings.ts): its stars from the Used Car Safety Ratings, for the model and years they were worked out for, and,
 * once the Green Vehicle Guide's connected, what it uses and what a year of it costs. The words are shared.json's
 * words.carRatings; the lines are held to the website's by tests/fixtures/words/app.json's carRatings and safetyCell cases.
 */

/** One model a listing could be: its stars from 1 to 5, or null where it isn't rated. */
@Serializable
data class SafetyModel(
    val name: String = "", val series: String? = null, val from: Int = 0, val to: Int = 0, val overall: Int? = null, val driver: Int? = null,
    val others: Int? = null, val avoid: Int? = null, val group: String? = null, val pick: Boolean = false,
) {
    /** The rating it leads with: overall, in the editions that have one, else how well it protects its driver. */
    val headline: Int get() = overall ?: driver ?: 0
    val fullName: String get() = if (series.isNullOrEmpty()) name else "$name $series"
}

@Serializable
data class CarSafety(val edition: Int = 0, val year: Int = 0, val model: String? = null, val models: List<SafetyModel> = emptyList())

/** What it uses, each from the least it could be to the most. */
@Serializable
data class CarFuel(
    val litres: List<Double>? = null, val kwh: List<Double>? = null, val co2: List<Double>? = null, val range: List<Double>? = null,
    val price: Double? = null, @SerialName("km_year") val kmYear: Double? = null, val cost: List<Double>? = null,
)

/** What a car's listing carries (lot_ratings()); null for anything that isn't a car. */
@Serializable
data class CarRatings(val safety: CarSafety? = null, val fuel: CarFuel? = null)

/** A line of the safety rating: how many stars, and what they're for. */
data class StarLine(val stars: Int, val line: String)

/** The ratings as a listing shows them (ratingsView()). */
data class RatingsView(val title: String, val safety: Safety?, val fuel: Fuel?) {
    /** [of]: which model and years it's for; null when there's more than one, or none. */
    data class Safety(val of: String?, val lead: String?, val lines: List<StarLine>, val pick: String?, val foot: String, val link: String, val href: String)
    data class Fuel(val lines: List<String>, val foot: String)
}

/** The ratings' words (shared.json's words.carRatings), and the lines put together from them. */
@Serializable(with = CarRatingsWords.Reader::class)
data class CarRatingsWords(private val words: WordSet = WordSet()) {
    internal object Reader : KSerializer<CarRatingsWords> {
        override val descriptor: SerialDescriptor = WordSet.Serializer.descriptor
        override fun deserialize(decoder: Decoder) = CarRatingsWords(WordSet.Serializer.deserialize(decoder))
        override fun serialize(encoder: Encoder, value: CarRatingsWords) = WordSet.Serializer.serialize(encoder, value.words)
    }

    operator fun get(key: String): String = words[key]
    /** Help's section about them ("/help#h-…"). */
    val helpAnchor: String get() = words["aboutHref"].substringAfter('#', "")
    /** The first year a car could have an ANCAP rating from when it was new. */
    private val ancapFrom: Int get() = (words.all["ancapFrom"] as? JsonPrimitive)?.intOrNull ?: 1993

    private fun fill(key: String, vararg blanks: Pair<String, String>) = MemberWords.fill(words[key], mapOf(*blanks))
    private fun between(r: List<Double>, show: (Double) -> String): String {
        val (a, b) = show(r[0]) to show(r[1])
        return if (a == b) a else fill("to", "a" to a, "b" to b)
    }

    private fun headLine(m: SafetyModel) = fill(if ((m.overall ?: 0) > 0) "overall" else "driver", "n" to m.headline.toString())
    private fun of(m: SafetyModel) = fill("of", "name" to m.fullName, "from" to m.from.toString(), "to" to m.to.toString())

    /** Generations with the same stars are one answer: from the first year of any to the last, with only what they share. */
    private fun together(models: List<SafetyModel>): SafetyModel? {
        val a = models.firstOrNull() ?: return null
        if (models.any { it.headline != a.headline || ((it.overall ?: 0) > 0) != ((a.overall ?: 0) > 0) }) return null
        fun <T> same(of: (SafetyModel) -> T?): T? = of(a).takeIf { v -> models.all { of(it) == v } }
        val one = models.all { it.name == a.name }
        return SafetyModel(
            name = if (one) a.name else models.map { it.fullName }.distinct().joinToString(" / "),
            series = if (one && models.all { !it.series.isNullOrEmpty() }) models.map { it.series }.distinct().joinToString("/") else null,
            from = models.minOf { it.from }, to = models.maxOf { it.to }, overall = a.overall,
            driver = same { it.driver }, others = same { it.others }, avoid = same { it.avoid }, group = same { it.group }, pick = models.all { it.pick },
        )
    }

    /** safetyView(). */
    fun safety(s: CarSafety?): RatingsView.Safety? {
        if (s == null) return null
        val edition = s.edition.toString()
        val foot = fill("foot", "edition" to edition)
        if (s.models.isEmpty()) {
            if (s.year < ancapFrom) return null
            return RatingsView.Safety(null, fill("none", "edition" to edition), emptyList(), null, "", words["ancap"], words["ancapHref"])
        }
        val one = together(s.models) ?: return RatingsView.Safety(
            null, fill("two", "model" to (if (s.model.isNullOrEmpty()) s.models[0].name else s.model), "year" to s.year.toString()),
            s.models.map { StarLine(it.headline, "${of(it)}: ${headLine(it)}") }, null, foot, words["latest"], words["latestHref"],
        )
        val lines = buildList {
            add(StarLine(one.headline, headLine(one)))
            if ((one.overall ?: 0) > 0 && (one.driver ?: 0) > 0) add(StarLine(one.driver!!, fill("driver", "n" to one.driver.toString())))
            if ((one.others ?: 0) > 0) add(StarLine(one.others!!, fill("others", "n" to one.others.toString())))
            if ((one.avoid ?: 0) > 0) {
                val group = words.map("groups")[one.group.orEmpty()].orEmpty()
                add(StarLine(one.avoid!!, fill(if (group.isEmpty()) "avoid" else "avoidGroup", "n" to one.avoid.toString(), "group" to group)))
            }
        }
        return RatingsView.Safety(of(one), null, lines, if (one.pick) fill("pick", "edition" to edition) else null, foot, words["latest"], words["latestHref"])
    }

    /** fuelView(). */
    fun fuel(f: CarFuel?): RatingsView.Fuel? {
        val litres = f?.litres?.takeIf { it.size == 2 }
        val kwh = f?.kwh?.takeIf { it.size == 2 }
        if (f == null || (litres == null && kwh == null)) return null
        fun whole(n: Double) = MemberWords.localeNumber(n, 0)
        fun one(n: Double) = MemberWords.localeNumber(n, 1)
        val lines = buildList {
            if (litres != null) add(fill("litres", "n" to between(litres, ::one)))
            if (kwh != null) add(fill("kwh", "n" to between(kwh, ::one)))
            val cost = f.cost?.takeIf { it.size == 2 }
            if (cost != null && (f.price ?: 0.0) > 0 && (f.kmYear ?: 0.0) > 0) {
                val electric = litres == null
                add(fill(if (electric) "costElectric" else "cost", "cost" to between(cost) { "$" + whole(it) }) + ", " +
                    fill(if (electric) "costWhyElectric" else "costWhy", "km" to whole(f.kmYear!!), "price" to "$" + MemberWords.localeNumber(f.price!!, 2)))
            }
            f.co2?.takeIf { it.size == 2 }?.let { add(fill("co2", "n" to between(it, ::whole))) }
            f.range?.takeIf { it.size == 2 }?.let { add(fill("range", "n" to whole(it[1]))) }
        }
        return RatingsView.Fuel(lines, words["fuelFoot"])
    }

    /** A car's ratings as its listing shows them, or null when there's nothing to say (ratingsView()). */
    fun view(r: CarRatings?): RatingsView? {
        val s = safety(r?.safety)
        val f = fuel(r?.fuel)
        if (s == null && f == null) return null
        return RatingsView(words[if (s != null && f != null) "both" else if (s != null) "safety" else "fuel"], s, f)
    }

    /** A listing's safety rating in words, side by side with others (safetyCell()). */
    fun cell(low: Int?, top: Int?): String {
        if (low == null || low <= 0) return words["notRated"]
        return fill("outOf", "n" to between(listOf(low.toDouble(), (top?.takeIf { it > 0 } ?: low).toDouble())) { MemberWords.localeNumber(it, 0) })
    }
}
