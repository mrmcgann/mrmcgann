package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Help writing a listing (register section 92; src/lib/describe.ts and src/lib/priceGuide.ts), the way the reference site does it in
 * Start a listing: "Write it for me" (the reference site's AI description tool: the seller picks what's true about it and
 * Claude writes a description from that and its details, for them to check; POST /api/listings/describe, nothing kept)
 * and the price guide (the reference site's price suggestions and Motors price guide: what similar listings sold for on Tyrebiter;
 * POST /api/listings/price-guide). The words, what can be picked and the guide's sentences are the website's
 * (shared.json's words.listHelp), held to it by app.json's describeTags and priceGuideView cases.
 */
@Serializable
data class ListHelpWords(
    val describe: DescribeWords = DescribeWords(),
    val guide: GuideWords = GuideWords(),
)

/** One thing the seller can pick about it ("One owner"), and the categories it's for (none: every category). */
@Serializable
data class DescribeTag(val key: String = "", val label: String = "", val cats: List<String>? = null)

/** A group of them ("Its condition"); a group with [one] takes one at most. */
@Serializable
data class DescribeGroup(val key: String = "", val label: String = "", val one: Boolean = false, val tags: List<DescribeTag> = emptyList())

/** Up to 8 things picked, and notes up to 500 characters. */
@Serializable
data class DescribeLimits(val tags: Int = 8, val notes: Int = 500)

/** "Write it for me": its words, what the API says when it can't, its limits and what can be picked. */
@Serializable
data class DescribeWords(
    /** The panel's words, by key ("open", "title", "lede", "write", "check", "use", "replace", "privacy"). */
    val words: Map<String, String> = emptyMap(),
    /** Why one can't be written, by key ("details", "tags", "notes", "failed"): the API's own answers. */
    val said: Map<String, String> = emptyMap(),
    val limits: DescribeLimits = DescribeLimits(),
    val groups: List<DescribeGroup> = emptyList(),
) {
    operator fun get(key: String): String = words[key] ?: ""

    /** What a category's seller can pick, by group, in the panel's order (describeTagsFor()): none for a category that isn't sold here ([sold]: the marketplace's categories). */
    fun groups(category: String, sold: List<String>): List<DescribeGroup> {
        if (category !in sold) return emptyList()
        return groups.mapNotNull { g ->
            val tags = g.tags.filter { it.cats == null || category in it.cats }
            if (tags.isEmpty()) null else g.copy(tags = tags)
        }
    }

    /** What's picked once this one is tapped: off if it was on; a condition takes the place of the one picked; never more than 8 (a tap that would make 9 changes nothing). */
    fun pick(key: String, group: DescribeGroup, picked: Set<String>): Set<String> {
        if (key in picked) return picked - key
        val next = (if (group.one) picked - group.tags.map { it.key }.toSet() else picked) + key
        return if (next.size > limits.tags) picked else next
    }

    /** Why it can't be written yet, before it's asked (describeProblem(): a category sold here and a title first, up to 8 things, short notes); contact details are the API's to say. */
    fun problem(form: ListingForm, picked: Set<String>, notes: String, sold: List<String>): String? {
        if (form.category !in sold || form.text("title").trim().length < 5) return said["details"]
        if (picked.size > limits.tags) return said["tags"]
        if (notes.length > limits.notes) return said["notes"]
        return null
    }

    /** The keys picked that the category offers, in the panel's order (what's sent). */
    fun keys(picked: Set<String>, category: String, sold: List<String>): List<String> =
        groups(category, sold).flatMap { g -> g.tags.map { it.key } }.filter { it in picked }
}

/** A figure needs 5 listings; a vehicle near its year is within 2 years, then within 4. */
@Serializable
data class GuideLimits(val least: Int = 5, val yearsNear: Int = 2, val yearsWide: Int = 4)

/** The price guide's words: its sentences with their blanks, how similar listings were found, and its suggestions. */
@Serializable
data class GuideWords(
    /** Its sentences, by key ("title", "sold", "few", "auctions", "started", "forSale", "note", "forSaleLink"). */
    val words: Map<String, String> = emptyMap(),
    /** What similar means, by how they were found ("near", "model", "any", "words_make", "words"). */
    val how: Map<String, String> = emptyMap(),
    /** Whether each price was moved to the listing's year first, or its year and kilometres ("both", "year": migration 161). */
    val moved: Map<String, String> = emptyMap(),
    /** The suggestion's button, by the field it fills ("start_price", "asking_price", "buy_now"). */
    val use: Map<String, String> = emptyMap(),
    val limits: GuideLimits = GuideLimits(),
) {
    operator fun get(key: String): String = words[key] ?: ""
}

/** What similar listings sold for in the last 12 months: how many, the middle half's ends and the middle price. */
@Serializable
data class GuideSold(val n: Int = 0, val low: Double = 0.0, val mid: Double = 0.0, val high: Double = 0.0)

/** Similar auctions that closed: how many, how many sold, and what those that sold started at. */
@Serializable
data class GuideAuctions(val closed: Int = 0, val sold: Int = 0, val start: Double? = null)

/** Similar listings for sale now: how many, and the middle half's prices. */
@Serializable
data class GuideForSale(val n: Int = 0, val low: Double = 0.0, val high: Double = 0.0)

/** What the API answers (price_guide(), migration 143, with the searches to look at similar listings). */
@Serializable
data class PriceGuide(
    /** Why there's none: "category" (not sold here) or "details" (what it needs isn't in yet). */
    val why: String? = null,
    val parts: Boolean = false,
    val how: String? = null,
    val moved: String? = null,
    val sold: GuideSold? = null,
    val auctions: GuideAuctions? = null,
    @SerialName("for_sale") val forSale: GuideForSale? = null,
    /** The website's searches for them, for sale and closed ("/auctions?cat=cars&make=Toyota&model=HiLux"). */
    val search: String? = null,
    val closed: String? = null,
) {
    /** Whether there's anything similar to look at (the searches are shown then). */
    val hasSimilar: Boolean get() = sold != null || forSale != null || (auctions?.closed ?: 0) > 0
}

/** The field a suggestion fills ("start_price", "asking_price" or "buy_now"), how much, and its button. */
data class GuideUse(val key: String, val amount: Double, val label: String)

/** What the guide says, line by line, and the price it suggests. */
data class GuideView(val lines: List<String>, val use: GuideUse?)

object GuideLines {
    /**
     * What the guide says for the way it's being sold ("auction", "classified", "buynow"), line by line, and the price it
     * suggests (the website's priceGuideView()): an auction's starting price is the middle start of similar auctions that
     * sold, an asking or Buy Now price the middle price similar listings sold for. Nothing for a category that isn't sold
     * here; what to add when its details aren't in yet; and when there's too little to go on, it says so.
     */
    fun view(g: PriceGuide?, sale: String, w: GuideWords): GuideView {
        if (g == null || g.why == "category") return GuideView(emptyList(), null)
        if (g.why == "details") return GuideView(listOf(if (g.parts) w["detailsParts"] else w["details"]), null)
        val m = { n: Double -> MemberWords.moneyAuto(n) }
        val lines = mutableListOf<String>()
        val s = g.sold
        lines += if (s != null) MemberWords.fill(w["sold"], mapOf("low" to m(s.low), "high" to m(s.high), "n" to Words.count(s.n), "mid" to m(s.mid))) else w["few"]
        val auctions = if (sale == "auction") g.auctions?.takeIf { it.closed >= w.limits.least } else null
        if (auctions != null) {
            val said = MemberWords.fill(w["auctions"], mapOf("sold" to Words.count(auctions.sold), "closed" to Words.count(auctions.closed)))
            lines += auctions.start?.let { "$said ${MemberWords.fill(w["started"], mapOf("start" to m(it)))}" } ?: said
        }
        g.forSale?.let { f -> lines += MemberWords.fill(w["forSale"], mapOf("n" to Words.count(f.n), "low" to m(f.low), "high" to m(f.high))) }
        val how = g.how?.let { w.how[it] }
        if ((s != null || auctions != null || g.forSale != null) && how != null) {
            val moved = if (s != null) g.moved?.let { w.moved[it] } else null
            lines += MemberWords.fill(how, mapOf("near" to "${w.limits.yearsNear}", "wide" to "${w.limits.yearsWide}")) + moved?.let { " $it" }.orEmpty()
            lines += w["note"]
        }
        val key = when (sale) { "auction" -> "start_price"; "classified" -> "asking_price"; else -> "buy_now" }
        val amount = if (sale == "auction") auctions?.start else s?.mid
        if (amount == null || amount <= 0) return GuideView(lines, null)
        return GuideView(lines, GuideUse(key, amount, MemberWords.fill(w.use[key] ?: "", mapOf("money" to m(amount)))))
    }
}

/** A description Claude wrote from the listing as the form has it, what's picked and the notes: for the seller to check before they use it, or what went wrong in the API's words. */
suspend fun TyrebiterApi.describe(form: ListingForm, tags: List<String>, notes: String): String {
    val body = buildJsonObject {
        put("form", form.json)
        put("tags", JsonArray(tags.map { JsonPrimitive(it) }))
        put("notes", notes)
    }
    return TyrebiterApi.json.parseToJsonElement(call("POST", "/api/listings/describe", body)).jsonObject["description"]?.jsonPrimitive?.content ?: ""
}

/** The price guide for the listing as the form has it (its own number, so it isn't counted among those for sale). */
suspend fun TyrebiterApi.priceGuide(form: ListingForm, id: Long?): PriceGuide {
    val body = buildJsonObject {
        put("id", if (id == null) JsonNull else JsonPrimitive(id))
        put("form", form.json)
    }
    return TyrebiterApi.json.decodeFromString(PriceGuide.serializer(), call("POST", "/api/listings/price-guide", body, once = true))
}
