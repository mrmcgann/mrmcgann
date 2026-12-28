package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * A lender or insurer we compare (GET /api/partners): what each publishes about itself, side by side, never a rating or a
 * recommendation.
 */
@Serializable
data class Partner(
    val id: String = "",
    val kind: String = "",
    val slug: String = "",
    val name: String = "",
    val licence: String? = null,
    val blurb: String? = null,
    @SerialName("rate_from") val rateFrom: Double? = null,
    @SerialName("comparison_rate") val comparisonRate: Double? = null,
    @SerialName("comparison_basis") val comparisonBasis: String? = null,
    @SerialName("establishment_fee") val establishmentFee: Double? = null,
    @SerialName("monthly_fee") val monthlyFee: Double? = null,
    @SerialName("min_amount") val minAmount: Double? = null,
    @SerialName("max_amount") val maxAmount: Double? = null,
    @SerialName("min_term_months") val minTermMonths: Double? = null,
    @SerialName("max_term_months") val maxTermMonths: Double? = null,
    /** What an insurer publishes about its cover, by INSURANCE_FEATURES' keys. */
    val features: Map<String, JsonElement> = emptyMap(),
    @SerialName("pds_url") val pdsUrl: String? = null,
    @SerialName("tmd_url") val tmdUrl: String? = null,
    @SerialName("privacy_url") val privacyUrl: String? = null,
    @SerialName("referral_url") val referralUrl: String? = null,
    @SerialName("accepts_leads") val acceptsLeads: Boolean = false,
    @SerialName("commission_note") val commissionNote: String? = null,
    val sponsored: Boolean = false,
    /** An example, for testing: never on the live site. */
    val sample: Boolean = false,
    val active: Boolean = true,
    /** Someone who looks a vehicle over, or finds a mechanic (migration 160): what they charge from, how soon their report
     *  comes, and where they work and on what (none: everywhere, and anything). */
    @SerialName("price_from") val priceFrom: Double? = null,
    val turnaround: String? = null,
    val states: List<String> = emptyList(),
    val categories: List<String> = emptyList(),
)

/**
 * A listing's finance estimate (the API's listingEstimate() on its price): what it'd cost a week at the lowest rate the
 * lenders we compare advertise, with that rate's comparison rate and its basis. None while it's not for sale.
 */
@Serializable
data class FinanceEstimate(
    val weekly: Double = 0.0,
    val amount: Double = 0.0,
    val months: Double = 60.0,
    val rate: Double = 0.0,
    @SerialName("comparison_rate") val comparisonRate: Double = 0.0,
    val basis: String = "",
)

/** A loan's repayments and totals (loan() in src/lib/finance.ts). */
data class LoanResult(val perPeriod: Double, val periods: Int, val totalPaid: Double, val totalInterest: Double, val fees: Double)

/**
 * Finance and insurance's words (assets/shared.json "words.finance", from src/lib/pageWords.ts, finance.ts and partners.ts):
 * the pages', the listing's box, "Ask them to call me", the comparison rate warning and the referrer notes word for word,
 * the insurers' features and the calculator's choices. The sentences with a number or a name in them are [FinanceLines].
 */
@Serializable
data class FinanceWords(
    val page: JsonObject = JsonObject(emptyMap()),
    val insurance: JsonObject = JsonObject(emptyMap()),
    val box: Map<String, String> = emptyMap(),
    val lead: Map<String, String> = emptyMap(),
    /** The comparison rate warning, the law's own words. */
    val warning: String = "",
    /** What we are and aren't (a referrer, not a lender or an insurer), by kind. */
    val referrer: Map<String, String> = emptyMap(),
    val features: List<Feature> = emptyList(),
    val terms: List<Int> = listOf(1, 2, 3, 4, 5, 6, 7),
    val balloons: List<Int> = listOf(0, 10, 20, 30, 40),
    val freqs: List<String> = listOf("weekly", "fortnightly", "monthly"),
    val periods: Map<String, Int> = mapOf("weekly" to 52, "fortnightly" to 26, "monthly" to 12),
    val freqLabel: Map<String, String> = mapOf("weekly" to "week", "fortnightly" to "fortnight", "monthly" to "month"),
    /** What an enquiry's about, by kind (KIND_NOUN), for the consent. */
    val kindNoun: Map<String, String> = emptyMap(),
) {
    @Serializable
    data class Feature(val key: String = "", val label: String = "")

    /** One of the finance page's words. */
    fun page(key: String): String = text(page[key])

    /** One of the insurance page's words. */
    fun insurance(key: String): String = text(insurance[key])

    /** FINANCE_PAGE.important: the lines under "Important information". */
    val important: List<String> get() = strings(page["important"])
    val covers: List<String> get() = strings(insurance["covers"])

    /** The types of cover, each with what it covers. */
    val types: List<List<String>> get() = (insurance["types"] as? JsonArray).orEmpty().map { strings(it) }

    private fun text(v: JsonElement?): String = (v as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: ""
    private fun strings(v: JsonElement?): List<String> = (v as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
}

/** Finance and insurance the website's way (src/lib/finance.ts, pageWords.ts, partners.ts), held by app.json. The iPhone app's are the same. */
object FinanceLines {
    private val PERIODS = mapOf("weekly" to 52.0, "fortnightly" to 26.0, "monthly" to 12.0)

    /** Repayment per period for a loan with an optional balloon (a final lump sum), the rate % a year (repayment()). */
    fun repayment(amount: Double, rate: Double, months: Double, freq: String = "weekly", balloon: Double = 0.0): Double {
        val per = PERIODS[freq] ?: 52.0
        val n = max(1.0, MemberWords.jsRound(months / 12 * per))
        val l = max(0.0, amount)
        val b = min(max(0.0, balloon), l)
        if (l == 0.0) return 0.0
        val r = rate / 100 / per
        if (r == 0.0) return (l - b) / n
        val f = (1 + r).pow(n)
        return ((l - b / f) * r) / (1 - 1 / f)
    }

    /** A loan's repayments and totals, the lender's fees in (loan()). */
    fun loan(amount: Double, rate: Double, months: Double, freq: String, balloon: Double = 0.0, establishment: Double = 0.0, monthly: Double = 0.0): LoanResult {
        val per = PERIODS[freq] ?: 52.0
        val periods = max(1.0, MemberWords.jsRound(months / 12 * per))
        val perPeriod = repayment(amount, rate, months, freq, balloon)
        val fees = establishment + monthly * months
        val totalPaid = perPeriod * periods + min(balloon, amount) + fees
        return LoanResult(perPeriod, periods.toInt(), totalPaid, max(0.0, totalPaid - amount - fees), fees)
    }

    // ---- the finance page's sentences (FINANCE_PAGE)

    /** [way] is how an asking price shows (price_type, migration 164): one on application has none to show. */
    fun listing(id: Long, buyNow: Boolean, asking: Boolean, way: String? = null): String {
        val price = if (way == "poa") "Its price is on application, so put in the one the seller gives you."
        else "The price shown is its ${if (way == "plus_gst") "full price, including GST" else if (asking) "asking price" else if (buyNow) "Buy Now price" else "current bid"}."
        return "(Listing #$id). $price You pay the seller directly: there are no buyer fees."
    }
    fun years(n: Int) = "$n yr${if (n > 1) "s" else ""}"
    fun rateHint(lowest: Boolean) =
        if (lowest) "Starts at the lowest advertised rate below. Yours depends on your circumstances." else "Enter a rate to estimate repayments."
    fun interest(years: Int) = "Interest over $years year${if (years > 1) "s" else ""}"
    fun perPeriod(freq: String) = "Est. $freq repayment"
    fun outside(range: String) = "Outside this lender’s usual loan amounts or terms ($range)."
    fun basis(basis: String?) = "*Comparison rate based on ${if (basis.isNullOrEmpty()) "a $30,000 secured loan over 5 years" else basis}. "

    /** INSURANCE_PAGE.listing(). */
    fun insuranceListing(id: Long) = "(Listing #$id). We’ll pass its make, model and year to the insurer you choose."

    // ---- the lenders' and insurers' lines (pageWords.ts)

    /** partnerAbout(): its licence and what it says about itself. */
    fun about(p: Partner): String = listOf(p.licence, p.blurb).filter { !it.isNullOrEmpty() }.joinToString(" · ")

    /** partnerFits(): a loan inside the lender's usual amounts and terms. */
    fun fits(p: Partner, amount: Double, months: Double): Boolean =
        (p.minAmount == null || amount >= p.minAmount) && (p.maxAmount == null || amount <= p.maxAmount) &&
            (p.maxTermMonths == null || months <= p.maxTermMonths) && (p.minTermMonths == null || months >= p.minTermMonths)

    // JavaScript's truthiness for a number that may be missing
    private fun set(v: Double?): Double? = v?.takeIf { it != 0.0 && !it.isNaN() }
    private fun money(n: Double) = MemberWords.money(n, cents = false)

    /** partnerRange(): "$5,000 to $100,000, 12 to 60 months". */
    fun range(p: Partner): String =
        "${set(p.minAmount)?.let(::money) ?: "any"} to ${set(p.maxAmount)?.let(::money) ?: "any"}, ${MemberWords.plain(set(p.minTermMonths) ?: 12.0)} to ${MemberWords.plain(set(p.maxTermMonths) ?: 84.0)} months"

    /** partnerFees(): "$350 upfront, $10/month", or "None listed". */
    fun fees(p: Partner): String =
        listOfNotNull(set(p.establishmentFee)?.let { "${money(it)} upfront" }, set(p.monthlyFee)?.let { "${money(it)}/month" })
            .joinToString(", ").ifEmpty { "None listed" }

    /** What a listing's price is for the finance page (financeStartPrice()'s listing). */
    data class PriceOf(
        val method: String? = null,
        val askingPrice: Double? = null,
        val startPrice: Double? = null,
        val buyNowPrice: Double? = null,
        val currentBid: Double? = null,
    )

    /** JavaScript's Number() for what a link says: its decimal number, nothing as 0, anything else not a number. */
    fun jsNumber(s: String): Double {
        val t = s.trim { LegalText.space(it) }
        if (t.isEmpty()) return 0.0
        if (t == "Infinity" || t == "+Infinity") return Double.POSITIVE_INFINITY
        if (t == "-Infinity") return Double.NEGATIVE_INFINITY
        return if (DECIMAL.matches(t)) t.toDouble() else Double.NaN
    }

    private val DECIMAL = Regex("""[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?""")

    /** financeStartPrice(): the listing's price, else the link's (between $1,000 and $2,000,000), else $25,000. One with its
     *  price on application has none to start from (migration 164). */
    fun startPrice(lot: PriceOf?, price: String?): Double {
        if (lot != null) {
            val own = MemberWords.jsRound(if (lot.method == "classified") lot.askingPrice ?: lot.startPrice ?: 0.0 else set(lot.buyNowPrice) ?: max(lot.currentBid ?: 0.0, lot.startPrice ?: 0.0))
            if (own > 0) return own
        }
        val n = price?.let(::jsNumber) ?: 0.0
        val wanted = if (n.isNaN() || n == 0.0) 25000.0 else n
        return MemberWords.jsRound(min(max(wanted, 1000.0), 2_000_000.0))
    }

    /** The form encoding URLSearchParams writes: letters, digits and * - . _ as they are, a space as +, the rest %XX. */
    fun form(s: String): String {
        val out = StringBuilder()
        for (b in s.encodeToByteArray()) {
            val c = b.toInt() and 0xFF
            when {
                c in 0x30..0x39 || c in 0x41..0x5A || c in 0x61..0x7A || c == 0x2A || c == 0x2D || c == 0x2E || c == 0x5F -> out.append(c.toChar())
                c == 0x20 -> out.append('+')
                else -> out.append('%').append(HEX[c shr 4]).append(HEX[c and 0xF])
            }
        }
        return out.toString()
    }

    private const val HEX = "0123456789ABCDEF"

    private fun query(pairs: List<Pair<String, String>>) = pairs.joinToString("&") { "${form(it.first)}=${form(it.second)}" }

    /** A listing a lender hears about through financeLink(). */
    data class LinkLot(val id: Long, val make: String?, val model: String?, val year: Int?)

    /** financeLink(): the lender's link through /go, with the loan and the listing. */
    fun financeLink(slug: String, amount: Double, months: Double, lot: LinkLot?): String {
        val q = mutableListOf("src" to "finance", "amount" to MemberWords.plain(amount), "term" to MemberWords.plain(months))
        if (lot != null) {
            q += listOf("lot" to lot.id.toString(), "make" to (lot.make ?: ""), "model" to (lot.model ?: ""), "year" to (lot.year?.takeIf { it != 0 }?.toString() ?: ""))
        }
        return "/go/$slug?${query(q)}"
    }

    /** insuranceLink(): the insurer's link through /go, with what's being insured and where it'll be kept. */
    fun insuranceLink(slug: String, make: String, model: String, year: String, postcode: String, lot: Long?): String {
        val q = mutableListOf("src" to "insurance", "make" to make, "model" to model, "year" to year, "postcode" to postcode)
        if (lot != null) q += "lot" to lot.toString()
        return "/go/$slug?${query(q)}"
    }

    /** insuranceFeature(): what the insurer publishes, "Not stated", an excess in dollars, "Yes" or "No". */
    fun feature(v: JsonElement?, key: String, words: FinanceWords?): String {
        val p = v as? JsonPrimitive
        if (v == null || v is JsonNull || (p != null && p.isString && p.content.isEmpty())) return words?.insurance("notStated")?.ifEmpty { null } ?: "Not stated"
        if (p == null) return ""
        if (key == "excess_from" && !p.isString) p.doubleOrNull?.let { return money(it) }
        if (!p.isString) p.booleanOrNull?.let { return if (it) words?.insurance("yes")?.ifEmpty { null } ?: "Yes" else words?.insurance("no")?.ifEmpty { null } ?: "No" }
        if (!p.isString) p.doubleOrNull?.let { return MemberWords.plain(it) }
        return p.content
    }

    /** listingFor(): "2018 Toyota HiLux SR5 (Listing #10599)". */
    fun listingFor(id: Long, title: String) = "$title (Listing #$id)"

    /** insuranceFor(): the listing, or the year, make and model typed. */
    fun insuranceFor(lot: Pair<Long, String>?, year: String, make: String, model: String): String? =
        lot?.let { listingFor(it.first, it.second) } ?: listOf(year, make, model).filter { it.isNotEmpty() }.joinToString(" ").ifEmpty { null }

    /** FINANCE_BOX.note(): the listing's estimate, how it's worked out, and the comparison rate warning. */
    fun boxNote(e: FinanceEstimate, buyNow: Boolean, asking: Boolean, warning: String, way: String? = null) =
        "*Estimate only, not an offer of credit. ${money(e.amount)} (the ${if (way == "plus_gst") "full price, including GST" else if (asking) "asking price" else if (buyNow) "Buy Now price" else "current price"}) over ${MemberWords.plain(MemberWords.jsRound(e.months / 12))} years at ${MemberWords.plain(e.rate)}% p.a., the lowest advertised rate from the lenders we compare. Comparison rate based on ${e.basis}. $warning"

    // ---- "Ask them to call me" (partners.ts)

    /** consentText(): exactly what the member agrees we pass on, to whom, and why (the API keeps its own copy of the same words). */
    fun consent(p: Partner, withVehicle: Boolean, kindNoun: Map<String, String>): String {
        val who = if (p.licence.isNullOrEmpty()) p.name else "${p.name} (${p.licence})"
        val fee = p.commissionNote?.takeIf { it.isNotEmpty() }?.let { note ->
            val trimmed = note.trimEnd { LegalText.space(it) }
            " " + if (trimmed.isEmpty() || trimmed.endsWith(".")) trimmed else "$trimmed."
        } ?: ""
        val extra = when (p.kind) {
            "finance" -> ", the loan amount, deposit, term and balloon I've entered"
            "insurance" -> ", the cover I've chosen"
            "transport" -> ", any notes I add, and the suburb the vehicle is collected from"
            "warranty" -> ", the vehicle's odometer reading and any notes I add"
            else -> ", any notes I add, and the vehicle's location"
        }
        val pc = if (p.kind == "transport") "the postcode I want it delivered to" else "postcode"
        val what = "my name, mobile, email, $pc${if (withVehicle) ", the item I'm looking at" else ""}$extra"
        return "I agree that Tyrebiter can share $what with $who so they can contact me by phone, SMS and email about ${kindNoun[p.kind] ?: ""}.$fee ${p.name}'s privacy policy applies to what they do with my details."
    }

    fun leadTitle(kind: String, name: String) =
        if (kind == "inspection") "Order a mechanical inspection." else if (kind == "finance") "Talk to $name." else if (kind == "transport") "Get a transport quote from $name." else "Get a quote from $name."
    fun leadMobile(name: String) = "Add your details and verify your mobile first, so $name can reach you."
    fun leadDirect(name: String) = "Or go straight to $name's site without sharing anything with us: use \"Check your rate\" or \"Get a quote\"."
    fun leadSent(name: String, kind: String) =
        "$name will be in touch${if (kind == "inspection") " to confirm the price and a time. The report comes to you by email" else if (kind == "transport") " with a quote" else ""}."
    fun leadPostcode(kind: String, needed: Boolean) = "${if (kind == "transport") "Deliver to (postcode)" else "Postcode"}${if (needed) "" else " (optional)"}"
    fun leadSend(kind: String) = if (kind == "inspection") "Order the inspection" else "Send my details"
    fun theirPrivacy(name: String) = "$name privacy policy ›"

    /** isPostcode(): four digits. */
    fun isPostcode(s: String) = s.length == 4 && s.all { it in '0'..'9' }
}

@Serializable
private class PartnersAnswer(val partners: List<Partner> = emptyList())

@Serializable
private class LeadAnswer(val ref: String = "")

/** The lenders and insurers we compare (and the rest), each as it publishes itself. */
suspend fun TyrebiterApi.partners(): List<Partner> = parsePartners(publicGet("/api/partners"))

/**
 * "Ask them to call me": the member's own verified details to one partner, with their consent (the API sends what it has
 * on file, never what the app says, and keeps the consent's words). Answers the enquiry's reference.
 */
suspend fun TyrebiterApi.sendLead(partnerId: String, kind: String, lotId: Long?, postcode: String, details: JsonObject): String {
    val body = buildJsonObject {
        put("partnerId", partnerId)
        put("kind", kind)
        if (lotId != null) put("lotId", lotId)
        put("postcode", postcode)
        put("consent", true)
        put("details", details)
    }
    val text = call("POST", "/api/leads", body)
    return runCatching { TyrebiterApi.json.decodeFromString(LeadAnswer.serializer(), text).ref }.getOrDefault("")
}

/** The listing a finance page is for, as a lender hears it. */
fun CardLot.linkLot() = FinanceLines.LinkLot(id, make, model, year)

/** The listing's price as the finance page starts from it. */
fun CardLot.priceOf() = FinanceLines.PriceOf(method, askingPrice, startPrice, buyNowPrice, currentBid)

/** Read a partner list from the API's answer (the fixture tests read it this way too). */
fun parsePartners(text: String): List<Partner> = TyrebiterApi.json.decodeFromString(PartnersAnswer.serializer(), text).partners
