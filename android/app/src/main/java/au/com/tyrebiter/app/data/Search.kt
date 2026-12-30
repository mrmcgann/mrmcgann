package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A choice in a filter: what's sent ("30000") and what's shown ("$30,000"), written as a pair in the JSON. */
@Serializable(with = FilterOption.AsPair::class)
data class FilterOption(val value: String, val label: String) {
    object AsPair : KSerializer<FilterOption> {
        private val list = ListSerializer(String.serializer())
        override val descriptor = list.descriptor
        override fun deserialize(decoder: Decoder): FilterOption = decoder.decodeSerializableValue(list).let { FilterOption(it.getOrElse(0) { "" }, it.getOrElse(1) { "" }) }
        override fun serialize(encoder: Encoder, value: FilterOption) = encoder.encodeSerializableValue(list, listOf(value.value, value.label))
    }
}

/** What a category shows: its usage (km, hours or none), the filters only it has, and what one of it is called. */
@Serializable
data class CategoryRule(val usage: String = "km", val extras: List<String> = emptyList(), val one: String = "")

/** A parts category's makes (migration 155): the categories whose makes and models it suits, or its own brands. */
@Serializable
data class PartsMakes(val brands: List<String> = emptyList(), val suits: List<String> = emptyList())

/** A make's models, category by category, in order. */
@Serializable
data class MakeModels(val make: String = "", val cats: List<CatModels> = emptyList()) {
    @Serializable
    data class CatModels(val cat: String = "", val models: List<String> = emptyList())
}

/**
 * The search's choices and words (assets/shared.json "words.search", from src/lib/search.ts): the orders, every filter's
 * choices, what each category shows, every make's models, and the words. The website's filter panel is drawn from the
 * same lists, and the rules below are its own (filterGroups(), filterMakes(), filterModels()), held to it by
 * tests/fixtures/words/app.json. The iPhone app's are the same.
 */
@Serializable
data class SearchWords(
    /** Every filter's name, in the website's order (a search's link writes them in it). */
    val keys: List<String> = emptyList(),
    val sorts: List<Choice> = emptyList(),
    val prices: List<FilterOption> = emptyList(),
    val kms: List<FilterOption> = emptyList(),
    val bigKms: List<FilterOption> = emptyList(),
    val bigKmCategories: List<String> = emptyList(),
    val hours: List<FilterOption> = emptyList(),
    val ccs: List<FilterOption> = emptyList(),
    val lengths: List<FilterOption> = emptyList(),
    val berths: List<FilterOption> = emptyList(),
    val states: List<String> = emptyList(),
    val stateNames: Map<String, String> = emptyMap(),
    val sellers: List<FilterOption> = emptyList(),
    val regos: List<FilterOption> = emptyList(),
    val trans: List<FilterOption> = emptyList(),
    val fuels: List<FilterOption> = emptyList(),
    val drives: List<FilterOption> = emptyList(),
    val licences: List<FilterOption> = emptyList(),
    val writeOffs: List<FilterOption> = emptyList(),
    /** The fewest safety stars to show (migration 158), on cars. */
    val safetyRatings: List<FilterOption> = emptyList(),
    /** New, demonstrators or used (migration 168), and the categories that never say. */
    val conditions: List<FilterOption> = emptyList(),
    val noCondition: List<String> = emptyList(),
    val endings: List<FilterOption> = emptyList(),
    val yearSpan: Int = 45,
    val noFuel: List<String> = emptyList(),
    /** Categories with no gearbox to choose, and with no write-off history. */
    val noTrans: List<String> = emptyList(),
    val noWriteOff: List<String> = emptyList(),
    /** categories whose Refine has Shipping (the reference site's Free shipping filter), and a search across every category (migration 93) */
    val shipFilter: List<String> = emptyList(),
    /** Refine's Listing type (auctions or classifieds), and the orders only a vehicle has. */
    val listingTypes: List<FilterOption> = emptyList(),
    val vehicleSorts: List<String> = emptyList(),
    /** What changing the category clears. */
    val categoryClears: List<String> = emptyList(),
    /** What taking a chip off takes with it (a make takes its model). */
    val chipTakes: Map<String, List<String>> = emptyMap(),
    val categories: Map<String, CategoryRule> = emptyMap(),
    val makes: List<MakeModels> = emptyList(),
    /** Parts and gear (migration 155): what a part suits, or its own brands. */
    val parts: Map<String, PartsMakes> = emptyMap(),
    /** What goes with a category ("Also see"), and the words before it. */
    val also: String = "",
    val goesWith: Map<String, List<Choice>> = emptyMap(),
    val words: Map<String, String> = emptyMap(),
    val save: Map<String, String> = emptyMap(),
    /** Near a suburb or postcode (migration 123): the distances, "Nearest first" and the words. */
    val near: NearWords = NearWords(),
    /** Each state's districts, A to Z (migration 127): its council areas, Refine's District. */
    val districts: Map<String, List<String>> = emptyMap(),
) {
    /** One of the filters' words ("anyMake" -> "Any make"). */
    operator fun get(key: String): String = words[key] ?: ""

    /** A category the website knows ("cheap" is a price, not a category). */
    private fun rule(cat: String?): CategoryRule? = if (cat.isNullOrEmpty() || cat == "cheap") null else categories[cat]

    /** The groups of filters a category shows, in the order the reference site's Refine lists them (filterGroups()). */
    fun groups(cat: String?): List<String> {
        val c = rule(cat)
        val usage = c?.usage ?: "km"
        val extras = c?.extras ?: emptyList()
        val vehicle = usage != "none"
        val part = cat in parts
        val car = c == null || cat == "cars"
        val key = cat ?: ""
        return buildList {
            add("category"); add("state")
            if (!car) add("type")
            if (vehicle || part) add("make")
            if ("cc" in extras) add("cc")
            if (vehicle) add("year")
            if (!car && "length" in extras) add("length")
            if (!car && "berths" in extras) add("berths")
            add("price")
            if (car && c != null) add("type")
            if (c == null || key !in noCondition) add("cond")
            if (vehicle && key !in noFuel) add("fuel")
            if (usage == "km") add("kms")
            if (usage == "hours" || "hours" in extras) add("hours")
            if (vehicle && key !in noTrans) add("trans")
            if ("lic" in extras) add("lic")
            if (vehicle && (c == null || "drive" in extras)) add("drive")
            if (cat == "cars") add("safety")
            add("seller"); add("how")
            if (vehicle) add("rego")
            if (vehicle && key !in noWriteOff) add("wo")
            if (c == null || key in shipFilter) add("shipping")
            add("auction")
        }
    }

    /** What the type group is called: a car's "Body style", a motorbike's "Style", anything else's "Type" (filterTypeTitle()). */
    fun typeTitle(cat: String?): String = when (cat) { "cars" -> this["bodyStyle"]; "motorbikes" -> this["style"]; else -> this["type"] }

    /** What the make group is called: a part's "Suits make", a helmet's or an outboard's "Brand", else "Make" (filterMakeTitle()). */
    fun makeTitle(cat: String?): String = this[if (ownBrand(cat)) "brand" else if (cat in parts) "suitsMake" else "makeModel"]

    /** "Any make", or "Any brand" (filterAnyMake()). */
    fun anyMake(cat: String?): String = this[if (ownBrand(cat)) "anyBrand" else "anyMake"]

    /** Whether its make is its own brand (a Shoei helmet, a Yamaha outboard), not what it suits. */
    fun ownBrand(cat: String?): Boolean = parts[cat]?.brands?.isNotEmpty() == true

    /** What goes with the category being searched (alsoSee()), each a search of its own: a motorbike's parts keep its make and
     *  model, since that's what a part suits; a helmet's or an outboard's brand is its own, so those start fresh. */
    fun alsoSee(f: Map<String, String>): List<Pair<String, Map<String, String>>> = goesWith[f["cat"]].orEmpty().map { c ->
        val make = f["make"].orEmpty().takeIf { it.isNotEmpty() && !ownBrand(f["cat"]) && !ownBrand(c.id) }
        c.label to buildMap {
            put("cat", c.id)
            if (make != null) {
                put("make", make)
                f["model"]?.takeIf { it.isNotEmpty() }?.let { put("model", it) }
            }
        }
    }

    /** The orders a category offers: every one for vehicles, none of a vehicle's own for parts and what's towed; "Nearest
     *  first" only while the search is near a place (sortsFor()). */
    fun sorts(cat: String?, near: Boolean = false): List<Choice> {
        val list = if (rule(cat)?.usage == "none") sorts.filter { it.id !in vehicleSorts } else sorts
        return if (near) list else list.filter { it.id != this.near.sort }
    }

    /** the reference site's words for saving: "Save this category" while only a category (and its order) is chosen (saveLabel()). */
    fun saveLabel(f: Map<String, String>): String =
        if (!f["cat"].isNullOrEmpty() && f.keys.all { it in listOf("cat", "sort", "view") }) save["category"] ?: "" else save["save"] ?: ""

    /** Whether results are in the default order, the only one sellers can pay to be higher in, so they say so (paidOrder()). */
    fun paidOrder(f: Map<String, String>): Boolean {
        val sort = f["sort"].orEmpty()
        return (sort.isEmpty() || sort == "featured" || (sort == near.sort && f["near"].isNullOrEmpty())) && f["view"] != "closed"
    }

    /** The kilometres to pick from: trucks and buses run to millions. */
    fun kms(cat: String?): List<FilterOption> = if ((cat ?: "") in bigKmCategories) bigKms else kms

    /** makesFor(): every make, or those the category has. */
    fun makesFor(cat: String?): List<String> {
        parts[cat]?.let { p -> return p.brands.ifEmpty { p.suits.flatMap { makesFor(it) }.distinct() } }
        return makes.filter { m -> cat == null || cat == "cheap" || m.cats.any { it.cat == cat } }.map { it.make }
    }

    /** modelsFor(): a make's models in a category, or all of them in turn; what a part suits, and none for gear and boat parts. */
    fun modelsFor(make: String?, cat: String?): List<String> {
        if (make.isNullOrEmpty()) return emptyList()
        val m = makes.firstOrNull { it.make.lowercase() == make.lowercase() } ?: return emptyList()
        parts[cat]?.let { p -> return p.suits.flatMap { c -> m.cats.firstOrNull { it.cat == c }?.models.orEmpty() }.distinct() }
        if (cat != null && cat != "cheap") m.cats.firstOrNull { it.cat == cat }?.let { return it.models }
        return m.cats.flatMap { it.models }
    }

    /** The makes to pick from (filterMakes()): those with listings first (most first, then A to Z), then the rest A to Z; the one chosen is always there. */
    fun makes(f: Map<String, String>, facets: Facets?): List<String> {
        val cat = f["cat"].takeIf { rule(it) != null }
        val live = byCount(facets?.makes.orEmpty()).map { it.first }
        val all = (live + makesFor(cat).filter { it !in live }.sorted()).toMutableList()
        val make = f["make"]
        if (!make.isNullOrEmpty() && make !in all) all.add(0, make)
        return all
    }

    /** The chosen make's models (filterModels()): those with listings first (most first, then A to Z), then the rest it's known for; the one chosen is always there. */
    fun models(f: Map<String, String>, facets: Facets?): List<String> {
        val make = f["make"]
        if (make.isNullOrEmpty()) return emptyList()
        val cat = f["cat"].takeIf { rule(it) != null }
        val lead = make.lowercase() + "|"
        val live = byCount(facets?.models.orEmpty().filterKeys { it.lowercase().startsWith(lead) }).map { it.first.split('|').getOrElse(1) { "" } }
        val all = (live + modelsFor(make, cat).filter { m -> live.none { it.lowercase() == m.lowercase() } }).toMutableList()
        val model = f["model"]
        if (!model.isNullOrEmpty() && all.none { it.lowercase() == model.lowercase() }) all.add(0, model)
        return all
    }

    /** Years to pick from: next year, then back the span. */
    fun years(year: Int): List<String> = (0 until yearSpan).map { (year + 1 - it).toString() }

    /** "View 1,234 results" (or "View results" before the count is in), as the reference site's Refine says it. */
    fun show(n: Int?): String = if (n == null) "View results" else "View ${Words.count(n)} ${if (n == 1) "result" else "results"}"

    /** "Showing 1,234 results". */
    fun count(n: Int): String = "Showing ${Words.count(n)} ${if (n == 1) "result" else "results"}"

    /** "Any car type". */
    fun anyType(one: String): String = "Any $one type"

    /** A state's name ("QLD" -> "Queensland"). */
    fun stateName(s: String): String = stateNames[s] ?: s

    /** What taking a chip off takes with it. */
    fun takes(key: String): List<String> = chipTakes[key] ?: listOf(key)

    /** A state's districts to pick from (filterDistricts(), migration 127): its council areas A to Z, none for a state with
     *  only one or before a state is chosen; the one chosen is always there. */
    fun districts(f: Map<String, String>): List<String> {
        val state = f["state"]
        if (state.isNullOrEmpty()) return emptyList()
        val list = districts[state].orEmpty()
        val all = (if (list.size > 1) list else emptyList()).toMutableList()
        val d = f["district"]
        if (!d.isNullOrEmpty() && d !in all) all.add(0, d)
        return all
    }

    companion object {
        /** A count beside a choice: " (1,234)", or nothing before the counts are in. */
        fun count(n: Int?): String = if (n == null) "" else " (${Words.count(n)})"

        // counts, most first; a tie A to Z (as JavaScript compares text: by UTF-16 code units, as Kotlin does)
        private fun byCount(counts: Map<String, Int>): List<Pair<String, Int>> =
            counts.entries.map { it.key to it.value }.sortedWith(compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first })
    }
}

/** The counts beside every filter, for a search (the website's Facets). */
@Serializable
data class Facets(
    val total: Int? = null,
    val cats: Map<String, Int> = emptyMap(),
    val makes: Map<String, Int> = emptyMap(),
    val models: Map<String, Int> = emptyMap(),
    val states: Map<String, Int> = emptyMap(),
    /** the chosen state's districts with what's live in each (migration 127) */
    val districts: Map<String, Int> = emptyMap(),
    val types: Map<String, Int> = emptyMap(),
    val fuels: Map<String, Int> = emptyMap(),
    val trans: Map<String, Int> = emptyMap(),
    val drives: Map<String, Int> = emptyMap(),
)

/** A search's filters, as the website's link writes them ("cat=cars&make=Toyota&max=30000"): read from a link's query and written back in the filters' own order. */
object SearchQuery {
    /** The filters in a query ("q=hilux+under+30k" -> q "hilux under 30k"); anything that isn't a filter is left out. */
    fun read(query: String, keys: List<String>): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for (part in query.trim('?', '&').split('&')) {
            if (part.isEmpty()) continue
            val kv = part.split('=', limit = 2)
            val k = decode(kv[0])
            val v = if (kv.size > 1) decode(kv[1]) else ""
            if (v.isNotEmpty() && k in keys && k !in out) out[k] = v
        }
        return out
    }

    /** The filters as a query, in the website's order ("cat=cars&make=Toyota"). */
    fun write(f: Map<String, String>, keys: List<String>): String =
        keys.mapNotNull { k -> f[k]?.takeIf { it.isNotEmpty() }?.let { "$k=${TyrebiterApi.enc(it)}" } }.joinToString("&")

    // a link's value ("+" is a space; %XX its byte)
    private fun decode(s: String): String = runCatching { java.net.URLDecoder.decode(s, "UTF-8") }.getOrElse { s.replace('+', ' ') }
}

/** One of the search bar's suggestions (suggest() in src/lib/search.ts): a search, a make or model, a category, a state, a store, or every listing with the words typed. */
@Serializable
data class Suggestion(val kind: String = "keyword", val label: String = "", val sub: String? = null, val count: Double? = null, val href: String = "/auctions") {
    val n: Int? get() = count?.toInt()
}

/** What the app reads when it starts (/api/app/config): the oldest version that may still be used, where to update, and a notice for everyone. */
@Serializable
data class AppConfig(
    val minVersion: Map<String, String> = emptyMap(),
    val stores: Map<String, String?> = emptyMap(),
    val notice: String? = null,
    /** How to reach us (Help's "Still need help?"): the business's phone, when it has one, and its email. */
    val phone: String? = null,
    val supportEmail: String? = null,
    /** The status page kept apart from the site (https://status.<domain>), once it's set up: the app keeps it, to send members there when it can't reach Tyrebiter (Reach). */
    val status: String? = null,
    /** Whether searching with a photo is set up (register section 82): the camera beside the search bar shows only then. */
    val photoSearch: Boolean = false,
    /** Whether writing a listing's description is set up (register section 92): List an item shows "Write it for me" only then. */
    val describe: Boolean = false,
    /** Background checks (migration 157): List an item asks for a vehicle's number plate, or its VIN, only while they're on. */
    val background: Checks? = null,
    /** Before you buy (migrations 159 and 160): what's on, and what each costs. */
    val vehicle: Vehicle? = null,
    /** Value my car (migration 161): whether it's on, in the menus, and values number plates. */
    val value: Value? = null,
    /** Couriers can be priced and booked (migration 162). */
    val couriers: Boolean = false,
    /** There's something to read in Reviews & advice (migration 168): the menus have it only then. */
    val reading: Boolean = false,
    /** The New Car Showroom (migration 168): ours, or a partner's own website; null while the menus leave it out. */
    @Serializable(with = ShowroomReader::class) val showroom: Showroom? = null,
) {
    @Serializable
    data class Checks(val on: Boolean = false)

    /** What another background check and a vehicle history report cost, while each can be bought, and whether there's anyone
     *  to book an inspection or a mechanic with. */
    @Serializable
    data class Vehicle(val check: Double? = null, val report: Double? = null, val inspections: Boolean = false, val mechanics: Boolean = false)

    @Serializable
    data class Value(val on: Boolean = false, val shown: Boolean = false, val plates: Boolean = false)

    val minAndroid: String get() = minVersion["android"] ?: "1.0.0"
    val androidStore: String? get() = stores["android"]?.takeIf { it.isNotEmpty() }
    /** The status page, only ever a web page of our own. */
    val statusPage: String? get() = status?.takeIf { it.startsWith("https://") }

    companion object {
        /** Whether version [a] is older than [b] (versionOlder() in src/lib/appConfig.ts: the first three numbers, a missing one or one that isn't a number counting as 0). */
        fun older(a: String, b: String): Boolean {
            val x = a.split('.').map(::part)
            val y = b.split('.').map(::part)
            for (i in 0 until 3) {
                val p = x.getOrElse(i) { 0.0 }
                val q = y.getOrElse(i) { 0.0 }
                if (p != q) return p < q
            }
            return false
        }

        // Number(s) as JavaScript reads it, NaN counting as 0
        private fun part(s: String): Double {
            val t = s.trim()
            if (t.isEmpty()) return 0.0
            return t.toDoubleOrNull()?.takeIf { !it.isNaN() && t.none { c -> c.isLetter() && c != 'e' && c != 'E' } } ?: 0.0
        }
    }
}

/** The screen a build older than the API's minimum shows (UPDATE_WORDS in src/lib/appConfig.ts). */
@Serializable
data class UpdateWords(val title: String = "Time for an update.", val line: String = "", val button: String = "Update Tyrebiter", val fallback: Map<String, String> = emptyMap())

/** The search bar's suggestions for what's been typed (cached at the edge for 30 seconds). */
suspend fun TyrebiterApi.suggest(text: String): List<Suggestion> =
    TyrebiterApi.json.decodeFromString(ListSerializer(Suggestion.serializer()), publicGet("/api/lots/search/suggest?text=${TyrebiterApi.enc(text)}", once = true))

/** Save a search, for an alert when something new matches (the API names it from its filters). */
suspend fun TyrebiterApi.saveSearch(filters: Map<String, String>, label: String) {
    call("POST", "/api/saved-searches", buildJsonObject {
        put("label", label)
        put("query", JsonObject(filters.mapValues { JsonPrimitive(it.value) }))
    })
}

/** What the app needs to know at start-up. */
suspend fun TyrebiterApi.appConfig(): AppConfig = TyrebiterApi.json.decodeFromString(AppConfig.serializer(), publicGet("/api/app/config", beside = true))

/** A search's filters as the API sent them (values as text, the way the website's links write them). */
internal fun filtersOf(raw: Map<String, JsonElement>): Map<String, String> = raw.mapNotNull { (k, v) ->
    val s = when (v) {
        is JsonNull -> null
        is JsonPrimitive -> if (v.isString) v.content else v.booleanOrNull?.toString() ?: v.content.removeSuffix(".0")
        is JsonArray, is JsonObject -> null
    }
    if (s.isNullOrEmpty()) null else k to s
}.toMap()
