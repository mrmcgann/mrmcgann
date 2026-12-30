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
    /** What it starts as, and what each choice means, said under them ("New or used": migration 168). */
    val start: String = "", val hints: Map<String, String> = emptyMap(),
) {
    /** The choices this member has: only a business has a demonstrator. */
    fun choices(business: Boolean): List<Choice> = if (business) choices else choices.filter { !it.business }
}

/** How it's sold: an auction, or an asking price, with what each means. */
@Serializable
data class SaleKindWords(val key: String = "", val label: String = "", val detail: String = "")

/** One of the seller's promises (MARKET_SELLER_ACKS: never typed into an app). */
@Serializable
data class SellerAck(val key: String = "", val text: String = "")

/** A package (what it does, and the extras it includes) and an extra. */
@Serializable
data class PackageWords(
    val key: String = "", val name: String = "", val does: List<String> = emptyList(), val includes: List<String> = emptyList(),
    /** What its background check covers on a vehicle (migration 157). */
    val check: String? = null,
)

@Serializable
data class ExtraWords(val key: String = "", val name: String = "", val does: String = "")

/** A dealer package's words in the plan picker: each level's name, the line while it's this listing's and while it would be,
 *  and what's paid already (coveredLine(), held by app.json's cases). */
@Serializable
data class CoveredWords(val levels: Map<String, String> = emptyMap(), val paid: String = "", val now: String = "", val then: String = "") {
    fun line(c: PlanCovered): String =
        MemberWords.fill(if (c.now) now else then, mapOf("name" to levels[c.tier].orEmpty(), "used" to "${c.used ?: 0}", "limit" to "${c.limit ?: 0}"))
    /** "Your Premium dealer package". */
    fun paidBy(tier: String): String = MemberWords.fill(paid, mapOf("name" to levels[tier].orEmpty()))
}

/** Monthly invoicing's words in the apps (shared.json words.invoicing): its name in the menu, and paying on the account
 *  (accountPay's cases in app.json). */
@Serializable
data class InvoicingWords(val title: String = "", val menu: Map<String, String> = emptyMap(), val pay: Map<String, String> = emptyMap()) {
    operator fun get(key: String): String = pay[key].orEmpty()
    private fun money(key: String, blank: String, n: Double) = MemberWords.fill(this[key], mapOf(blank to MemberWords.moneyAuto(n)))
    /** "Put $49 on my account and list it". */
    fun go(due: Double, live: Boolean): String = money(if (live) "goLive" else "go", "due", due)
    fun full(room: Double): String = money("full", "room", maxOf(room, 0.0))
    fun edit(due: Double): String = money("edit", "due", due)
    fun onInvoice(number: String): String = MemberWords.fill(this["onInvoice"], mapOf("number" to number))
}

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
    /** A dealer package that covers a listing (migration 75), in the plan picker. */
    val covered: CoveredWords = CoveredWords(),
    /** Listing it again free, and an asking price's renewal, with their blanks (RELIST_WORDS). */
    val relist: WordSet = WordSet(),
    /** How an asking price shows, for a dealer with a package (migration 164): the price step's choice (PRICE_STEP). */
    val priceStep: PriceStepWords = PriceStepWords(),
) {
    /** What a package does, with what its background check covers on a vehicle while they're on (migration 157): money owing
     *  too with Standard and Premium, while it can be read (packageCheck()). */
    fun does(p: PackageWords, checks: PlanChecks?): List<String> {
        if (checks == null) return p.does
        return p.does + listOfNotNull(if (checks.owing) p.check else packages.firstOrNull { it.key == "basic" }?.check)
    }
    /** The extras a listing is offered: the promotions, and the money owing check where there is one. */
    fun offered(checks: PlanChecks?): List<ExtraWords> = extras.filter { it.key != Plans.CHECK_EXTRA || checks?.owing == true }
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

    /** Choosing new, a demonstrator or used (pickCondition(); [asks]: the details its category asks for): something new has
     *  never been registered, so that's answered with it while it hasn't been. */
    fun picked(condition: String, asks: List<ListField>): ListingForm {
        val f = with("condition", condition)
        return if (condition == "new" && f.text("registration").isEmpty() && asks.any { it.key == "registration" }) f.with("registration", "unregistered") else f
    }

    /** The shipping costs, as they're typed (one without a name or a price is refused by the API, in the website's words). */
    val shipping: List<ShipRow>
        get() = (values["shipping"] as? JsonArray)?.map { o ->
            val obj = o as? JsonObject
            ShipRow((obj?.get("label") as? JsonPrimitive)?.contentOrNull ?: "", plainCost(obj?.get("cost")), ShipLines.destOf((obj?.get("to") as? JsonPrimitive)?.contentOrNull))
        } ?: emptyList()

    fun withShipping(list: List<ShipRow>) = copy(values = values + ("shipping" to JsonArray(list.map { r ->
        buildJsonObject {
            put("label", r.label)
            put("cost", r.cost)
            r.to?.let { put("to", it) }
        }
    })))

    /** Which way it ships (the website's shipMode()): free, the seller's costs, arranged after the sale, or none. */
    val shipMode: String get() = if (flag("ship_free")) "free" else if (shipping.isNotEmpty()) "costs" else if (flag("ship_arrange")) "later" else "none"

    /** Choosing a way to ship: free on its own, costs (one to fill in, if there are none), arranged after the sale, or none. */
    fun withShipMode(mode: String): ListingForm {
        val f = with("ship_free", mode == "free").with("ship_arrange", mode == "later")
        return f.withShipping(if (mode == "costs") shipping.ifEmpty { listOf(ShipRow()) } else emptyList())
    }

    /** A shipping template chosen (migration 92): its pick-up and shipping, as the listing's. */
    fun with(t: ShippingTemplate): ListingForm {
        val d = TemplateDraft.of(t).form
        return copy(values = values + d.values)
    }

    val category: String get() = text("category")
    val json: JsonObject get() = JsonObject(values)

    companion object {
        /** A cost as it's shown in its box: what was typed, or a number as money (costText()). */
        fun plainCost(cost: JsonElement?): String {
            val c = cost as? JsonPrimitive ?: return ""
            return if (c.isString) c.content else ShipLines.costText(c.doubleOrNull)
        }
    }
}

/** A shipping cost as it's typed: what it's for, its price, and where it delivers to when a template says (migration 94:
 *  "AU" for Australia-wide, or one state). */
data class ShipRow(val label: String = "", val cost: String = "", val to: String? = null)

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
    val mediaMax: Int = 10, val edit: EditState? = null, val video: String? = null, val videoStore: Boolean = false, val shipTemplate: Long? = null,
    val parcel: Parcel? = null, val priceWays: List<String> = listOf("asking"),
)

/** A listing of theirs as List an item opens it: the form, its photos, its promises, the private address and account. */
data class ListingDraft(
    val id: Long, val status: String, val form: ListingForm, val photos: List<ListingPhoto>, val confirmed: Boolean, val address: String,
    val addressNotes: String, val bank: SellerBank?, val mediaMax: Int, val edit: EditState?,
    /** Its YouTube video's id (migration 124), and whether this seller has a store on show (a car part's video is a store's). */
    val video: String? = null, val videoStore: Boolean = false,
    /** The shipping template it's on (migration 92), or null: its shipping's its own. */
    val shipTemplate: Long? = null,
    /** What it's sent in, for a courier's prices (migration 162). */
    val parcel: Parcel? = null,
    /** The ways its price can show (migration 164): "asking" for everyone, more for a dealer with a package. */
    val priceWays: List<String> = listOf("asking"),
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
    val autopay: JsonObject? = null, val usualPackagePrices: Map<String, JsonElement>? = null, val usualExtraPrices: Map<String, JsonElement>? = null,
    val test: PriceTestSaw? = null, val cards: List<SavedCard> = emptyList(), val account: PlanAccount? = null, val covered: PlanCovered? = null,
    val background: PlanChecks? = null,
)

/** What a listing's price does about a vehicle's background check: whether money owing can be read for it (an extra on
 *  Basic, included in the others: migration 157), and whether what's about to be paid has a check built in ([pays]), or it
 *  costs nothing and keeps its last one, read [at] (migration 159; null for one that's listed already). [price] is what
 *  another one costs. */
@Serializable
data class PlanChecks(val owing: Boolean = false, val pays: Boolean? = null, val at: String? = null, val price: Double? = null)

/** Monthly invoicing (migration 82), for a business that has it: whether it's on hold, and what's left before its limit
 *  (null: no limit). */
@Serializable
data class PlanAccount(val hold: Boolean = false, val room: Double? = null)

/** A dealer package that covers the listing (migration 75): its level, how much of it is in use, and whether it's this
 *  listing's already. */
@Serializable
data class PlanCovered(val tier: String = "", val used: Int? = null, val limit: Int? = null, val now: Boolean = false)

/** The plan picker's view of a listing (GET /api/listing-fee?lotId=): its band, its own prices, what it has and has paid. */
data class PlanView(
    val lotId: Long, val status: String, val state: String?, val band: Int, val bandText: String, val current: ListingPlan, val paid: Double,
    val hasPaid: Boolean, val runDays: Int?, val endHour: Int?, val subtitle: String?, val balance: Double, val authenticated: Boolean,
    val asking: Boolean, val packagePrices: Map<String, Double>, val extraPrices: Map<String, Double>, val classifiedDays: Int,
    /** How long after it first went live it's listed again free; an asking price is renewed for so many days within so many of ending. */
    val relistDays: Int = 90, val renewDays: Int = 30, val renewWindow: Int = 45,
    /** AutoPay (migration 133): while it's on, how far below zero a fee paid from the balance can take it (0 while it's off). */
    val autopayRoom: Double = 0.0,
    /** A price test (migration 145): the usual prices while one changes any of the member's own, and what the picker says of it. */
    val usualPackagePrices: Map<String, Double>? = null,
    val usualExtraPrices: Map<String, Double>? = null,
    val test: PriceTestSaw? = null,
    /** The seller's saved cards in date, the one used last first (migration 132). */
    val cards: List<SavedCard> = emptyList(),
    val account: PlanAccount? = null,
    val covered: PlanCovered? = null,
    /** A vehicle while background checks are on (migration 157); null for anything else. */
    val checks: PlanChecks? = null,
) {
    /** Never moved down: what it has, it keeps (it's live, paid for, or its dealer package's). */
    val locked: Boolean get() = status == "live" || hasPaid || covered?.now == true
    /** What the balance can pay: what's on it, and while AutoPay's on, how far below zero a fee can take it. */
    val spendable: Double get() = balance + autopayRoom
}

/** How a plan's paid for: from the balance, on the business's monthly account, with a saved card, or a new card in Stripe's
 *  own sheet. */
sealed interface PlanPay {
    data object Balance : PlanPay
    data object Account : PlanPay
    data class Saved(val card: Long) : PlanPay
    data object NewCard : PlanPay

    val isCard: Boolean get() = this is Saved || this == NewCard
}

/**
 * What paying for a plan did: live now, or paid and not live yet (and why). By card: the payment for Stripe's card sheet
 * ([clientSecret]), or a saved card's that the bank wants to check first ([authenticate]), each then [confirmPlan]; or the
 * bank's still taking it ([processing], and what to [said]).
 */
@Serializable
data class PlanPaid(
    val paid: Boolean = false, val live: Boolean = false, val liveError: String? = null,
    val clientSecret: String? = null, val intentId: String? = null, val authenticate: Boolean = false,
    val processing: Boolean = false, val said: String? = null,
)

/** A card payment looked at again once Stripe's sheet is done: whether it's in ([ok]), and live now, or why not. */
@Serializable
data class PlanConfirmed(val ok: Boolean = false, val live: Boolean = false, val liveError: String? = null)

/** A number the database may send as a number or as text ("20.00"). */
private fun amount(e: JsonElement?): Double? = (e as? JsonPrimitive)?.let { p -> p.doubleOrNull ?: p.contentOrNull?.trim()?.toDoubleOrNull() }

/** The plan rules the picker adds up with (listingPlans.ts' cleanPlan, planPrice, planHas, planMore, mergePlan). */
object Plans {
    val packageKeys = listOf("basic", "standard", "premium")
    /** The extra that isn't a promotion: whether money's owing on it, in its background check (migration 157). */
    const val CHECK_EXTRA = "owing"
    val extraKeys = listOf("subtitle", "highlight", "feature", CHECK_EXTRA)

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
    fun showPhoneHint(mobile: String) = "${if (mobile.isEmpty()) "" else "$mobile. "}Only logged-in members see it. Buyers can always email you through Tyrebiter instead."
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
    /** What a higher price band cost came off the balance, or went on a business's monthly account (migration 82). */
    fun saved(paid: String?, closes: String?, account: Boolean = false): String {
        val cost = when {
            paid == null -> ""
            account -> " $paid went on your account, on your next monthly invoice."
            else -> " $paid came off your balance; the tax invoice is in My listings."
        }
        return "Saved: your listing shows the changes now.$cost${if (closes != null) " It now closes $closes." else ""}"
    }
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
    /** Under what a plan costs: that it includes GST and where its tax invoice will be, while there's something to pay (a fee
     *  on a business's account has the monthly invoice as its tax invoice); and before it's live, listing it again. */
    fun planUnder(due: Double, onAccount: Boolean, v: PlanView, w: SellWords): String {
        val relist = when {
            v.status == "live" -> ""
            v.asking -> MemberWords.fill(w.relist["renew"], mapOf("run" to "${v.classifiedDays}", "window" to "${v.renewWindow}", "days" to "${v.renewDays}"))
            else -> MemberWords.fill(w.relist["free"], mapOf("days" to "${v.relistDays}"))
        }
        return listOf(if (due > 0) w.plan["gst"] else "", if (due > 0 && !onAccount) w.plan["taxInvoice"] else "", relist).filter { it.isNotEmpty() }.joinToString(" ")
    }
    fun included(pkg: String) = "included in $pkg"
    fun subtitleHint(max: Int) = "Up to $max characters. No phone numbers, emails or websites: buyers contact you through Tyrebiter."
    fun due(due: Double) = if (due > 0) "To pay now" else "Nothing to pay"
    fun fromBalance(balance: String) = "From my balance ($balance)"
    fun balanceShort(balance: String) = "Your balance has $balance."
    fun go(due: Double, fromBalance: Boolean, live: Boolean): String =
        if (due > 0) "Pay ${MemberWords.moneyAuto(due)}${if (fromBalance) " from my balance" else " by card"}${if (live) " to upgrade it" else " and list it"}"
        else if (live) "Save the subtitle" else "List it now"
    fun notLive(why: String) = "Paid. It isn't live yet: $why"
}

// ---- the calls

/** GET /api/listings?id=: a listing of theirs as List an item opens it. */
suspend fun TyrebiterApi.listingDraft(id: Long): ListingDraft {
    val a = decode(DraftAnswer.serializer(), call("GET", "/api/listings?id=$id"))
    return ListingDraft(a.id, a.status, ListingForm(a.form), a.photos.sortedBy { it.sort }, a.confirmed, a.address, a.addressNotes, a.bank, a.mediaMax, a.edit,
        VideoWords.checked(a.video), a.videoStore, a.shipTemplate, a.parcel, a.priceWays)
}

/** Saves the draft (a new one without an id), checked by the API up to the step they're on, on this shipping template (none
 *  takes it off): its id. [parcel] is what it's sent in ([JsonNull] takes it away; left out, it stays as it is). */
suspend fun TyrebiterApi.saveListing(id: Long?, step: String, form: ListingForm, template: Long? = null, parcel: JsonElement? = null): Long {
    val text = call("POST", "/api/listings", buildJsonObject {
        put("op", "save"); put("step", step); put("form", form.json); put("shipTemplate", template)
        if (parcel != null) put("parcel", parcel)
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
 * off their balance, or goes on a business's monthly account (the refusal says which: `account`).
 */
suspend fun TyrebiterApi.saveEdit(id: Long, form: ListingForm, template: Long? = null, parcel: JsonElement? = null, pay: Double? = null): EditSaved =
    decode(EditSaved.serializer(), call("POST", "/api/listings", buildJsonObject {
        put("op", "edit")
        put("id", id)
        put("form", form.json)
        put("shipTemplate", template)
        if (parcel != null) put("parcel", parcel)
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
    val prices = TyrebiterApi.json.parseToJsonElement(publicGet("/api/app/config", beside = true)).jsonObject["prices"] as? JsonObject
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
    fun days(key: String, usual: Int) = (amount(a.prices?.get(key)) ?: 0.0).toInt().takeIf { it > 0 } ?: usual
    return PlanView(
        a.lotId, a.status, a.state, a.band, a.bandText, current, amount(a.paid) ?: 0.0, a.hasPaid, a.runDays, a.endHour, a.subtitle,
        amount(a.balance) ?: 0.0, a.authenticated, a.asking, a.packagePrices.mapNotNull { (k, v) -> amount(v)?.let { k to it } }.toMap(),
        a.extraPrices.mapNotNull { (k, v) -> amount(v)?.let { k to it } }.toMap(), days("classified_days", 90),
        relistDays = days("free_relist_days", 90), renewDays = days("renew_days", 30), renewWindow = days("renew_window_days", 45),
        autopayRoom = autopayRoom(a.autopay),
        usualPackagePrices = a.usualPackagePrices?.mapNotNull { (k, v) -> amount(v)?.let { k to it } }?.toMap(),
        usualExtraPrices = a.usualExtraPrices?.mapNotNull { (k, v) -> amount(v)?.let { k to it } }?.toMap(),
        test = a.test, cards = CardLines.payable(a.cards), account = a.account, covered = a.covered, checks = a.background,
    )
}

/** AutoPay's room in the plan picker's answer: how far below zero a fee can take the balance while it's on, else 0. */
internal fun autopayRoom(a: JsonObject?): Double {
    val on = (a?.get("on") as? JsonPrimitive)?.booleanOrNull == true
    val room = if (on) amount(a?.get("room")) ?: 0.0 else 0.0
    return if (room.isFinite() && room > 0) room else 0.0
}

/** Pays for a plan (how long it runs and its subtitle as [options]) the way they chose: live now, why not yet, or what
 *  Stripe has to do first. */
suspend fun TyrebiterApi.payPlan(lotId: Long, plan: ListingPlan, options: JsonObject?, how: PlanPay = PlanPay.Balance): PlanPaid =
    decode(PlanPaid.serializer(), call("POST", "/api/listing-fee", buildJsonObject {
        put("lotId", lotId); put("plan", plan.json); put("options", options ?: JsonNull)
        when (how) {
            PlanPay.Balance -> put("method", "balance")
            PlanPay.Account -> put("method", "account")
            is PlanPay.Saved -> { put("method", "card"); put("card", how.card); put("app", true) }
            PlanPay.NewCard -> { put("method", "card"); put("app", true) }
        }
    }))

/** A card payment Stripe says is done: recorded (once: its own message records it too), and the listing live. */
suspend fun TyrebiterApi.confirmPlan(lotId: Long, intentId: String): PlanConfirmed =
    decode(PlanConfirmed.serializer(), call("POST", "/api/listing-fee", buildJsonObject { put("lotId", lotId); put("intentId", intentId) }))
