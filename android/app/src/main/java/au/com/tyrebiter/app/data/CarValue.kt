package au.com.tyrebiter.app.data

import java.net.URLDecoder
import java.net.URLEncoder
import java.text.Collator
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * Value my car (migration 161; register section 115; src/lib/carValue.ts): what one's worth by its make, model, year and
 * kilometres, from what's sold on Tyrebiter (GET /api/value), and by its number plate while a valuer's connected (POST
 * /api/value/plate, for a member who's authenticated: a plate is never in an address). The words are the website's
 * (shared.json's words.value), and what's worked out here is held to it by tests/fixtures/words/app.json's valueAsk,
 * valueMakes, valueModels, valueView, plateView, valueMark, plateTopUp and valueStart cases.
 */

@Serializable
data class ValueWords(
    /** The page's words, by key ("lede", "go", "mid", "isnt"). */
    val page: WordSet = WordSet(),
    /** Whether each price was moved to the year asked about first ("year"), or its year and kilometres ("both"). */
    val moved: WordSet = WordSet(),
    /** What one's worth more with, and less. */
    val more: List<String> = emptyList(),
    val less: List<String> = emptyList(),
    /** The kinds it prices, in order. */
    val kinds: List<Kind> = emptyList(),
    /** Valuing by number plate, by key ("byPlate", "go", "logIn"), and what a member's told before they type one. */
    val plate: WordSet = WordSet(),
    val notes: List<String> = emptyList(),
    val limits: Limits = Limits(),
) {
    /** A kind: its name, whether it's measured in kilometres, and the page's heading for it ("What's your car worth?"). */
    @Serializable
    data class Kind(val key: String = "", val label: String = "", val km: Boolean = false, val title: String = "")

    /** A price needs [least] sales, of ones within [yearsNear] years, else within [yearsWide]. */
    @Serializable
    data class Limits(val least: Int = 5, val yearsNear: Int = 2, val yearsWide: Int = 4)

    fun kind(cat: String): Kind = kinds.firstOrNull { it.key == cat } ?: kinds.firstOrNull() ?: Kind("cars", km = true)

    private fun fill(text: String, vararg blanks: Pair<String, String>) = MemberWords.fill(text, mapOf(*blanks))
    private fun money(n: Double) = MemberWords.moneyAuto(n)

    /** What it says it's worth: the three prices and where they come from, or how many have sold when that's too few; and
     *  what ones like it are for sale for (valueView()). [year] is this one, which a price's years never pass. */
    fun view(v: CarValue, ask: ValueAsk, year: Int): ValueView {
        val lines = mutableListOf<String>()
        val sold = v.sold
        if (sold != null) {
            val years = if (v.how == "near") limits.yearsNear else limits.yearsWide
            val at = ask.year.toIntOrNull() ?: year
            lines += fill(page["half"], "low" to money(sold.low), "high" to money(sold.high))
            lines += fill(
                page["fromSold"], "n" to Words.count(sold.n), "what" to "${ask.make} ${ask.model}", "from" to "${at - years}", "to" to "${maxOf(at, minOf(at + years, year))}",
                "km" to if (v.how == "near" && ask.km.isNotEmpty()) page["kmNear"] else "",
            )
            if (v.moved == "year" || (v.moved != null && ask.km.isNotEmpty())) lines += fill(moved[v.moved], "year" to ask.year, "km" to ask.kmText)
        } else {
            lines += if (v.found == 0) page["none"] else fill(page[if (v.found == 1) "one" else "few"], "n" to Words.count(v.found), "least" to "${limits.least}")
        }
        v.forSale?.let { f ->
            lines += fill(page["forSale"], "n" to Words.count(f.n), "low" to money(f.low), "high" to money(f.high)) + if (sold != null) "" else " ${page["asking"]}"
        }
        return ValueView(ask.what, sold?.let(::prices), lines)
    }

    /** A number plate's answer: what it is, down to its version, the three prices, and where they come from (plateView()). */
    fun view(v: PlateValue): ValueView = ValueView(
        listOfNotNull(v.year?.toString(), v.make, v.model, v.variant).filter { it.isNotEmpty() }.joinToString(" "),
        prices(GuideSold(1, v.low, v.mid, v.high)),
        listOf(
            fill(plate["from"], "km" to v.km?.let { fill(plate["km"], "km" to Words.count(it)) }.orEmpty()) + if (v.again) " ${fill(plate["said"], "day" to BackgroundWords.day(v.at))}" else "",
        ),
    )

    private fun prices(s: GuideSold) = ValueView.Prices(money(s.low), money(s.mid), money(s.high), mark(s.low, s.mid, s.high))

    /** What it takes to value a number plate: a top-up of [min] or more (plateTopUp()). */
    fun topUp(min: Double): String = fill(plate["topUp"], "min" to money(min))

    companion object {
        /** Where the middle price sits between the other two, from 0 to 100, never right at an end (valueMark()). */
        fun mark(low: Double, mid: Double, high: Double): Int =
            if (high > low) MemberWords.jsRound((mid - low) / (high - low) * 100).toInt().coerceIn(8, 92) else 50

        /** The makes of a kind, A to Z (a ute and a van are cars), and a make's models in the order it's known for
         *  (valueMakes(), valueModels()). */
        fun makes(cat: String, search: SearchWords): List<String> {
            val order = Collator.getInstance(Locale.ENGLISH)
            return cats(cat).flatMap { search.makesFor(it) }.distinct().sortedWith { a, b -> order.compare(a, b) }
        }
        fun models(make: String, cat: String, search: SearchWords): List<String> =
            cats(cat).filter { make in search.makesFor(it) }.flatMap { search.modelsFor(make, it) }.distinct()
        private fun cats(cat: String) = if (cat == "cars") listOf("cars", "utes", "vans") else listOf(cat)

        /** Next year's, for a new one already sold as it, back to 1960 (valueYears()). */
        fun years(year: Int): List<String> = (year + 1 downTo 1960).map { "$it" }

        /** Kilometres as they're sent: the numbers alone, up to six of them ("84,000 km" is 84000) (cleanKm()). */
        fun km(text: String?): String = text.orEmpty().filter { it in '0'..'9' }.replace(Regex("^0+(?=\\d)"), "").takeIf { it.length <= 6 }.orEmpty()
    }
}

/** One to value: the kind of thing, and its make, model, year and kilometres as they were chosen or typed ("" until they are). */
data class ValueAsk(val cat: String = "cars", val make: String = "", val model: String = "", val year: String = "", val km: String = "", val buying: Boolean = false) {
    /** Whether it says enough to be valued (askReady()). */
    val ready: Boolean get() = make.isNotEmpty() && model.isNotEmpty() && year.isNotEmpty()

    /** "84,000" */
    val kmText: String get() = km.toIntOrNull()?.let(Words::count).orEmpty()

    /** "2018 Toyota HiLux, 84,000 km" (valueWhat()) */
    val what: String get() = listOf(year, make, model).filter { it.isNotEmpty() }.joinToString(" ") + if (km.isEmpty()) "" else ", $kmText km"

    /** The address for it, only what's been given (askParams()). */
    val query: String get() = write(listOf("cat" to cat.takeIf { it != "cars" }, "make" to make, "model" to model, "year" to year, "km" to km, "for" to if (buying) "buying" else null))

    /** Starting a listing with it (startParams()). */
    val start: ListingStart get() = ListingStart(make = make, model = model, year = year, odometer = km)

    companion object {
        /** What an address asks for, each only when it's one we know (askFrom()). */
        fun from(query: String?, words: ValueWords, search: SearchWords, year: Int): ValueAsk {
            val q = read(query)
            fun same(all: List<String>, v: String?) = all.firstOrNull { it.lowercase() == v.orEmpty().trim().lowercase() }.orEmpty()
            val kind = words.kinds.firstOrNull { it.key == q["cat"] } ?: words.kind("cars")
            val make = same(ValueWords.makes(kind.key, search), q["make"])
            return ValueAsk(
                kind.key, make, if (make.isEmpty()) "" else same(ValueWords.models(make, kind.key, search), q["model"]),
                q["year"].orEmpty().trim().takeIf { it in ValueWords.years(year) }.orEmpty(), if (kind.km) ValueWords.km(q["km"]) else "", q["for"] == "buying",
            )
        }

        /** An address's values, read and written the way a browser does: the first of a name, "+" for a space. */
        internal fun read(query: String?): Map<String, String> = query.orEmpty().split('&').filter { it.isNotEmpty() }.asReversed().associate { p ->
            val (k, v) = p.split('=', limit = 2).let { it[0] to it.getOrElse(1) { "" } }
            fun plain(s: String) = runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault("")
            plain(k) to plain(v)
        }
        internal fun write(values: List<Pair<String, String?>>): String =
            values.filter { !it.second.isNullOrEmpty() }.joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
    }
}

/**
 * A listing's details filled in before it's started (/sell/new?title=2018+Toyota+HiLux&make=…): its title says which category
 * it could go in, which the seller still chooses (register section 105). Typed text like any other: each is checked as it's saved.
 */
data class ListingStart(val make: String = "", val model: String = "", val variant: String = "", val year: String = "", val odometer: String = "", private val titled: String? = null) {
    val title: String get() = titled ?: listOf(year, make, model, variant).filter { it.isNotEmpty() }.joinToString(" ").take(80)
    val query: String get() = ValueAsk.write(listOf("title" to title, "make" to make, "model" to model, "variant" to variant, "year" to year, "km" to odometer))

    companion object {
        /** What an address fills in, or null when it has none (startForm()). */
        fun from(query: String?): ListingStart? {
            val q = ValueAsk.read(query)
            fun text(k: String, most: Int) = q[k].orEmpty().replace(Regex("\\s+"), " ").trim().take(most)
            val year = text("year", 4)
            val s = ListingStart(text("make", 40), text("model", 60), text("variant", 60), if (Regex("\\d{4}").matches(year)) year else "", ValueWords.km(q["km"]), text("title", 80))
            return s.takeIf { it.title.isNotEmpty() || it.make.isNotEmpty() }
        }
    }
}

/** What the API answers (car_value(), with the website's searches to look at ones like it). */
@Serializable
data class CarValue(
    /** Why there's none: "category" (not one it prices) or "details" (its make, model or year is missing). */
    val why: String? = null,
    /** How ones like it were found: "near" its year and kilometres, or a "model" within more years. */
    val how: String? = null,
    /** How many had sold, even when that's too few for a price. */
    val found: Int = 0,
    val moved: String? = null,
    val sold: GuideSold? = null,
    @SerialName("for_sale") val forSale: GuideForSale? = null,
    val search: String? = null,
    val closed: String? = null,
)

/** A number plate's answer: what it is and what it's worth, with how our own lists name it. */
@Serializable
data class PlateValue(
    val id: String = "", val at: String? = null, val km: Int? = null, val again: Boolean = false,
    val make: String = "", val model: String = "", val variant: String? = null, val year: Int? = null,
    val low: Double = 0.0, val mid: Double = 0.0, val high: Double = 0.0, val list: Named? = null,
) {
    @Serializable
    data class Named(val cat: String = "", val make: String? = null, val model: String? = null)

    /** Starting a listing with it, by the names our lists have. */
    val start: ListingStart get() = ListingStart(list?.make ?: make, list?.model ?: model, variant.orEmpty(), year?.toString().orEmpty(), km?.toString().orEmpty())

    /** The search for ones like it, for sale or what they [closed] at: within 2 years, when our lists have its make and model. */
    fun search(closed: Boolean): String? {
        val n = list ?: return null
        if (n.make == null || n.model == null || year == null) return null
        return "/auctions?" + ValueAsk.write(listOf("cat" to n.cat, "make" to n.make, "model" to n.model, "ymin" to "${year - 2}", "ymax" to "${year + 2}", "view" to if (closed) "closed" else null))
    }
}

/** What's shown: what it is, its three prices with where the middle sits between them, and what's said under them; no prices
 *  when there's too little to go on. */
data class ValueView(val what: String, val prices: Prices?, val lines: List<String>) {
    data class Prices(val low: String, val mid: String, val high: String, val mark: Int)
}

/** What one's worth from our own sales (404 while it's off). */
suspend fun TyrebiterApi.carValue(ask: ValueAsk): CarValue = decode(
    CarValue.serializer(),
    call("GET", "/api/value?" + ValueAsk.write(listOf("cat" to ask.cat, "make" to ask.make, "model" to ask.model, "year" to ask.year, "km" to ask.km))),
)

@Serializable
private data class PlateAnswer(val value: PlateValue = PlateValue())

/** One by its number plate, or why not, in the API's words. */
suspend fun TyrebiterApi.valuePlate(plate: String, state: String, km: String): PlateValue {
    val body: JsonObject = buildJsonObject { put("plate", plate); put("state", state); put("km", ValueWords.km(km)) }
    return decode(PlateAnswer.serializer(), call("POST", "/api/value/plate", body)).value
}
