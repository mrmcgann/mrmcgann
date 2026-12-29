package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/** A listing picked to compare: its number and title (kept on the phone only, as the website keeps them in the browser). */
@Serializable
data class ComparePick(val id: Long, val title: String = "")

/**
 * Compare's words (assets/shared.json "words.compare", from src/lib/compare.ts and pageWords.ts' COMPARE_PAGE), how many can
 * be compared, each kind of seller and every category's name.
 */
@Serializable
data class CompareWords(
    val tick: String = "Compare",
    val full: String = "",
    val trayLabel: String = "",
    val clear: String = "Clear",
    val open: String = "Compare",
    val page: Map<String, String> = emptyMap(),
    val max: Int = 4,
    val sellerTypes: Map<String, String> = emptyMap(),
    val categories: Map<String, String> = emptyMap(),
) {
    /** "Compare 2018 Toyota HiLux SR5" (the tick's label for a screen reader). */
    fun tickLabel(title: String) = "Compare $title"

    /** The tray's line after the count: "to compare", or "to compare: pick one more" with one picked. */
    fun tray(n: Int) = "to compare${if (n == 1) ": pick one more" else ""}"
}

/** Compare, the website's way (src/lib/compare.ts and compareRows.ts): the picks cleaned, the listings from a link, and the rows of the compare screen, held by app.json. The iPhone app's are the same. */
object Compare {
    /** The picks kept on the phone, cleaned: whole listing numbers, each once, at most [max] (cleanPicks()). */
    fun cleanPicks(v: JsonElement?, max: Int = 4): List<ComparePick> {
        val list = v as? JsonArray ?: return emptyList()
        val seen = HashSet<Long>()
        val out = mutableListOf<ComparePick>()
        for (p in list) {
            val o = p as? JsonObject ?: continue
            val id = (o["id"] as? JsonPrimitive)?.takeIf { !it.isString && it.booleanOrNull == null }?.content?.toDoubleOrNull() ?: continue
            if (!id.isFinite() || id % 1.0 != 0.0 || id <= 0 || id >= 9.007199254740992E15) continue
            if (!seen.add(id.toLong())) continue
            out.add(ComparePick(id.toLong(), text(o["title"]) ?: ""))
            if (out.size == max) break
        }
        return out
    }

    /** The listings a link names (?ids=1,2,3): whole numbers, each once, at most [max] (compareIds()). */
    fun ids(raw: String?, max: Int = 4): List<Long> {
        val out = mutableListOf<Long>()
        for (part in (raw ?: "").split(',')) {
            val t = part.trim()
            val n = if (t.isEmpty()) 0.0 else t.toDoubleOrNull()?.takeIf { t.none { c -> c.isLetter() && c != 'e' && c != 'E' } } ?: continue
            if (!n.isFinite() || n % 1.0 != 0.0 || n <= 0 || n >= 9.007199254740992E15) continue
            if (n.toLong() !in out) out.add(n.toLong())
        }
        return out.take(max)
    }

    data class Row(val label: String, val cells: List<String?>)

    // Number(v) || 0
    private fun n(v: JsonElement?): Double {
        val p = v as? JsonPrimitive ?: return 0.0
        if (p is JsonNull) return 0.0
        p.booleanOrNull?.let { if (!p.isString) return if (it) 1.0 else 0.0 }
        val t = p.content.trim()
        if (p.isString && t.isEmpty()) return 0.0
        return t.toDoubleOrNull()?.takeIf { !it.isNaN() } ?: 0.0
    }

    // JavaScript's truthiness
    private fun truthy(v: JsonElement?): Boolean = when (v) {
        null, is JsonNull -> false
        is JsonPrimitive -> if (v.isString) v.content.isNotEmpty() else v.booleanOrNull ?: (v.content.toDoubleOrNull()?.let { it != 0.0 && !it.isNaN() } ?: false)
        is JsonArray, is JsonObject -> true
    }

    // a value as JavaScript's String() writes it
    private fun text(v: JsonElement?): String? = when (v) {
        null, is JsonNull -> null
        is JsonPrimitive -> if (v.isString) v.content else v.booleanOrNull?.toString() ?: v.content.toDoubleOrNull()?.let { MemberWords.plain(it) } ?: v.content
        is JsonArray, is JsonObject -> null
    }

    // l.fuel || null
    private fun shown(v: JsonElement?): String? = if (truthy(v)) text(v) else null

    private fun str(o: JsonObject, k: String): String? = (o[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    /** A number as JavaScript's toLocaleString("en-AU") writes it: grouped, and up to three decimals. */
    private fun local(x: Double): String {
        val s = MemberWords.localeNumber(x, 3)
        return if ('.' in s) s.trimEnd('0').trimEnd('.') else s
    }

    /** What it costs now: its sale price (just "Sold" for one an offer sold), the current bid, the price bidding starts at, or its asking price (comparePrice()). */
    fun price(l: JsonObject, buy: BuyWords): String {
        if (str(l, "status") == "sold") return if (n(l["sold_price"]) > 0) "${Words.money(n(l["sold_price"]))} (sold)" else "Sold"
        if (str(l, "method") == "classified") {
            // plus GST, the full price is beside it; on application, there's none (migration 164)
            fun amount(k: String) = l[k]?.takeIf { it !is JsonNull }?.let { n(it) }
            val v = PriceWays.view(str(l, "price_type"), amount("asking_price"), amount("start_price"), buy.priceWays)
            return if (v.onApplication) v.price else "${PriceWays.text(v, false, buy.priceWays)} (asking${if (truthy(l["near_offer"])) ", or near offer" else ""})"
        }
        return if (n(l["bid_count"]) > 0) "${Words.money(n(l["current_bid"]))} (current bid)"
        else "${Words.money(maxOf(n(l["current_bid"]), n(l["start_price"])))} (starting price)"
    }

    /** How it's selling: when it closes (in the reader's own time, [whenText]), or what happened (compareStatus()). */
    fun status(l: JsonObject, whenText: (String) -> String): String {
        val status = str(l, "status")
        if (status == "live" && str(l, "method") == "classified") return "For sale: contact the seller"
        if (status == "live") return if (truthy(l["ends_at"])) "Closes ${whenText(text(l["ends_at"]) ?: "")}" else "Open"
        return mapOf("sold" to "Sold", "referred" to "Waiting on the seller", "offers" to "Taking offers", "scheduled" to "Starting soon")[status ?: ""] ?: "Closed"
    }

    /**
     * The compare screen's rows (marketCompareRows()): the price, Buy Now while it's open, no buyer fees, how it's selling,
     * the reserve and bids, the facts the sellers gave, how it gets to the buyer and how they pay. A row nobody's listing
     * has is left out.
     */
    fun rows(lots: List<JsonObject>, whenText: (String) -> String, words: CompareWords, shared: Shared): List<Row> {
        fun buyNowOpen(l: JsonObject) = str(l, "status") == "live" && n(l["buy_now_price"]) > 0 && n(l["current_bid"]) < n(l["buy_now_price"])
        fun delivery(l: JsonObject): String {
            val shipping = (l["shipping"] as? JsonArray)?.map { o -> (o as? JsonObject).let { ShipOption(it?.get("label"), it?.get("cost"), it?.get("to")) } } ?: emptyList()
            return BuyLines.deliveryLines(
                str(l, "pickup"), shipping, truthy(l["ship_arrange"]), str(l, "suburb"), str(l, "state"),
                shipFree = truthy(l["ship_free"]), shipPer = str(l, "ship_per"), method = str(l, "method"), quantity = n(l["quantity"]),
                shipCombine = l["ship_combine"].let { if (it == null || it is JsonNull) null else n(it) },
            ).joinToString(". ")
        }
        fun payment(l: JsonObject): String {
            val methods = (l["pay_methods"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content } ?: emptyList()
            return BuyLines.paymentLines(methods, str(l, "pay_note"), shared.words.pay).joinToString(", ")
        }
        fun type(l: JsonObject): String? {
            val cat = str(l, "category")
            return shared.kindLabel(cat, str(l, "kind"))?.takeIf { it.isNotEmpty() } ?: cat?.let { words.categories[it] }
        }
        fun odometer(l: JsonObject): String? = when {
            l["odometer"] != null && l["odometer"] !is JsonNull -> "${local(n(l["odometer"]))} km"
            l["hours"] != null && l["hours"] !is JsonNull -> "${local(n(l["hours"]))} hrs"
            else -> null
        }
        fun engine(l: JsonObject): String? =
            listOfNotNull(shown(l["engine"]), if (truthy(l["engine_cc"])) "${local(n(l["engine_cc"]))} cc" else null).joinToString(" · ").ifEmpty { null }
        fun place(l: JsonObject): String? = listOfNotNull(shown(l["suburb"]), shown(l["state"])).joinToString(", ").ifEmpty { null }

        val rows = mutableListOf(Row("Price", lots.map { price(it, shared.words.buy) }))
        if (lots.any(::buyNowOpen)) rows.add(Row("Buy Now", lots.map { if (buyNowOpen(it)) Words.money(n(it["buy_now_price"])) else "No" }))
        rows += listOf(
            Row("Buyer fees", lots.map { "None" }),
            Row("Status", lots.map { status(it, whenText) }),
            Row("Reserve", lots.map { l ->
                if (str(l, "method") == "classified") "None (asking price)" else if (!truthy(l["has_reserve"])) "No reserve" else if (truthy(l["reserve_met"])) "Reserve met" else "Reserve not met"
            }),
            Row("Bids", lots.map { l -> if (str(l, "method") == "classified") "No bidding" else MemberWords.plain(n(l["bid_count"])) }),
        )
        // new, a demonstrator or used (migration 168), once one of them isn't used
        if (lots.any { str(it, "condition") in listOf("new", "demo") }) rows += Row(shared.words.condition.label, lots.map { shared.words.condition.word(str(it, "condition") ?: "used") })
        rows += listOf(
            Row("Year", lots.map { if (truthy(it["year"])) text(it["year"]) else null }),
            Row("Type", lots.map(::type)),
            Row("Odometer", lots.map(::odometer)),
            Row("Transmission", lots.map { shown(it["transmission"]) }),
            Row("Fuel", lots.map { shown(it["fuel"]) }),
            Row("Drive", lots.map { shown(it["drive"]) }),
            Row("Engine", lots.map(::engine)),
        )
        // a row when any of them is rated (migration 158)
        if (lots.any { truthy(it["safety"]) }) {
            fun stars(e: JsonElement?) = (e as? JsonPrimitive)?.doubleOrNull?.toInt()
            rows += Row(shared.words.carRatings["safety"], lots.map { shared.words.carRatings.cell(stars(it["safety"]), stars(it["safety_top"])) })
        }
        rows += listOf(
            Row("Seller", lots.map { l -> if (truthy(l["seller_type"])) words.sellerTypes[text(l["seller_type"]) ?: ""] else null }),
            Row("Location", lots.map(::place)),
            Row("Pick-up and shipping", lots.map(::delivery)),
            Row("Payment", lots.map(::payment)),
        )
        return rows.filter { r -> r.cells.any { !it.isNullOrEmpty() } }
    }
}

/** The listings to compare, as cards with every fact (GET /api/lots/cards?ids=): a draft or one that's gone isn't there. */
suspend fun TyrebiterApi.compareCards(ids: List<Long>): Pair<List<CardLot>, List<JsonObject>> {
    if (ids.isEmpty()) return emptyList<CardLot>() to emptyList()
    val text = publicGet("/api/lots/cards?ids=${ids.joinToString(",")}")
    val lots = TyrebiterApi.json.parseToJsonElement(text).jsonObject["lots"]?.jsonArray ?: JsonArray(emptyList())
    return TyrebiterApi.json.decodeFromJsonElement(ListSerializer(CardLot.serializer()), lots) to lots.mapNotNull { it as? JsonObject }
}
