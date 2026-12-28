package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Shipping templates (migrations 92 to 94; src/lib/shipTemplates.ts), the website's in the app: a seller's pick-up and
// shipping under a name, set once and used on as many listings as they like, with how quickly they send it, how long each way
// takes, where each cost delivers to, and combined shipping. The API checks each one as it's saved, in the website's words;
// the lines here are held to the website's by tests/fixtures/words/app.json's templateLines, timeRows and templateCounts cases.

/** One of the seller's templates (shipping_templates_of()), with how many of their open listings are on it. */
@Serializable
data class ShippingTemplate(
    val id: Long = 0,
    val name: String = "",
    val pickup: String = "allowed",
    @SerialName("ship_free") val shipFree: Boolean = false,
    val shipping: List<ShipOption> = emptyList(),
    @SerialName("ship_arrange") val shipArrange: Boolean = false,
    @SerialName("ship_per") val shipPer: String = "item",
    /** What combined shipping costs (0 is free), or null while it isn't offered. */
    val combine: Double? = null,
    val listings: Int = 0,
    /** The handling time in business days, the order cut-off ("14:00") and each way's delivery time ("2-5"). */
    val handling: Int? = null,
    val cutoff: String? = null,
    val times: List<String>? = null,
    /** What it's sent in, for a courier's prices (migration 162). */
    val parcel: Parcel? = null,
)

/** One of the seller's open listings, to put on a template: `can` until it has a bid or a sale. */
@Serializable
data class TemplateListing(
    val id: Long = 0,
    val title: String = "",
    val status: String = "",
    @SerialName("stock_ref") val stockRef: String? = null,
    /** The template it's on now. */
    val template: Long? = null,
    val can: Boolean = false,
)

/** GET /api/seller/shipping-templates: the seller's templates, how many they can have, and (asked for) their open listings. */
@Serializable
data class ShippingTemplates(val max: Int = 20, val templates: List<ShippingTemplate> = emptyList(), val listings: List<TemplateListing>? = null)

/** What saving, deleting or putting one on listings did: which it is, how many changed with it and how many kept their own. */
@Serializable
data class TemplateChange(
    val id: Long = 0, val changed: Int = 0, val kept: Int = 0, val listings: Int = 0, val applied: Int = 0,
    val templates: List<ShippingTemplate> = emptyList(),
)

/** A sentence that counts: with none, with one, and with more ("{n}"). */
@Serializable
data class CountWords(val none: String = "", val one: String = "", val many: String = "") {
    fun of(n: Int): String = when (n) {
        0 -> none
        1 -> one
        else -> MemberWords.fill(many, mapOf("n" to Words.count(n)))
    }
}

/** The templates' words (shared.json words.templates: TEMPLATES_PAGE), what a seller chooses from, and a new one as it starts. */
@Serializable
data class TemplateWords(
    val limits: Limits = Limits(),
    val times: List<Choice> = emptyList(),
    val handling: List<Choice> = emptyList(),
    val cutoffs: List<Choice> = emptyList(),
    val blank: JsonObject = JsonObject(emptyMap()),
    val words: Map<String, String> = emptyMap(),
    val counts: Map<String, CountWords> = emptyMap(),
) {
    @Serializable
    data class Limits(val max: Int = 20, val name: Int = 40, val combine: Int = 1000)

    /** One of the words, its blank filled ("{name}"). */
    operator fun get(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(words[key].orEmpty(), blanks)
    private fun count(key: String, n: Int): String = counts[key]?.of(n).orEmpty()

    /** "On 3 listings". */
    fun on(n: Int): String = count("on", n)
    /** "Delete it? Its 3 listings keep their shipping as it is now." */
    fun removeAsk(n: Int): String = count("removeAsk", n)
    fun deleted(n: Int): String = count("deleted", n)
    /** "Use it on 2 listings". */
    fun useGo(n: Int): String = count("useGo", n)
    /** "Saved. 2 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted." */
    fun saved(changed: Int, kept: Int): String = count("saved", changed) + count("savedKept", kept)
    fun used(applied: Int, kept: Int): String = count("used", applied) + count("usedKept", kept)
    /** The lines under a template: how a listing on it reads (templateLines()). */
    fun lines(t: ShippingTemplate, zone: String): List<String> = TemplateLines.lines(t, zone, this["perItem"], this["perOrder"])
}

object TemplateLines {
    /** Whether it ships (free, or its own costs), so it has delivery times (templateShips()). */
    fun ships(pickup: String, shipFree: Boolean, shipping: List<ShipOption>): Boolean =
        pickup != "must" && (shipFree || BuyLines.cleanShippingTo(shipping).isNotEmpty())

    /** What a template says, as a listing on it would (templateLines()), its cut-off on the seller's own clock ([zone]:
     *  their state's city). */
    fun lines(t: ShippingTemplate, zone: String, perItem: String, perOrder: String): List<String> {
        val out = BuyLines.deliveryLines(t.pickup, t.shipping, t.shipArrange, null, null, t.shipFree, t.shipPer, null, null, t.combine,
            t.handling?.toDouble(), t.cutoff, t.times ?: emptyList(), zone)
        val costs = t.pickup != "must" && !t.shipFree && BuyLines.cleanShippingTo(t.shipping).isNotEmpty()
        return if (costs) out + (if (t.shipPer == "order") perOrder else perItem) else out
    }

    /** Its delivery times by the rows on the page, one for free shipping or for each cost, however far it's filled in (timeRows()). */
    fun timeRows(shipFree: Boolean, rows: Int, times: List<String>): List<String> = List(if (shipFree) 1 else rows) { times.getOrElse(it) { "" } }
}

/**
 * A template being made or changed: its pick-up and shipping as List an item's Shipping step holds a listing's ([form]), and
 * what only a template has, as it's typed or chosen.
 */
data class TemplateDraft(
    val id: Long? = null,
    val name: String = "",
    val form: ListingForm = ListingForm(),
    /** What combined shipping costs, as it's typed; null while it isn't offered. */
    val combine: String? = null,
    /** The handling time's key ("0" to "10"), or "" until it's chosen. */
    val handling: String = "",
    val cutoff: String = "12:00",
    /** Each row's delivery time ("2-5"), or "" until it's chosen. */
    val times: List<String> = emptyList(),
) {
    val pickup: String get() = form.text("pickup").ifEmpty { "allowed" }
    private val options: List<ShipOption> get() = form.shipping.map { ShipOption(JsonPrimitive(it.label), JsonPrimitive(it.cost), it.to?.let(::JsonPrimitive)) }
    /** It ships, so it needs its delivery times. */
    val ships: Boolean get() = TemplateLines.ships(pickup, form.flag("ship_free"), options)

    private fun with(form: ListingForm) = copy(form = form, times = TemplateLines.timeRows(form.flag("ship_free"), form.shipping.size, times))

    /** A buyer who must pick it up has no shipping, and nothing to combine. */
    fun pick(way: String): TemplateDraft {
        val f = form.with("pickup", way)
        return if (way == "must") with(f.withShipMode("none")).copy(combine = null) else copy(form = f)
    }

    fun mode(mode: String): TemplateDraft = with(form.withShipMode(mode)).copy(combine = if (mode == "costs") combine else null)
    fun rows(rows: List<ShipRow>): TemplateDraft = with(form.withShipping(rows))
    fun addRow(): TemplateDraft = rows(form.shipping + ShipRow())

    /** A cost taken off goes with its own delivery time; the last one takes combined shipping with it. */
    fun removeRow(i: Int): TemplateDraft {
        val rest = form.shipping.filterIndexed { j, _ -> j != i }
        return copy(form = form.withShipping(rest), times = times.filterIndexed { j, _ -> j != i }, combine = if (rest.isEmpty()) null else combine)
    }

    fun time(i: Int, key: String): TemplateDraft =
        copy(times = TemplateLines.timeRows(form.flag("ship_free"), form.shipping.size, times).mapIndexed { j, t -> if (j == i) key else t })

    /** As it would be kept, for how a listing on it would read. */
    val asKept: ShippingTemplate
        get() = ShippingTemplate(id ?: 0, name, pickup, form.flag("ship_free"), options, form.flag("ship_arrange"), form.text("ship_per").ifEmpty { "item" },
            combine?.let { if (it.isBlank()) 0.0 else it.toDoubleOrNull() }, 0, handling.toIntOrNull(), cutoff, times)

    /** As the API takes it: what's typed as it is, so what's wrong with it is said in the website's words. */
    val json: JsonObject
        get() = buildJsonObject {
            id?.let { put("id", it) }
            put("name", name.trim().split(Regex("""\s+""")).joinToString(" "))
            put("pickup", pickup)
            put("ship_free", form.flag("ship_free"))
            put("ship_arrange", form.flag("ship_arrange"))
            put("shipping", form.values["shipping"] ?: buildJsonArray { })
            put("ship_per", if (form.text("ship_per") == "order") "order" else "item")
            val typed = combine?.trim()
            put("combine", when {
                typed == null -> JsonNull
                typed.isEmpty() -> JsonPrimitive(0)
                else -> typed.toDoubleOrNull()?.let(::JsonPrimitive) ?: JsonPrimitive(typed)
            })
            put("handling", handling.toIntOrNull()?.let(::JsonPrimitive) ?: JsonNull)
            put("cutoff", cutoff)
            put("times", buildJsonArray { times.forEach { add(JsonPrimitive(it)) } })
        }

    companion object {
        /** A new one, as the website starts it ([blank]: BLANK_TEMPLATE). */
        fun blank(blank: JsonObject): TemplateDraft {
            val f = ListingForm(blank)
            return TemplateDraft(null, "", ListingForm(blank.filterKeys { it in FORM }), null, "", f.text("cutoff").ifEmpty { "12:00" })
        }

        /** One of theirs, to change. */
        fun of(t: ShippingTemplate): TemplateDraft {
            val rows = t.shipping.map { ShipRow(BuyLines.jsText(it.label), ListingForm.plainCost(it.cost), it.dest) }
            val form = ListingForm().with("pickup", t.pickup).with("ship_free", t.shipFree).with("ship_arrange", t.shipArrange).with("ship_per", t.shipPer).withShipping(rows)
            return TemplateDraft(t.id, t.name, form, t.combine?.let(ShipLines::costText), t.handling?.toString().orEmpty(), t.cutoff ?: "12:00",
                TemplateLines.timeRows(t.shipFree, rows.size, t.times ?: emptyList()))
        }

        private val FORM = setOf("pickup", "ship_free", "shipping", "ship_arrange", "ship_per")
    }
}

// ---- the calls (/api/seller/shipping-templates)

suspend fun TyrebiterApi.shippingTemplates(listings: Boolean = false): ShippingTemplates =
    decode(ShippingTemplates.serializer(), call("GET", "/api/seller/shipping-templates" + if (listings) "?listings=1" else ""))

private suspend fun TyrebiterApi.changeTemplates(body: JsonObject): TemplateChange =
    decode(TemplateChange.serializer(), call("POST", "/api/seller/shipping-templates", body))

/** Saves one: every listing on it without a bid or a sale changes with it. [parcel] is what it's sent in ([JsonNull] takes it
 *  away; left out, it stays as it is). */
suspend fun TyrebiterApi.saveTemplate(t: TemplateDraft, parcel: JsonElement? = null): TemplateChange =
    changeTemplates(buildJsonObject { put("op", "save"); put("template", if (parcel == null) t.json else JsonObject(t.json + ("parcel" to parcel))) })

/** Deletes one: its listings keep their shipping as it is. */
suspend fun TyrebiterApi.deleteTemplate(id: Long): TemplateChange = changeTemplates(buildJsonObject { put("op", "delete"); put("id", id) })

/** Puts one on these listings; those with a bid or a sale keep their own. */
suspend fun TyrebiterApi.useTemplate(id: Long, lots: List<Long>): TemplateChange =
    changeTemplates(buildJsonObject { put("op", "apply"); put("id", id); put("lots", buildJsonArray { lots.forEach { add(JsonPrimitive(it)) } }) })
