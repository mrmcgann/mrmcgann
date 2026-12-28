package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.net.URLEncoder

/*
 * Before you buy (migration 160; register section 114; src/lib/beforeYouBuy.ts): having it looked over by a company that does
 * inspections, booked and paid for on its own site; Find a mechanic, the businesses here with a workshop near a place and a
 * company that books one online; and the vehicle history reports a member has bought. A report is bought on the website, in
 * the phone's browser (it's read here, and Apple and Google sell what's read in an app through their own shops); its words are
 * the API's. The rest are shared.json's words.beforeYouBuy, held to the website's by tests/fixtures/words/app.json's
 * partnersFor, bookingPartners, nearState, reportGo, workshopAway and workshopsFound cases.
 */

@Serializable
data class BeforeYouBuyWords(
    /** The two rows under a listing's check. */
    val rows: WordSet = WordSet(),
    val inspections: WordSet = WordSet(),
    val mechanics: WordSet = WordSet(),
    /** What a company's card says. */
    val card: WordSet = WordSet(),
    /** Who does it, and that we may be paid a commission: under the companies that inspect, and those that book a workshop. */
    val note: String = "",
    val mechanicNote: String = "",
    /** What an inspector says it checks, in the order they're compared. */
    val features: List<Feature> = emptyList(),
    /** How long a report's waited for before we say it's taking longer than usual. */
    val waitSeconds: Int = 20,
    val reports: WordSet = WordSet(),
) {
    @Serializable
    data class Feature(val key: String = "", val label: String = "")

    /** Booking an inspection, step by step. */
    data class Step(val title: String, val text: String)
    val steps: List<Step> get() = (inspections.all["steps"] as? JsonArray).orEmpty().mapNotNull { s ->
        (s as? JsonObject)?.let { Step((it["title"] as? JsonPrimitive)?.contentOrNull.orEmpty(), (it["text"] as? JsonPrimitive)?.contentOrNull.orEmpty()) }
    }

    /** "Buy now, $24.95 ›" (reportGo()) */
    fun reportGo(price: Double): String = MemberWords.fill(rows["reportGo"], mapOf("price" to MemberWords.moneyAuto(price)))
    fun forListing(title: String, place: String): String = MemberWords.fill(inspections["forListing"], mapOf("title" to title, "place" to place))
    fun nobody(place: String): String = MemberWords.fill(inspections["none"], mapOf("place" to place))
    fun licence(number: String): String = MemberWords.fill(mechanics["licence"], mapOf("number" to number))

    /** How far a workshop is: "12 km away" (workshopAway()). */
    fun away(km: Double): String = if (km < 1) mechanics["near"] else MemberWords.fill(mechanics["away"], mapOf("km" to "${MemberWords.jsRound(km).toLong()}"))

    /** What was found: "4 within 50 km of Toowoomba", or that nobody was, by the place as it's looked up ("Toowoomba, QLD
     *  4350", or a postcode) (workshopsFound()). */
    fun found(n: Int, km: Int, near: String): String =
        MemberWords.fill(mechanics[if (n > 0) "found" else "none"], mapOf("n" to "$n", "km" to "$km", "place" to near.replace(Regex(""", [A-Z]{2,3} \d{4}$"""), "")))

    // ---- the companies

    /** "From $289", or nothing when they haven't said (partnerFrom()). */
    fun from(p: Partner): String? = p.priceFrom?.takeIf { it > 0 }?.let { MemberWords.fill(card["from"], mapOf("price" to MemberWords.moneyAuto(it))) }

    /** Where one works: "All of Australia", or "Covers Queensland and New South Wales"; [place] names a state (partnerPlaces()). */
    fun places(p: Partner, place: (String) -> String): String {
        val names = p.states.map(place).filter { it.isNotEmpty() }
        if (names.isEmpty() || names.size >= 8) return card["everywhere"]
        return MemberWords.fill(card["covers"], mapOf("places" to if (names.size > 1) "${names.dropLast(1).joinToString(", ")} and ${names.last()}" else names[0]))
    }

    /** What an inspector's compared by, label by label: its price, how soon its report comes, and what it says it checks
     *  (inspectorFacts()). */
    fun facts(p: Partner): List<Pair<String, String>> = buildList {
        from(p)?.let { add(card["price"] to it) }
        p.turnaround?.takeIf { it.isNotEmpty() }?.let { add(card["report"] to it) }
        features.forEach { f ->
            val v = p.features[f.key] as? JsonPrimitive
            v?.contentOrNull?.takeIf { it.isNotEmpty() && (v.isString || (it != "false" && it != "0")) }?.let { add(f.label to it) }
        }
    }

    companion object {
        /** Whether a company works in a state and looks at that kind of listing (one that gives neither works everywhere, on
         *  anything); a state or category that isn't known rules nobody out (partnerCovers()). */
        private fun covers(p: Partner, state: String?, category: String?): Boolean =
            (p.states.isEmpty() || state.isNullOrEmpty() || state.uppercase() in p.states) && (p.categories.isEmpty() || category.isNullOrEmpty() || category in p.categories)

        /** The companies of a kind ("inspection" or "mechanic") that cover it, in the order the API gives them (partnersFor()). */
        fun partners(all: List<Partner>?, kind: String, state: String? = null, category: String? = null): List<Partner> =
            all.orEmpty().filter { it.kind == kind && it.active && !it.referralUrl.isNullOrEmpty() && covers(it, state, category) }

        /** The state a place is in ("Toowoomba, QLD 4350"), or none for a postcode on its own (nearState()). */
        fun state(near: String?): String? = Regex(""", ([A-Z]{2,3}) \d{4}$""").find(near.orEmpty())?.groupValues?.get(1)

        /** The way to a company's own site, through ours: counted, with the listing's details where they take them. */
        fun link(p: Partner, from: String, lot: Long? = null): String = "/go/${p.slug}?${if (lot != null) "lot=$lot&" else ""}src=$from"
    }
}

/** A business's workshop near a place (workshops_near()), and how far it is. */
@Serializable
data class Workshop(
    val slug: String = "", val name: String = "", @SerialName("logo_url") val logoUrl: String? = null, val colour: String? = null,
    val street: String? = null, val suburb: String? = null, val state: String? = null, val postcode: String? = null,
    val phone: String? = null, val link: String? = null, val licence: String? = null, val distance: Double = 0.0,
)

/** The workshops near a place, nearest first, and how far that went; no list for a place there isn't. */
@Serializable
data class Workshops(val within: Int? = null, val workshops: List<Workshop>? = null)

suspend fun TyrebiterApi.workshops(near: String, within: String? = null): Workshops {
    fun q(s: String) = URLEncoder.encode(s, "UTF-8")
    return decode(Workshops.serializer(), call("GET", "/api/mechanics?near=${q(near)}" + if (within.isNullOrEmpty()) "" else "&within=${q(within)}"))
}

// ---- the history reports they've bought

/** A history report they've bought: what it's for, where it's up to ("waiting", "ready" or "failed") and what they paid. */
@Serializable
data class ReportRow(
    val id: String = "", val what: String = "", val status: String = "", val at: String? = null, val lot: Long? = null, val sale: ServiceSale = ServiceSale(),
)

/** One part of a report in words, as the API writes it (reportSections()): what it's about, how it looks, what it says, its
 *  details, and what to do about it. */
@Serializable
data class ReportSection(
    val key: String = "", val title: String = "", val look: String = "none", val says: String = "",
    val rows: List<Row> = emptyList(), val notes: List<String> = emptyList(),
) {
    @Serializable
    data class Row(val label: String = "", val value: String = "")

    val mark: BackgroundLook get() = when (look) {
        "ok" -> BackgroundLook.OK
        "note" -> BackgroundLook.NOTE
        "bad" -> BackgroundLook.BAD
        else -> BackgroundLook.NONE
    }
}

/** One of them, its buyer's alone: in words once it's ready, with its PDF and, when it came with one, the PPSR's certificate. */
@Serializable
data class ReportDoc(
    val id: String = "", val what: String = "", val status: String = "", val at: String? = null, val lot: Long? = null, val sale: ServiceSale = ServiceSale(),
    val certificate: Boolean = false, val sections: List<ReportSection> = emptyList(), val foot: String = "",
)

@Serializable
private data class ReportList(val reports: List<ReportRow> = emptyList())

/** The reports they've bought, newest first. */
suspend fun TyrebiterApi.reports(): List<ReportRow> = decode(ReportList.serializer(), call("GET", "/api/reports")).reports

/** One of them (404 when it isn't theirs). */
suspend fun TyrebiterApi.report(id: String): ReportDoc = decode(ReportDoc.serializer(), call("GET", "/api/reports/$id"))

/** Back from Stripe's page in the phone's browser: the payment recorded, and the report it bought ([ReportDoc.id]), if it's
 *  theirs. Stripe's own message records it as well. */
suspend fun TyrebiterApi.confirmReport(session: String): String? {
    val said = call("POST", "/api/services/confirm", JsonObject(mapOf("sessionId" to JsonPrimitive(session))))
    return ((TyrebiterApi.json.parseToJsonElement(said) as? JsonObject)?.get("report") as? JsonObject)?.get("id")?.let { (it as? JsonPrimitive)?.contentOrNull }
}

/** Its papers, as PDFs: the report, the PPSR's own certificate, and its tax invoice. */
suspend fun TyrebiterApi.reportPdf(id: String): ByteArray = callBytes("/api/reports/$id/pdf")
suspend fun TyrebiterApi.reportCertificate(id: String): ByteArray = callBytes("/api/reports/$id/certificate")
suspend fun TyrebiterApi.serviceInvoice(sale: Long): ByteArray = callBytes("/api/services/$sale/invoice")
