package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneId
import kotlin.math.abs

// Shipping estimates and Book a courier (migration 162; register section 116; src/lib/courier.ts), the website's in the app: what a
// seller of parts and gear sends it in, and what a courier costs to each state, put on the listing or template as they like; a
// courier booked for a sale by its seller, or by a buyer who can't get there, or for anything else; and where each one is.
// Paid for first, as anything bought on its own is (Services.kt). The words are shared.json's words.courier, what's worked
// out here is held to the website's by tests/fixtures/words/app.json's parcelFrom, withEstimate, courier… cases, and where a
// booking is now is said by the API.

// ---- the parcel

/** What something's sent in: a bag or a box, each side in whole centimetres, its weight in kilograms, and how many the same. */
@Serializable
data class Parcel(
    val kind: String = "box", val length: Double = 0.0, val width: Double = 0.0, val height: Double = 0.0, val weight: Double = 0.0, val count: Int = 1,
)

/** A parcel as it's being typed, each number as its box has it (ParcelDraft). */
data class ParcelDraft(
    val kind: String = "box", val length: String = "", val width: String = "", val height: String = "", val weight: String = "", val count: String = "1",
) {
    /** Whether they've started on it (parcelStarted()). */
    val started: Boolean get() = listOf(length, width, height, weight).any { it.isNotBlank() }

    /** What's typed, as numbers: one that isn't a number yet is left out, for the words to ask for (parcelFrom()). */
    val typed: Typed
        get() {
            fun number(s: String): Double? = s.trim().takeIf { NUMBER.matches(it) }?.toDouble()
            val n = count.trim()
            return Typed(kind, number(length), number(width), number(height), number(weight), if (n.isEmpty()) 1.0 else if (n.all { it in '0'..'9' }) n.toDouble() else 0.0)
        }

    data class Typed(val kind: String, val length: Double?, val width: Double?, val height: Double?, val weight: Double?, val count: Double) {
        /** As the API takes it. */
        val json: JsonObject
            get() = buildJsonObject {
                put("kind", kind)
                listOf("length" to length, "width" to width, "height" to height, "weight" to weight, "count" to count).forEach { (k, v) -> if (v != null) put(k, whole(v)) }
            }

        // a whole number as one: 40, never 40.0
        private fun whole(n: Double) = if (n % 1.0 == 0.0) JsonPrimitive(n.toLong()) else JsonPrimitive(n)
    }

    companion object {
        private val NUMBER = Regex("""[0-9]+(\.[0-9]+)?|\.[0-9]+""")

        /** One that's been kept, to change (parcelDraft()); a new one without. */
        fun of(p: Parcel?): ParcelDraft {
            fun text(n: Double) = MemberWords.plain(n)
            return if (p == null) ParcelDraft() else ParcelDraft(p.kind, text(p.length), text(p.width), text(p.height), text(p.weight), p.count.toString())
        }
    }
}

// ---- an estimate

/** A shipping option as a listing keeps it, and the delivery time a template gives it. */
@Serializable
data class EstimateOption(val label: String = "", val cost: Double = 0.0, val to: String = "", val time: String = "")

/** What a courier costs from a place to each state, at our prices, and the ways to put that on a listing
 *  (POST /api/couriers/estimate). */
@Serializable
data class CourierEstimate(
    val from: CourierParty = CourierParty(), val parcel: Parcel = Parcel(), val states: List<State> = emptyList(), val choices: List<Choice> = emptyList(),
) {
    @Serializable
    data class Place(val price: Double = 0.0)

    /** A state's: to its main city, and a regional one (none where no courier goes). */
    @Serializable
    data class State(val state: String = "", val city: Place? = null, val region: Place? = null)

    /** A way to use it: each state's, main cities only, or one Australia-wide. */
    @Serializable
    data class Choice(val key: String = "", val title: String = "", val note: String = "", val options: List<EstimateOption> = emptyList())
}

/** A courier's prices put on it, in place of the last ones (their names start with "Courier"), after the seller's own while
 *  there's room for them all, else on their own (withEstimate()). */
fun ListingForm.withEstimate(estimate: List<EstimateOption>, most: Int): ListingForm {
    val mine = shipping.filter { r -> r.label.isNotBlank() && !Regex("""courier\b.*""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)).matches(r.label.trim()) }
    val add = estimate.map { ShipRow(it.label, ShipLines.costText(it.cost), it.to) }
    return withShipping(if (mine.size + add.size <= most) mine + add else add)
}

/** The same on a template, with where each delivers to and how long it takes. */
fun TemplateDraft.withEstimate(estimate: List<EstimateOption>, most: Int): TemplateDraft {
    val was = form.shipping.mapIndexed { i, r -> r to times.getOrElse(i) { "" } }
    val next = rows(form.withEstimate(estimate, most).shipping)
    return next.copy(times = next.form.shipping.map { r -> estimate.firstOrNull { it.label == r.label && it.to == r.to.orEmpty() }?.time ?: was.firstOrNull { it.first == r }?.second.orEmpty() })
}

// ---- booking one

/** Where it's picked up from, or goes to. A sale's other side comes from the sale. */
@Serializable
data class CourierParty(
    val name: String = "", val company: String = "", val line1: String = "", val line2: String = "", val suburb: String = "", val state: String = "",
    val postcode: String = "", val phone: String = "", val business: Boolean = false,
) {
    /** "Eagle Farm QLD 4009". */
    val place: String get() = listOf(suburb, state, postcode).filter { it.isNotEmpty() }.joinToString(" ")

    /** The place alone, to price it by. */
    internal val spot: JsonObject get() = buildJsonObject { put("suburb", suburb); put("state", state); put("postcode", postcode); put("business", business) }

    /** Who's there and the street, once it's booked. */
    internal val who: JsonObject
        get() = buildJsonObject {
            put("name", name)
            put("company", company.ifEmpty { null })
            put("line1", line1)
            put("line2", line2.ifEmpty { null })
            put("phone", phone)
        }
}

/** What the booking form starts with (courier_form()): for a sale both addresses and what's known of the parcel, else where
 *  the member is. */
@Serializable
data class CourierForm(
    /** Couriers can be booked now. */
    val on: Boolean = true,
    /** "seller", "buyer" (having it picked up from the seller), or "other" (no sale). */
    val role: String = "other",
    val title: String = "",
    val authenticated: Boolean = true,
    val from: CourierParty? = null,
    val to: CourierParty? = null,
    val parcel: Parcel? = null,
    val contents: String = "",
    /** What the buyer paid the seller for shipping; whether it was free; and whether the seller's still to send them the cost. */
    val paid: Double? = null,
    val free: Boolean = false,
    val later: Boolean = false,
    /** What's in the way, or worth knowing: "unpaid", "booked" (which: [booking]) or "sent". */
    val why: String? = null,
    val booking: Long? = null,
)

/** One courier's price, in words. */
@Serializable
data class CourierOption(
    val key: String = "", val carrier: String = "", val service: String? = null, val price: Double = 0.0, val print: Boolean = true,
    /** "1–2 business days", or none when the courier doesn't say. */
    val eta: String? = null,
    /** What happens at the door. */
    val door: String = "",
    /** The days it can be picked up, and between when. */
    val pickup: List<Day> = emptyList(),
    @SerialName("when") val between: String? = null,
) {
    @Serializable
    data class Day(val day: String = "", val label: String = "")

    /** "Swift Couriers, Road". */
    val name: String get() = courierName(carrier, service)
}

private fun courierName(carrier: String, service: String?): String = listOf(carrier, service.orEmpty().takeIf { it != carrier }.orEmpty()).filter { it.isNotEmpty() }.joinToString(", ")

/** Each courier's price between two places, for an hour. */
@Serializable
data class CourierPrices(val quote: String = "", val options: List<CourierOption> = emptyList())

/** A booking as it's asked for (courier_start()): one of the prices, the day, who's at each end, and what's in it. */
data class CourierOrder(
    val quote: String? = null, val option: String? = null, val day: String? = null, val from: CourierParty? = null, val to: CourierParty? = null,
    val contents: String = "", val note: String = "", val agree: Boolean = false,
) {
    internal val json: JsonObject
        get() = buildJsonObject {
            put("quote", quote.orEmpty())
            put("option", option.orEmpty())
            put("day", day.orEmpty())
            put("from", from?.who ?: JsonNull)
            put("to", to?.who ?: JsonNull)
            put("contents", contents)
            put("note", note)
            put("agree", agree)
        }
}

/** A courier that's been booked (courier_doc()): all of it for whoever booked it ([mine]), and where it is for the other side of
 *  its sale, who never sees what it cost. */
@Serializable
data class CourierBooking(
    val id: Long = 0,
    val ref: String = "",
    val mine: Boolean = false,
    val role: String = "",
    /** "waiting", "booked", "collected", "delivered", "cancelled" or "failed". */
    val status: String = "",
    /** Where it is, in words, and how it looks: "wait", "good", "bad" or "off". */
    val title: String = "",
    val line: String = "",
    val tone: String = "wait",
    val events: List<Event> = emptyList(),
    val carrier: String = "",
    val service: String? = null,
    val signed: Boolean = false,
    val number: String? = null,
    val day: String = "",
    @SerialName("day_from") val dayFrom: String? = null,
    @SerialName("day_to") val dayTo: String? = null,
    val route: String = "",
    val contents: String = "",
    val parcel: Parcel? = null,
    val print: Boolean = true,
    val label: Boolean = false,
    /** The day it was due to be picked up has gone by, and nobody's scanned it. */
    val missed: Boolean = false,
    val from: CourierParty? = null,
    val to: CourierParty? = null,
    val note: String? = null,
    val price: Double? = null,
    val extra: Double? = null,
    @SerialName("made_at") val madeAt: String? = null,
    val sale: ServiceSale? = null,
    /** The sale it's for: its invoice, and its listing's title and number. */
    val invoice: String? = null,
    val listing: String? = null,
    val lot: Long? = null,
    @SerialName("can_cancel") val canCancel: Boolean = false,
    val cancelling: Boolean = false,
    @SerialName("can_ask") val canAsk: Boolean = false,
    /** What they told us is wrong with it, and what our team said. */
    val asked: String? = null,
    val answer: String? = null,
) {
    @Serializable
    data class Event(val at: String? = null, val what: String = "") {
        /** When, on their own clock: "3:04 pm", "Yesterday, 3:04 pm", "22 Dec, 3:04 pm". */
        fun time(zone: ZoneId = ZoneId.systemDefault(), now: Instant = Instant.now()): String = BuyLines.whenOn(at, zone, now)
    }

    /** "Swift Couriers, Road". */
    val name: String get() = courierName(carrier, service)
    /** It's on its way to being picked up or there: a sale it's for is sent by it. */
    val carrying: Boolean get() = status != "cancelled" && status != "failed"
    /** It's being booked or tracked, so where it is changes: how long until it's looked at again (in milliseconds), or never. */
    val lookAgain: Long? get() = if (status == "waiting") 2_500 else if (status == "booked" && number == null) 20_000 else null
}

/** The couriers they've booked, newest first, and whether one can be booked now (GET /api/couriers). */
@Serializable
data class Couriers(val on: Boolean = false, val couriers: List<CourierBooking> = emptyList())

// ---- the words

/** The couriers' words, and what's worked out with them (shared.json's words.courier). */
@Serializable
data class CourierWords(
    /** The parcel's boxes, and what's wrong with one. */
    val parcel: WordSet = WordSet(),
    val problems: WordSet = WordSet(),
    val limits: Limits = Limits(),
    /** "What would a courier cost?" */
    val estimate: WordSet = WordSet(),
    /** Each state's main city and a regional one, as the estimate's worked out to. */
    val places: List<Place> = emptyList(),
    /** The booking form, and what couriers won't carry. */
    val form: WordSet = WordSet(),
    val never: List<String> = emptyList(),
    /** What's wrong with a booking before it's paid for. */
    val wrong: WordSet = WordSet(),
    /** Their bookings, what they can say is wrong with one, and a sale's. */
    val page: WordSet = WordSet(),
    val help: List<Reason> = emptyList(),
    val sale: WordSet = WordSet(),
) {
    @Serializable
    data class Side(val side: Double = 0.0, val litres: Double = 0.0, val kg: Double = 0.0)

    @Serializable
    data class Limits(val count: Int = 10, val bag: Side = Side(45.0, 20.0, 5.0), val box: Side = Side(150.0, 250.0, 25.0), val contents: Int = 80, val note: Int = 100)

    @Serializable
    data class Place(val state: String = "", val city: String = "", val region: String? = null)

    @Serializable
    data class Reason(val key: String = "", val label: String = "")

    private fun fill(text: String, vararg blanks: Pair<String, String>) = MemberWords.fill(text, mapOf(*blanks))

    // the parcel

    /** What's wrong with it, or null (parcelProblem()). */
    fun problem(p: ParcelDraft.Typed): String? {
        if (p.kind != "bag" && p.kind != "box") return problems["kind"]
        val bag = p.kind == "bag"
        val most = if (bag) limits.bag else limits.box
        val sides = listOfNotNull(p.length, p.width, p.height)
        if (sides.size < 3 || sides.any { it < 1 || it % 1.0 != 0.0 }) return problems["size"]
        if (sides.max() > most.side || sides.reduce { a, b -> a * b } / 1000 > most.litres) return problems[if (bag) "bagSize" else "boxSize"]
        val kg = p.weight ?: return problems["noWeight"]
        return when {
            kg < 0.1 || abs(MemberWords.jsRound(kg * 10) - kg * 10) > 1e-6 -> problems["weight"]
            kg > most.kg -> problems[if (bag) "bagWeight" else "boxWeight"]
            p.count % 1.0 != 0.0 || p.count < 1 || p.count > limits.count -> problems["count"]
            else -> null
        }
    }

    // an estimate

    /** "From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 5 kg." */
    fun asked(e: CourierEstimate): String = fill(estimate["from"], "place" to e.from.place, "parcel" to line(e.parcel))

    /** A price in the table, with the place it's to: "$12 (Brisbane)"; that no courier goes there; or nothing for a state
     *  without a regional one. */
    fun cell(s: CourierEstimate.State, regional: Boolean): String {
        val place = places.firstOrNull { it.state == s.state }
        val near = if (regional) place?.region else place?.city
        if (regional && place != null && near == null) return ""
        val p = (if (regional) s.region else s.city) ?: return estimate["none"]
        return MemberWords.moneyAuto(p.price) + (near?.let { " ($it)" } ?: "")
    }

    /** A state's name in the table: "New South Wales", "ACT". */
    fun state(code: String): String = if (code == "ACT") code else ShipLines.shipPlace(code).removePrefix("the ")

    // booking one

    /** Under the day it's picked up: when they come, and who has it ready: a buyer's courier picks it up from the seller
     *  (courierDayLine()). */
    fun dayLine(role: String, at: String?): String =
        at?.let { fill(form["dayWhen"], "when" to it) + " " }.orEmpty() + form[if (role == "buyer") "dayBuyer" else "dayHint"]

    /** What's ticked before it's paid for: a buyer hasn't packed it, the seller has (courierAgree()). */
    fun agreeLine(role: String): String = form[if (role == "buyer") "agreeBuyer" else "agree"]

    /** Under a courier's name: how long it takes, what happens at the door, and whose printer its label needs (courierUnder()). */
    fun under(role: String, o: CourierOption): String =
        listOf(o.eta.orEmpty(), o.door, form[if (!o.print) "noPrint" else if (role == "buyer") "printBuyer" else "print"]).filter { it.isNotEmpty() }.joinToString(" ") { "$it." }

    /** A price against what the buyer paid for shipping: how much over it is, or nothing to say (courierOver()). */
    fun over(price: Double, paid: Double?): String? =
        if (paid == null || price <= paid) null else fill(form["over"], "amount" to MemberWords.moneyAuto(MemberWords.round2(price - paid)))

    /** One end of it: who's there, the street and a phone number (courierEndProblem()). */
    fun problem(p: CourierParty?, side: String): String? {
        fun say(key: String) = fill(wrong[key], "side" to wrong[side])
        val name = neat(p?.name.orEmpty())
        val one = neat(p?.line1.orEmpty())
        val two = neat(p?.line2.orEmpty())
        val phone = p?.phone.orEmpty().filter { it in '0'..'9' || it == '+' }
        return when {
            long(name) !in 2..60 -> say("name")
            long(neat(p?.company.orEmpty())) > 60 -> say("company")
            long(one) !in 3..100 || long(two) > 60 -> say("street")
            PO_BOX.containsMatchIn("$one $two") -> say("poBox")
            PHONES.any { it.matches(phone) } -> null
            else -> say("phone")
        }
    }

    /** What's still to put right before it's paid for, or null (courierProblem()). */
    fun problem(o: CourierOrder): String? = when {
        o.option.isNullOrEmpty() -> wrong["option"]
        o.day.isNullOrEmpty() -> wrong["day"]
        long(neat(o.contents)) !in 3..limits.contents -> wrong["contents"]
        long(neat(o.note)) > limits.note -> wrong["note"]
        else -> problem(o.from, "from") ?: problem(o.to, "to") ?: if (o.agree) null else wrong["agree"]
    }

    // a booking

    /** What to do now it's booked, for whoever's handing it over (courierTodo()). */
    fun todo(b: CourierBooking): List<String> = when {
        b.status != "booked" || b.cancelling -> emptyList()
        b.missed -> if (b.mine && b.role != "buyer") listOf(page["still"]) else emptyList()
        b.role == "buyer" && b.mine -> listOf(page["sellerTold"])
        !b.mine && b.role != "buyer" -> emptyList()
        else -> listOf(
            page["pack"], if (b.print) page["print"] else fill(page["write"], "number" to (b.number ?: b.ref)), fill(page["leave"], "when" to pickup(b.day, b.dayFrom, b.dayTo)),
        )
    }

    /** Its facts, each with its name: all of them for whoever booked it, and never what it cost for the other side
     *  (courierFacts()). */
    fun facts(b: CourierBooking): List<Pair<String, String>> = listOf(
        "pickup" to pickup(b.day, b.dayFrom, b.dayTo), "from" to address(b.from), "to" to address(b.to), "contents" to b.contents, "parcel" to line(b.parcel),
        "door" to form[if (b.signed) "signed" else "left"], "note" to b.note.orEmpty(), "price" to (b.price?.let { MemberWords.moneyAuto(it) } ?: ""),
        "extra" to (b.extra?.takeIf { it != 0.0 }?.let { MemberWords.moneyAuto(it) } ?: ""),
    ).filter { it.second.isNotEmpty() }.map { (k, v) -> page[k] to v }

    /** Where it is, on the sale: or what to do, for a seller whose buyer has sent one (courierSaleLine()). */
    fun saleLine(b: CourierBooking, seller: Boolean): String =
        if (!seller || b.mine || b.role != "buyer" || b.status != "booked" || b.missed) b.line
        else fill(sale[if (b.print) "sellerTodo" else "sellerWrite"], "when" to pickup(b.day, b.dayFrom, b.dayTo), "number" to (b.number ?: b.ref))

    /** What they told us is wrong, and what our team said. */
    fun asked(what: String): String = fill(page["asked"], "what" to ended(what))
    fun answer(what: String): String = fill(page["answer"], "what" to ended(what))

    companion object {
        private val PO_BOX = Regex(
            """(^|[^a-z])((g\.?\s*)?p\.?\s*o\.?\s*box|post\s+office\s+box|locked\s+bag|private\s+bag|parcel\s+locker|parcel\s+collect)([^a-z]|$)""", RegexOption.IGNORE_CASE,
        )
        private val PHONES = listOf(Regex("""(\+?61|0)[2-478][0-9]{8}"""), Regex("1[38]00[0-9]{6}"), Regex("13[0-9]{4}"))

        private fun neat(s: String) = s.filter { it != '<' && it != '>' }.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }.joinToString(" ")
        private fun long(s: String) = s.codePointCount(0, s.length)
        private fun ended(s: String): String = s.trim().let { if (it.endsWith(".") || it.endsWith("!") || it.endsWith("?")) it else "$it." }

        /** "Box, 40 × 30 × 20 cm, 5 kg"; "4 boxes, each 65 × 65 × 25 cm, 22 kg" (parcelLine()). */
        fun line(p: Parcel?): String {
            if (p == null) return ""
            fun n(x: Double) = MemberWords.plain(x)
            val size = "${n(p.length)} × ${n(p.width)} × ${n(p.height)} cm, ${n(p.weight)} kg"
            return if (p.count > 1) "${p.count} ${if (p.kind == "bag") "bags" else "boxes"}, each $size" else "${if (p.kind == "bag") "Bag" else "Box"}, $size"
        }

        /** "Tuesday 5 January, between 9am and 5pm" (courierPickup()). */
        fun pickup(day: String?, from: String?, to: String?): String {
            val a = ShipLines.cutoffLabel(from)
            val b = ShipLines.cutoffLabel(to)
            val on = BuyLines.enquiryDay(day.orEmpty())
            return if (a.isEmpty() || b.isEmpty()) on else "$on, between $a and $b"
        }

        /** One end on a line: "Sam Lee, Lee Motors, 4 Hill St, Unit 2, Dubbo NSW 2830" (courierAddress()). */
        fun address(p: CourierParty?): String =
            if (p == null) "" else listOf(p.name, if (p.company == p.name) "" else p.company, p.line1, p.line2, p.place).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(", ")
    }
}

// ---- the calls

/** What a courier costs from a place to each state, for what it's sent in. */
suspend fun TyrebiterApi.courierEstimate(from: CourierParty, parcel: ParcelDraft.Typed): CourierEstimate =
    decode(CourierEstimate.serializer(), call("POST", "/api/couriers/estimate", buildJsonObject { put("from", from.spot); put("parcel", parcel.json) }))

/** The couriers they've booked. */
suspend fun TyrebiterApi.couriers(): Couriers = decode(Couriers.serializer(), call("GET", "/api/couriers"))

/** One of them, or the one on its way for a sale of theirs (404 when it's neither). */
suspend fun TyrebiterApi.courier(id: Long): CourierBooking = decode(CourierBooking.serializer(), call("GET", "/api/couriers/$id"))

/** What the form starts with, for a sale (either side of it) or for anything else. */
suspend fun TyrebiterApi.courierForm(sale: String? = null): CourierForm =
    decode(CourierForm.serializer(), call("GET", "/api/couriers/form" + (sale?.let { "?invoice=${TyrebiterApi.enc(it)}" } ?: "")))

/** What each courier charges between two places. */
suspend fun TyrebiterApi.courierPrices(sale: String?, from: CourierParty, to: CourierParty, parcel: ParcelDraft.Typed): CourierPrices =
    decode(CourierPrices.serializer(), call("POST", "/api/couriers/prices", buildJsonObject {
        if (sale != null) put("invoice", sale)
        put("from", from.spot)
        put("to", to.spot)
        put("parcel", parcel.json)
    }))

/** Pays for one the way they chose, and books it: [ServiceBought.courier]. */
suspend fun TyrebiterApi.buyCourier(order: CourierOrder, how: PlanPay): ServiceBought = buyService(mapOf("kind" to JsonPrimitive("courier"), "booking" to order.json), how)

/** Back from Stripe's page in the phone's browser: the payment recorded, and the booking it made, if it's theirs. */
suspend fun TyrebiterApi.confirmCourier(session: String): CourierBooking? =
    decode(ServiceBought.serializer(), call("POST", "/api/services/confirm", buildJsonObject { put("sessionId", session) })).courier

/** Cancels one the courier hasn't got yet. */
suspend fun TyrebiterApi.cancelCourier(id: Long): CourierBooking = decode(CourierBooking.serializer(), call("POST", "/api/couriers/$id", buildJsonObject { put("op", "cancel") }))

/** Tells our team what's wrong with one. */
suspend fun TyrebiterApi.askAboutCourier(id: Long, reason: String, note: String): CourierBooking =
    decode(CourierBooking.serializer(), call("POST", "/api/couriers/$id", buildJsonObject { put("op", "help"); put("reason", reason); put("note", note) }))

/** Its label, as a PDF (refused with 409 while it's on its way). */
suspend fun TyrebiterApi.courierLabel(id: Long): ByteArray = callBytes("/api/couriers/$id/label")
