package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Duration
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

// List an item in the app (migration 52; phase 3, part 3), the iPhone app's in Kotlin and the website's own steps: the
// category and kind, the details, photos, the price (an auction, or an asking price: migration 64), pick-up and payment,
// then the seller's promises and how it's shown, paid from the balance. A draft is the website's form as it is: the API
// checks every step as it's saved, in the website's words, so the app never checks one its own way.

// ---- the words (shared.json "words.sell", exported from src/lib)

/** A field of the details step as the app draws it (exported from detailFields() and LIST_WORDS). */
@Serializable
data class ListField(
    val key: String = "", val label: String = "", val input: String = "text", val choices: List<Choice> = emptyList(),
    val placeholder: String = "", val hint: String = "", val max: Int? = null,
)

/** How it's sold: an auction, or an asking price, with what each means. */
@Serializable
data class SaleKindWords(val key: String = "", val label: String = "", val detail: String = "")

/** One of the seller's promises (MARKET_SELLER_ACKS: never typed into an app). */
@Serializable
data class SellerAck(val key: String = "", val text: String = "")

/** A package (what it does, and the extras it includes) and an extra. */
@Serializable
data class PackageWords(val key: String = "", val name: String = "", val does: List<String> = emptyList(), val includes: List<String> = emptyList())

@Serializable
data class ExtraWords(val key: String = "", val name: String = "", val does: String = "")

/** Selling's words (src/lib/sellWords.ts, listItem.ts, listingPlans.ts): each step's, each category's kinds and fields. */
@Serializable
data class SellWords(
    val list: WordSet = WordSet(),
    val plan: WordSet = WordSet(),
    val gate: WordSet = WordSet(),
    val done: WordSet = WordSet(),
    val photos: WordSet = WordSet(),
    /** List an item's headings and links (LIST_PAGE): a new listing, theirs, or editing it once it's live. */
    val page: WordSet = WordSet(),
    val steps: List<Choice> = emptyList(),
    val saleKinds: List<SaleKindWords> = emptyList(),
    /** The kinds each category sells by (saleKindsFor()): parts and accessories by auction or Buy Now only, the rest by
     *  auction or with an asking price (migration 89), and the most a Buy Now only listing holds. */
    val kindsFor: Map<String, List<String>> = emptyMap(),
    val quantityMax: Int = 1000,
    val pickups: List<Choice> = emptyList(),
    val payMethods: List<Choice> = emptyList(),
    val states: List<String> = listOf("QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"),
    val kinds: Map<String, List<Choice>> = emptyMap(),
    val ones: Map<String, String> = emptyMap(),
    /** A kind with a picture of its own among the suggested categories (KIND_ART: a ute for a ute, not a car). */
    val kindArt: Map<String, String> = emptyMap(),
    /** An example title for parts and gear, category by category (migration 155). */
    val titleExamples: Map<String, String> = emptyMap(),
    val fields: Map<String, List<ListField>> = emptyMap(),
    val acks: List<SellerAck> = emptyList(),
    val blank: JsonObject = JsonObject(emptyMap()),
    val packages: List<PackageWords> = emptyList(),
    val extras: List<ExtraWords> = emptyList(),
    val runDaysMin: Int = 2,
    val runDaysMax: Int = 30,
    val defaultRunDays: Int = 14,
    val defaultEndHour: Int = 19,
    val subtitleMax: Int = 50,
    val classifiedBand: Int = 4,
    val partsBand: Int = 3,
    val dayChips: List<Int> = listOf(3, 5, 7, 10, 14, 21, 30),
    val hourChips: List<Int> = listOf(9, 12, 17, 18, 19, 20, 21),
    /** Shipping, one of the reference site's ways (migration 90): free, the seller's costs, arranged after the sale, or none; each
     *  item's or the order's on a Buy Now only listing of several; and how many costs at most. */
    val shipModes: List<Choice> = emptyList(),
    val shipPers: List<Choice> = emptyList(),
    val shipMax: Int = 10,
    /** Price tests (migration 145): the plan picker's usual price beside a member's own, and its line (PRICE_TEST_WORDS). */
    val priceTest: WordSet = WordSet(),
) {
    /** The extras a package already includes (listing_included()). */
    fun included(pkg: String): List<String> = packages.firstOrNull { it.key == pkg }?.includes ?: emptyList()
    /** A step's label ("Pick-up & payment"). */
    fun step(key: String): String = steps.firstOrNull { it.id == key }?.label ?: key
    /** How a category can be sold, in the website's order (saleKindsFor()): never an asking price for parts, and Buy Now
     *  only for nothing else (migration 89). Whether a category is parts is the shared category's own `parts`. */
    fun saleKinds(parts: Boolean): List<SaleKindWords> =
        (kindsFor[if (parts) "parts" else "other"] ?: saleKinds.map { it.key }).mapNotNull { k -> saleKinds.firstOrNull { it.key == k } }
}

// ---- a draft

/**
 * What the seller fills in, kept as the website's form is (its keys and values as the API sends them), so a new field on
 * the website never stops the app sending the rest.
 */
data class ListingForm(val values: Map<String, JsonElement> = emptyMap()) {
    /** The text of a field (a number shows as the website writes it). */
    fun text(key: String): String {
        val v = values[key] as? JsonPrimitive ?: return ""
        if (v.isString) return v.content
        return v.doubleOrNull?.let { MemberWords.plain(it) } ?: ""
    }

    fun with(key: String, text: String) = copy(values = values + (key to JsonPrimitive(text)))
    fun flag(key: String): Boolean = (values[key] as? JsonPrimitive)?.booleanOrNull ?: false
    fun with(key: String, flag: Boolean) = copy(values = values + (key to JsonPrimitive(flag)))
    fun list(key: String): List<String> = (values[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    fun with(key: String, list: List<String>) = copy(values = values + (key to JsonArray(list.map { JsonPrimitive(it) })))

    /** The shipping prices, as they're typed (a cost that isn't a number is left out by the API, as the website's cleanShipping()). */
    val shipping: List<Pair<String, String>>
        get() = (values["shipping"] as? JsonArray)?.map { o ->
            val obj = o as? JsonObject
            val cost = obj?.get("cost") as? JsonPrimitive
            ((obj?.get("label") as? JsonPrimitive)?.contentOrNull ?: "") to (if (cost == null) "" else if (cost.isString) cost.content else cost.doubleOrNull?.let { MemberWords.plain(it) } ?: "")
        } ?: emptyList()

    fun withShipping(list: List<Pair<String, String>>) =
        copy(values = values + ("shipping" to JsonArray(list.map { (label, cost) -> buildJsonObject { put("label", label); put("cost", cost) } })))

    /** Which way it ships (the website's shipMode()): free, the seller's costs, arranged after the sale, or none. */
    val shipMode: String get() = if (flag("ship_free")) "free" else if (shipping.isNotEmpty()) "costs" else if (flag("ship_arrange")) "later" else "none"

    /** Choosing a way to ship: free on its own, costs (one to fill in, if there are none), arranged after the sale, or none. */
    fun withShipMode(mode: String): ListingForm {
        val f = with("ship_free", mode == "free").with("ship_arrange", mode == "later")
        return f.withShipping(if (mode == "costs") shipping.ifEmpty { listOf("" to "") } else emptyList())
    }

    val category: String get() = text("category")
    val json: JsonObject get() = JsonObject(values)
}

/** A photo of a draft: its id, where it's kept and its address, and its place (0 is the cover). */
@Serializable
data class ListingPhoto(val id: String = "", val path: String = "", val sort: Int = 0, val url: String = "")

/** The account a seller's buyers pay into, from their last listing (they check it on the last step). */
@Serializable
data class SellerBank(val name: String = "", val bsb: String = "", val account: String = "", val payid: String = "")

/** A live listing until its first bid (migration 57): "open", "bids" or "closed", what stays, and when it closes. */
@Serializable
data class EditState(val state: String? = null, val locks: List<String> = emptyList(), val closes: String? = null)

@Serializable
private data class DraftAnswer(
    val id: Long, val status: String = "draft", val form: JsonObject = JsonObject(emptyMap()), val photos: List<ListingPhoto> = emptyList(),
    val confirmed: Boolean = false, val address: String = "", val addressNotes: String = "", val bank: SellerBank? = null,
    val mediaMax: Int = 10, val edit: EditState? = null, val video: String? = null, val videoStore: Boolean = false,
)

/** A listing of theirs as List an item opens it: the form, its photos, its promises, the private address and account. */
data class ListingDraft(
    val id: Long, val status: String, val form: ListingForm, val photos: List<ListingPhoto>, val confirmed: Boolean, val address: String,
    val addressNotes: String, val bank: SellerBank?, val mediaMax: Int, val edit: EditState?,
    /** Its YouTube video's id (migration 124), and whether this seller has a store on show (a car part's video is a store's). */
    val video: String? = null, val videoStore: Boolean = false,
)

/**
 * The last step's answers: the promises ticked, the seller terms, where it is and the account (an auction only), a member
 * name. Whether a business is selling (with its ABN and GST) is the seller's membership (migration 87), never sent here.
 */
data class ListingConfirm(
    val acknowledgements: List<String>, val agree: Boolean, val address: String = "", val addressNotes: String = "", val bank: SellerBank = SellerBank(),
    val memberName: String = "",
)

// ---- how it's shown (migration 47)

/** A package and the extras paid for on top of it. */
data class ListingPlan(val pkg: String = "basic", val extras: List<String> = emptyList()) {
    val json: JsonObject get() = buildJsonObject { put("package", pkg); put("extras", buildJsonArray { extras.forEach { add(JsonPrimitive(it)) } }) }
}

@Serializable
internal data class PlanAnswer(
    val lotId: Long, val status: String = "draft", val state: String? = null, val band: Int = 0, val bandText: String = "",
    val current: JsonObject? = null, val paid: JsonElement? = null, val hasPaid: Boolean = false, val runDays: Int? = null, val endHour: Int? = null,
    val subtitle: String? = null, val balance: JsonElement? = null, val authenticated: Boolean = false, val asking: Boolean = false,
    val packagePrices: Map<String, JsonElement> = emptyMap(), val extraPrices: Map<String, JsonElement> = emptyMap(), val prices: JsonObject? = null,
    val autobiller: JsonObject? = null, val usualPackagePrices: Map<String, JsonElement>? = null, val usualExtraPrices: Map<String, JsonElement>? = null,
    val test: PriceTestSaw? = null,
)

/** The plan picker's view of a listing (GET /api/listing-fee?lotId=): its band, its own prices, what it has and has paid. */
data class PlanView(
    val lotId: Long, val status: String, val state: String?, val band: Int, val bandText: String, val current: ListingPlan, val paid: Double,
    val hasPaid: Boolean, val runDays: Int?, val endHour: Int?, val subtitle: String?, val balance: Double, val authenticated: Boolean,
    val asking: Boolean, val packagePrices: Map<String, Double>, val extraPrices: Map<String, Double>, val classifiedDays: Int,
    /** Autobiller (migration 133): while it's on, how far below zero a fee paid from the balance can take it (0 while it's off). */
    val autobillerRoom: Double = 0.0,
    /** A price test (migration 145): the usual prices while one changes any of the member's own, and what the picker says of it. */
    val usualPackagePrices: Map<String, Double>? = null,
    val usualExtraPrices: Map<String, Double>? = null,
    val test: PriceTestSaw? = null,
) {
    /** What the balance can pay: what's on it, and while Autobiller's on, how far below zero a fee can take it. */
    val spendable: Double get() = balance + autobillerRoom
}

/** What paying for a plan did: live now, or paid and not live yet (and why). */
@Serializable
data class PlanPaid(val live: Boolean = false, val liveError: String? = null)

/** A number the database may send as a number or as text ("20.00"). */
private fun amount(e: JsonElement?): Double? = (e as? JsonPrimitive)?.let { p -> p.doubleOrNull ?: p.contentOrNull?.trim()?.toDoubleOrNull() }

/** The plan rules the picker adds up with (listingPlans.ts' cleanPlan, planPrice, planHas, planMore, mergePlan). */
object Plans {
    val packageKeys = listOf("basic", "standard", "premium")
    val extraKeys = listOf("subtitle", "highlight", "feature")

    /** A known package, and only the extras it doesn't already include, once each, in order. */
    fun clean(p: ListingPlan, included: (String) -> List<String>): ListingPlan {
        val pkg = if (p.pkg in packageKeys) p.pkg else "basic"
        val inc = included(pkg)
        return ListingPlan(pkg, p.extras.filter { it in extraKeys && it !in inc }.distinct().sorted())
    }

    /** What a plan costs, GST included (listing_price()). */
    fun price(p: ListingPlan, packagePrices: Map<String, Double>, extraPrices: Map<String, Double>, included: (String) -> List<String>): Double {
        val c = clean(p, included)
        val total = (packagePrices[c.pkg] ?: 0.0) + c.extras.sumOf { extraPrices[it] ?: 0.0 }
        return MemberWords.jsRound(total * 100) / 100
    }

    /** Everything a plan gives: its package's own extras and the ones paid for. */
    fun has(p: ListingPlan, extra: String, included: (String) -> List<String>): Boolean {
        val c = clean(p, included)
        return extra in included(c.pkg) || extra in c.extras
    }

    private fun rank(k: String) = packageKeys.indexOf(k).coerceAtLeast(0)

    /** Does a plan give more than a listing has (a better package, or an extra it doesn't have)? */
    fun more(current: ListingPlan, next: ListingPlan, included: (String) -> List<String>): Boolean {
        val c = clean(current, included)
        val n = clean(next, included)
        return rank(n.pkg) > rank(c.pkg) || n.extras.any { !has(c, it, included) && it !in included(n.pkg) }
    }

    /** A live or paid-for listing is never moved down: what's asked for, plus everything it already has. */
    fun merge(current: ListingPlan, next: ListingPlan, included: (String) -> List<String>): ListingPlan {
        val c = clean(current, included)
        val n = clean(next, included)
        return clean(ListingPlan(if (rank(n.pkg) >= rank(c.pkg)) n.pkg else c.pkg, n.extras + c.extras), included)
    }
}

// ---- the website's sentences with a number or a name in them (held by tests/fixtures/words/app.json)

object SellLines {
    /** "What kind of car?" */
    fun kind(one: String) = "What kind of $one?"

    fun photosLine(max: Int, one: String, parts: Boolean) =
        "Up to $max. The first one is the cover in search. Good light, the whole $one, then close-ups of anything a buyer should see" +
            (if (parts) ", including any labels and part numbers" else ", including any damage, the dash and the tyres") + "."

    fun photosMost(max: Int) = "That's the most this listing can have ($max)."
    fun adding(n: Int) = "Adding $n…"
    fun showPhoneHint(mobile: String) = "${if (mobile.isEmpty()) "" else "$mobile. "}Only signed-in members see it. Buyers can always email you through Tyrebiter instead."
    /** A mobile number as a listing shows it ("0412 345 678"), as the website's phoneShown(); anything else as it is. */
    fun phoneShown(raw: String): String {
        val d = raw.filter { it in '0'..'9' }
        val local = if (d.startsWith("61") && d.length == 11) "0" + d.substring(2) else d
        return if (local.length == 10 && local.startsWith("04")) "${local.substring(0, 4)} ${local.substring(4, 7)} ${local.substring(7)}" else raw.trim()
    }

    fun askingRuns(days: Int) = "It runs $days days from when you list it. Take it down from My listings as soon as it's sold."
    fun days(d: Int, usual: Int) = "$d days${if (d == usual) " (most choose this)" else ""}"
    fun closesLine(whenText: String) = "Listed now, it closes $whenText. A bid in the last 2 minutes adds 2 minutes, so nobody is sniped."

    // a live listing, changed until the first bid (migration 57)
    fun kindLive(label: String, one: String) = "$label: what kind of $one?"
    fun closesLive(whenText: String) = "It closes $whenText. How long it runs and when it closes can't change once it's live."
    /** LIST_WORDS.closesBuy(): when a Buy Now only listing closes, if they haven't all sold first (migration 89). */
    fun closesBuy(whenText: String) = "Listed now, it closes $whenText, or as soon as they've all sold."
    fun saved(paid: String?, closes: String?) =
        "Saved: your listing shows the changes now.${if (paid != null) " $paid came off your balance; the tax invoice is in My listings." else ""}${if (closes != null) " It now closes $closes." else ""}"
    fun payAndSave(due: Double) = "Pay ${MemberWords.moneyAuto(due)} and save"
    fun takeTitle(t: String) = "Use “$t”"
    fun titleExample(example: String?, suggestion: String?) = example ?: suggestion?.takeIf { it.isNotEmpty() } ?: "2018 Toyota HiLux SR5"

    /** A title from the details, the way the reference site titles a vehicle ("2018 Toyota HiLux SR5"); none for parts. */
    fun suggestTitle(year: String, make: String, model: String, variant: String, parts: Boolean): String {
        if (parts) return ""
        val joined = listOf(year, make, model, variant).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ")
        return if (joined.length > 80) joined.substring(0, 80) else joined
    }

    /** "7pm", "12am", "12pm". */
    fun hourLabel(h: Int): String {
        val v = ((h % 24) + 24) % 24
        return "${(v + 11) % 12 + 1}${if (v < 12) "am" else "pm"}"
    }

    /**
     * When a listing goes live at [start] and closes (listing_close_at(), to the minute): its days on from the day it starts,
     * at its hour, on its state's own clock; never within a day of going live.
     */
    fun closeAt(start: Instant, days: Int?, hour: Int?, zone: Zone): Instant {
        val tz = runCatching { ZoneId.of(zone.tz) }.getOrDefault(ZoneId.of("Australia/Brisbane"))
        var d = days ?: 14
        if (d == 0) d = 14
        d = d.coerceIn(2, 30)
        val h = (hour ?: 19).coerceIn(0, 23)
        val day = start.atZone(tz).toLocalDate().plusDays(d.toLong())
        var t = ZonedDateTime.of(day, LocalTime.of(h, 0), tz).toInstant()
        if (t.isBefore(start.plus(Duration.ofDays(1)))) t = t.plus(Duration.ofDays(1))
        return t
    }

    // the plan picker's (PLAN_WORDS)

    fun planClosesLine(whenText: String) =
        "It goes live as soon as you list it. Listed now, it closes $whenText. A bid in the last 2 minutes adds 2 minutes, so nobody is sniped."
    fun planAskingLine(days: Int) =
        "It goes live as soon as you list it, with your asking price, for $days days. Buyers ring or email you; take it down once it's sold."
    fun pricedFor(band: String) = "(priced for $band)"
    fun included(pkg: String) = "included in $pkg"
    fun subtitleHint(max: Int) = "Up to $max characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter."
    fun due(due: Double) = if (due > 0) "To pay now" else "Nothing to pay"
    fun fromBalance(balance: String) = "From my balance ($balance)"
    fun balanceShort(balance: String) = "Your balance has $balance."
    fun go(due: Double, fromBalance: Boolean, live: Boolean): String =
        if (due > 0) "Pay ${MemberWords.moneyAuto(due)}${if (fromBalance) " from my balance" else " by card"}${if (live) " to promote it" else " and list it"}"
        else if (live) "Save the subtitle" else "List it now"
    fun notLive(why: String) = "Paid. It isn't live yet: $why"
}

// ---- the calls

/** GET /api/listings?id=: a listing of theirs as List an item opens it. */
suspend fun TyrebiterApi.listingDraft(id: Long): ListingDraft {
    val a = decode(DraftAnswer.serializer(), call("GET", "/api/listings?id=$id"))
    return ListingDraft(a.id, a.status, ListingForm(a.form), a.photos.sortedBy { it.sort }, a.confirmed, a.address, a.addressNotes, a.bank, a.mediaMax, a.edit,
        VideoWords.checked(a.video), a.videoStore)
}

/** Saves the draft (a new one without an id), checked by the API up to the step they're on: its id. */
suspend fun TyrebiterApi.saveListing(id: Long?, step: String, form: ListingForm): Long {
    val text = call("POST", "/api/listings", buildJsonObject {
        put("op", "save"); put("step", step); put("form", form.json)
        if (id != null) put("id", id)
    })
    return TyrebiterApi.json.parseToJsonElement(text).jsonObject["id"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: throw ApiFailure(200, ApiFailure.FALLBACK)
}

/** A live listing's change, saved (seller_edit_listing()): what a higher price band cost, and when it closes now. */
@Serializable
data class EditSaved(
    val paid: Double = 0.0,
    @SerialName("ends_at") val endsAt: String? = null,
    /** Saved in the last minutes before the close, so the close moved back, as a bid's would. */
    val extended: Boolean = false,
)

/**
 * Saves a change to their live listing until its first bid (migration 57), every part together, checked by the API in the
 * website's words. A higher price band is refused with code "edit_fee" and the amount `due`; sent back as `pay`, it comes
 * off their balance.
 */
suspend fun TyrebiterApi.saveEdit(id: Long, form: ListingForm, pay: Double? = null): EditSaved =
    decode(EditSaved.serializer(), call("POST", "/api/listings", buildJsonObject {
        put("op", "edit")
        put("id", id)
        put("form", form.json)
        if (pay != null && pay > 0) put("pay", pay)
    }))

/** The promises, the seller terms, where it is and the account the buyer pays (an auction only), and a member name. */
suspend fun TyrebiterApi.confirmListing(id: Long, c: ListingConfirm) {
    call("POST", "/api/listings", buildJsonObject {
        put("op", "confirm"); put("id", id); put("acknowledgements", buildJsonArray { c.acknowledgements.forEach { add(JsonPrimitive(it)) } }); put("agree", c.agree)
        put("address", c.address); put("addressNotes", c.addressNotes)
        put("bank", buildJsonObject { put("name", c.bank.name); put("bsb", c.bank.bsb); put("account", c.bank.account); put("payid", c.bank.payid) })
        put("memberName", c.memberName)
    })
}

/** Deletes a draft they don't want. */
suspend fun TyrebiterApi.deleteListing(id: Long) { call("POST", "/api/listings", buildJsonObject { put("op", "delete"); put("id", id) }) }

/** Adds a photo (a JPEG the app has redrawn, so where and when it was taken stays on the phone; the API strips it again). */
suspend fun TyrebiterApi.addListingPhoto(lotId: Long, jpeg: ByteArray): ListingPhoto {
    val body = MultipartBody.Builder().setType(MultipartBody.FORM)
        .addFormDataPart("lotId", lotId.toString())
        .addFormDataPart("file", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
        .build()
    val photo = TyrebiterApi.json.parseToJsonElement(callBody("POST", "/api/listings/photos", body)).jsonObject["photo"] ?: throw ApiFailure(200, ApiFailure.FALLBACK)
    return TyrebiterApi.json.decodeFromJsonElement(ListingPhoto.serializer(), photo)
}

suspend fun TyrebiterApi.removeListingPhoto(lotId: Long, id: String) { call("DELETE", "/api/listings/photos", buildJsonObject { put("lotId", lotId); put("id", id) }) }

/** The photos in a new order (the first is the cover). */
suspend fun TyrebiterApi.orderListingPhotos(lotId: Long, order: List<String>) {
    call("PUT", "/api/listings/photos", buildJsonObject { put("lotId", lotId); put("order", buildJsonArray { order.forEach { add(JsonPrimitive(it)) } }) })
}

/** How long an asking price runs (/api/app/config's prices.classified_days): 90 if it can't be read. */
suspend fun TyrebiterApi.classifiedDays(): Int = try {
    val prices = TyrebiterApi.json.parseToJsonElement(call("GET", "/api/app/config")).jsonObject["prices"] as? JsonObject
    amount(prices?.get("classified_days"))?.takeIf { it > 0 }?.toInt() ?: 90
} catch (c: kotlinx.coroutines.CancellationException) {
    throw c
} catch (_: Exception) {
    90
}

/** GET /api/listing-fee?lotId=: the plan picker's view of a listing of theirs. */
suspend fun TyrebiterApi.planView(lotId: Long): PlanView = planViewOf(decode(PlanAnswer.serializer(), call("GET", "/api/listing-fee?lotId=$lotId")))

/** The plan picker's answer as the picker reads it: its own prices, and while a price test (migration 145) changes any
 *  of them, the usual ones beside them and what it says of it. */
internal fun planViewOf(a: PlanAnswer): PlanView {
    val current = ListingPlan(
        (a.current?.get("package") as? JsonPrimitive)?.contentOrNull ?: "basic",
        (a.current?.get("extras") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(),
    )
    val days = amount(a.prices?.get("classified_days")) ?: 0.0
    return PlanView(
        a.lotId, a.status, a.state, a.band, a.bandText, current, amount(a.paid) ?: 0.0, a.hasPaid, a.runDays, a.endHour, a.subtitle,
        amount(a.balance) ?: 0.0, a.authenticated, a.asking, a.packagePrices.mapNotNull { (k, v) -> amount(v)?.let { k to it } }.toMap(),
        a.extraPrices.mapNotNull { (k, v) -> amount(v)?.let { k to it } }.toMap(), if (days > 0) days.toInt() else 90,
        autobillerRoom(a.autobiller),
        a.usualPackagePrices?.mapNotNull { (k, v) -> amount(v)?.let { k to it } }?.toMap(),
        a.usualExtraPrices?.mapNotNull { (k, v) -> amount(v)?.let { k to it } }?.toMap(),
        a.test,
    )
}

/** Autobiller's room in the plan picker's answer: how far below zero a fee can take the balance while it's on, else 0. */
internal fun autobillerRoom(a: JsonObject?): Double {
    val on = (a?.get("on") as? JsonPrimitive)?.booleanOrNull == true
    val room = if (on) amount(a?.get("room")) ?: 0.0 else 0.0
    return if (room.isFinite() && room > 0) room else 0.0
}

/** Pays for a plan from the balance (how long it runs and its subtitle as [options]): live now, or why not yet. */
suspend fun TyrebiterApi.payPlan(lotId: Long, plan: ListingPlan, options: JsonObject?): PlanPaid =
    decode(PlanPaid.serializer(), call("POST", "/api/listing-fee", buildJsonObject {
        put("lotId", lotId); put("plan", plan.json); put("options", options ?: JsonNull); put("method", "balance")
    }))
