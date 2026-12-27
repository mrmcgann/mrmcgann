package au.com.tyrebiter.app.data

import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Shipping, the reference site's way (migration 90): the ways a buyer can get it, the address it goes to, and the words with a
// number in them, the website's word for word (src/lib/shipping.ts), held by tests/fixtures/words/app.json's shipTotal,
// shippingCell, shipTo and deliverySent cases, which the iPhone app's tests read too.

/**
 * One way a buyer can get it, as the API gives a listing's (its `delivery`: lot_delivery_choices()) and as a purchase
 * keeps the one chosen: pick-up, free shipping, one of the seller's shipping costs (each item's or the order's, on a Buy
 * Now only listing of several), or shipping the seller prices after the sale.
 */
@Serializable
data class DeliveryChoice(
    val key: String = "",
    val kind: String = "",
    val label: String = "",
    val cost: Double? = null,
    val per: String? = null,
    /** combined shipping (migration 92), as a purchase keeps it: the purchase it goes with, its reference and title */
    val with: String? = null,
    @SerialName("with_title") val withTitle: String? = null,
    /** delivery times (migration 93): how long delivery takes once it's sent, in business days, and the estimated
     *  delivery if it's paid now (two days, "YYYY-MM-DD") */
    val days: List<Int>? = null,
    val arrive: List<String?>? = null,
    /** where a shipping option delivers to, when its template says (migration 94): "AU" (Australia-wide) or one state */
    val to: String? = null,
)

/** The member's other purchase from the seller combined shipping goes with (migration 92; my_lot_state()'s and
 *  sale_contacts()'s `combine`): on its way to them and not paid for yet, and where it's going. */
@Serializable
data class CombineWith(val invoice: String = "", val ref: String = "", val title: String = "", @SerialName("ship_to") val shipTo: ShipTo? = null)

/** Where the buyer wants it sent. Only the seller sees it (and our team, if something goes wrong). */
@Serializable
data class ShipTo(
    val name: String = "",
    val line1: String = "",
    val line2: String? = null,
    val suburb: String = "",
    val state: String = "",
    val postcode: String = "",
) {
    /** As the API takes it (the website's cleanShipTo(), sent tidied). */
    val json: JsonObject
        get() = buildJsonObject {
            put("name", name); put("line1", line1)
            if (!line2.isNullOrEmpty()) put("line2", line2)
            put("suburb", suburb); put("state", state); put("postcode", postcode)
        }
}

/** shipping.ts: what a choice comes to, the cell a purchase shows, the address checked and tidied, and in a line. */
object ShipLines {
    /** The states an address can be in (ship_to_clean() takes the same). */
    val states = listOf("ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA")

    /** What a choice's shipping comes to for how many they buy: each item's, once for the order, nothing for pick-up or
     *  free shipping, or null while the seller is to send it. */
    fun shipTotal(c: DeliveryChoice?, quantity: Int = 1): Double? {
        if (c == null || c.kind == "later") return null
        val cost = c.cost?.takeIf { it.isFinite() } ?: return null
        val q = maxOf(1, quantity)
        return MemberWords.jsRound(cost * (if (c.per == "item") q else 1) * 100) / 100
    }

    /** The shipping a purchase shows beside "Shipping": "Free", "$75 ($25 each)", "$25 for the order", the seller's cost
     *  once sent (with their note), or that it's to come; nothing for a pick-up. */
    fun shippingCell(d: DeliveryChoice?, shipping: Double?, quantity: Int = 1, note: String? = null, words: WordSet): String? {
        if (d == null || d.kind == "pickup") return null
        val q = maxOf(1, quantity)
        if (d.kind == "later") {
            if (shipping == null) return words["costToCome"]
            val n = (note ?: "").trim()
            return MemberWords.moneyAuto(shipping) + if (n.isEmpty()) "" else " ($n)"
        }
        val total = shipping ?: shipTotal(d, q) ?: 0.0
        if (total == 0.0) return words["free"]
        if (q > 1 && d.per == "item") return "${MemberWords.moneyAuto(total)} (${MemberWords.moneyAuto(d.cost ?: 0.0)} each)"
        if (q > 1 && d.per == "order") return "${MemberWords.moneyAuto(total)} for the order"
        return MemberWords.moneyAuto(total)
    }

    /** What's wrong with a delivery address (null when it's fine): ship_to_clean() refuses with the same words. */
    fun shipToProblem(a: ShipTo?): String? {
        fun t(s: String?) = (s ?: "").trim()
        if (t(a?.name).length < 2) return "Add the name to send it to."
        if (t(a?.line1).length < 3) return "Add the street address."
        if (t(a?.suburb).length < 2) return "Add the suburb."
        if (t(a?.state).uppercase() !in states) return "Choose the state."
        if (!Regex("^[0-9]{4}$").matches(t(a?.postcode))) return "Add the 4-digit postcode."
        return null
    }

    /** A delivery address, tidied the way ship_to_clean() keeps it. */
    fun cleanShipTo(a: ShipTo): ShipTo {
        fun t(s: String?, max: Int) = (s ?: "").replace(Regex("\\s+"), " ").trim().let { if (it.length > max) it.substring(0, max) else it }
        val line2 = t(a.line2, 120)
        return ShipTo(t(a.name, 80), t(a.line1, 120), line2.ifEmpty { null }, t(a.suburb, 60), t(a.state, 3).uppercase(), t(a.postcode, 4))
    }

    /** An address on the seller's sale: "Mel Hollis, 12 Example St, Unit 4, Paddington QLD 4064". */
    fun shipToLine(a: ShipTo?): String {
        if (a == null) return ""
        val last = listOf(a.suburb, a.state, a.postcode).filter { it.isNotEmpty() }.joinToString(" ")
        return listOf(a.name, a.line1, a.line2 ?: "", last).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(", ")
    }

    /** "You sent the shipping cost: $35.50. Change it until the sale's paid." (DELIVERY_WORDS.sent) */
    fun deliverySent(amount: Double) = "You sent the shipping cost: ${MemberWords.moneyAuto(amount)}. Change it until the sale's paid."

    /** A listing's combined shipping, as its page says it (combineLine(): migration 92): "Combined shipping, with another
     *  item from this seller: $2 each". */
    fun combineLine(cost: Double, per: String?): String {
        val tail = when (per) { "item" -> " each"; "order" -> " an order"; else -> "" }
        return "Combined shipping, with another item from this seller: " + if (cost > 0) MemberWords.moneyAuto(cost) + tail else "free"
    }

    /** Combined shipping, chosen: what it goes with (DELIVERY_WORDS.combineWith), or why it can't be chosen yet
     *  (DELIVERY_WORDS.combineOnly), from the shared words. */
    fun combineWith(w: CombineWith?, words: WordSet): String {
        if (w == null) return words["combineOnly"]
        val place = shipToLine(w.shipTo)
        return "It's sent with your ${w.title} (${w.ref})" + (if (place.isEmpty()) "" else ", to $place") + "."
    }

    // ---- shipping by destination, and delivery estimates in search (migration 94; shipping.ts' words, held by app.json's
    // cases): each shipping option on a template delivers Australia-wide or to one state or territory, and a search
    // result's card shows the shipping and expected delivery to where the buyer is (the reference site's "delivery location")

    /** The states' names (shipPlace(), held for every one by app.json's shipPlace cases). */
    private val stateNames = mapOf("ACT" to "Australian Capital Territory", "NSW" to "New South Wales", "NT" to "Northern Territory", "QLD" to "Queensland",
        "SA" to "South Australia", "TAS" to "Tasmania", "VIC" to "Victoria", "WA" to "Western Australia")

    /** Where a shipping option can deliver to, as the website reads it: "AU" or a state, in capitals; null otherwise. */
    fun destOf(code: String?): String? {
        val c = (code ?: "").trim().uppercase()
        return if (c == "AU" || stateNames.containsKey(c)) c else null
    }

    /** A destination as a sentence says it: "Australia-wide", "Queensland", "the Northern Territory" (shipPlace()). */
    fun shipPlace(code: String?): String {
        val c = destOf(code) ?: return ""
        if (c == "AU") return "Australia-wide"
        val name = stateNames[c] ?: c
        return if (c == "NT" || c == "ACT") "the $name" else name
    }

    /** A destination as a list says it: "Australia-wide", "Queensland", "Northern Territory" (shipDestName()). */
    fun shipDestName(code: String?): String {
        val c = destOf(code) ?: return ""
        return if (c == "AU") "Australia-wide" else stateNames[c] ?: c
    }

    /** A shipping cost in its box, while it isn't being typed: "15", "8.50", and nothing where there's none (costText()). */
    fun costText(cost: Double?): String = when {
        cost == null || !cost.isFinite() -> ""
        cost % 1.0 == 0.0 -> MemberWords.plain(cost)
        else -> String.format(Locale.ROOT, "%.2f", cost)
    }

    /** A shipping option's limit: "Queensland only" (null when it goes Australia-wide or doesn't say; destOnly()). */
    fun destOnly(code: String?): String? {
        val c = destOf(code) ?: return null
        if (c == "AU") return null
        return stateNames[c]?.let { "$it only" }
    }

    /** A delivery time's business days ("2-5": 2 to 5; shipTimeDays()), or null for one that isn't. */
    fun shipTimeDays(key: String?): Pair<Int, Int>? {
        if (shipTimeLabel(key) == null || key == null) return null
        val parts = key.split("-").mapNotNull { it.toIntOrNull() }
        val a = parts.firstOrNull() ?: return null
        return a to (parts.getOrNull(1) ?: a)
    }

    /** What's wrong with sending a shipping option to a state (null when it goes there; reachProblem()). */
    fun reachProblem(kind: String?, to: String?, state: String?): String? {
        val t = destOf(to)
        if (kind != "ship" || t == null || t == "AU") return null
        return if (destOf(state) == t) null else "That shipping option only delivers to ${shipPlace(t)}."
    }

    /** A search result's shipping lines for the state the buyer's delivering to (cardShipping(); null while we don't
     *  know): free shipping and how long it takes; else the cheapest option that reaches them with its expected delivery;
     *  "Shipping from $8" while we don't know where they are, or for options that don't say; "No shipping to Victoria"
     *  when none does; "Shipping available" when it's priced after the sale; nothing for a pick-up, or a listing that
     *  isn't live. The expected delivery is the handling time and the option's delivery time, in business days. */
    fun cardShipping(
        status: String?, pickup: String?, shipFree: Boolean, shipping: List<ShipOption>, shipArrange: Boolean,
        shipHandling: Double?, shipTimes: List<String?>, state: String?,
    ): CardShipping? {
        if (status != "live" || pickup == "must") return null
        val dest = destOf(state)
        val place = if (dest == "AU") null else dest
        fun eta(i: Int): String? {
            val h = shipHandling ?: return null
            if (!h.isFinite()) return null
            val d = shipTimeDays(shipTimes.getOrNull(i)) ?: return null
            val n = maxOf(0, MemberWords.jsRound(h).toInt())
            val lo = n + d.first
            val hi = n + d.second
            return if (lo == hi) "Expected delivery in $lo business day${if (lo == 1) "" else "s"}" else "Expected delivery in $lo–$hi business days"
        }
        fun money(cost: Double) = MemberWords.moneyAuto(cost)
        if (shipFree) return CardShipping("Free shipping", eta(0), true)
        data class Opt(val i: Int, val cost: Double, val to: String?)
        val opts = shipping.mapIndexedNotNull { i, o ->
            val cost = jsNumber(o.cost)
            if (cost.isFinite() && cost >= 0) Opt(i, cost, o.dest) else null
        }
        if (opts.isNotEmpty()) {
            fun cheapest(list: List<Opt>) = list.drop(1).fold(list[0]) { a, b -> if (b.cost < a.cost) b else a }
            if (place != null) {
                val reach = opts.filter { it.to == "AU" || it.to == place }
                if (reach.isNotEmpty()) {
                    val o = cheapest(reach)
                    val line = if (o.to == "AU") (if (o.cost > 0) "${money(o.cost)} shipping Australia-wide" else "Free shipping Australia-wide")
                    else (if (o.cost > 0) "${money(o.cost)} shipping to ${shipPlace(place)}" else "Free shipping to ${shipPlace(place)}")
                    return CardShipping(line, eta(o.i), false)
                }
                val open = opts.filter { it.to == null }
                return CardShipping(if (open.isEmpty()) "No shipping to ${shipPlace(place)}" else "Shipping from ${money(cheapest(open).cost)}", null, false)
            }
            val o = cheapest(opts)
            if (o.to == "AU") return CardShipping(if (o.cost > 0) "${money(o.cost)} shipping Australia-wide" else "Free shipping Australia-wide", eta(o.i), false)
            return CardShipping("Shipping from ${money(o.cost)}", null, false)
        }
        return if (shipArrange) CardShipping("Shipping available", null, false) else null
    }

    /** A card's shipping, as its listing has it. */
    fun cardShipping(l: CardLot, state: String?): CardShipping? =
        cardShipping(l.status, l.pickup, l.shipFree, l.shipping, l.shipArrange, l.shipHandling, l.shipTimes, state)

    /** Number(v) as JavaScript reads it (a number, a string of one, null as 0), NaN otherwise. */
    private fun jsNumber(v: JsonElement?): Double = when {
        v == null -> Double.NaN
        v is kotlinx.serialization.json.JsonNull -> 0.0
        v is JsonPrimitive && v.isString -> v.content.trim().let { if (it.isEmpty()) 0.0 else it.toDoubleOrNull() ?: Double.NaN }
        v is JsonPrimitive -> v.content.toDoubleOrNull() ?: if (v.content == "true") 1.0 else if (v.content == "false") 0.0 else Double.NaN
        else -> Double.NaN
    }

    // ---- delivery times and sending it (migration 93; shipping.ts' words, held by app.json's cases)

    /** A delivery time's words: "2–5 business days", "1 business day" (SHIP_TIMES), or null for one that isn't. */
    fun shipTimeLabel(key: String?): String? = when (key) {
        "1" -> "1 business day"
        "1-2", "1-3", "2-5", "3-7", "5-10", "7-15" -> key.replace("-", "–") + " business days"
        else -> null
    }

    /** An order cut-off on the seller's clock: "2pm", "2:30pm", "12pm" (cutoffLabel()). */
    fun cutoffLabel(hhmm: String?): String {
        if (hhmm == null || !Regex("""([01][0-9]|2[0-3]):[0-5][0-9]""").matches(hhmm)) return ""
        val h = hhmm.substring(0, 2).toInt()
        val m = hhmm.substring(3)
        return "${if (h % 12 == 0) 12 else h % 12}${if (m == "00") "" else ":$m"}${if (h < 12) "am" else "pm"}"
    }

    /** How quickly the seller sends it (dispatchLine()), on their clock (`zone`: the state's city), or null without a
     *  handling time. */
    fun dispatchLine(handling: Double?, cutoff: String?, zone: String): String? {
        if (handling == null || !handling.isFinite()) return null
        val n = maxOf(0, Math.round(handling).toInt())
        val cut = cutoffLabel(cutoff)
        if (n == 0) return if (cut.isEmpty()) "Sent the same business day as it's paid." else "Sent the same business day when it's paid by $cut $zone time."
        return "Sent within ${if (n == 1) "1 business day" else "$n business days"} of payment" +
            (if (cut.isEmpty()) "" else " (paid by $cut $zone time on a business day counts from that day)") + "."
    }

    /** A choice's estimated delivery if it's paid now: "Estimated delivery: Tuesday 29 December to Monday 4 January". */
    fun arriveLine(arrive: List<String?>?): String? {
        if (arrive == null || arrive.size != 2) return null
        val a = BuyLines.enquiryDay(arrive[0] ?: "")
        val b = BuyLines.enquiryDay(arrive[1] ?: "")
        if (a.isEmpty() || b.isEmpty()) return null
        return "Estimated delivery: " + if (a == b) a else "$a to $b"
    }

    /**
     * The day it's to be sent by, to the seller ("Send it by Wednesday 23 December.") or the buyer, as where it's up to
     * says (migration 95: the sale's send_state): due today, or late with what to do now (sendByLine()).
     */
    fun sendByLine(day: String?, seller: Boolean, state: String? = null): String? {
        val d = BuyLines.enquiryDay(day ?: "")
        if (d.isEmpty()) return null
        if (state == "today") return if (seller) "Send it today, $d." else "The seller sends it today, $d."
        if (state == "late") {
            return if (seller) "Late: it was due to be sent by $d. Send it as soon as you can and mark it as sent, or tell your buyer what's holding it up."
            else "It was due to be sent by $d and isn't marked as sent yet. Ask the seller what's happening."
        }
        return if (seller) "Send it by $d." else "The seller sends it by $d."
    }

    /** How it was sent (trackingLine()): "Tracking number: 33ABC1234 (Australia Post).", "Sent with Couriers Please.". */
    fun trackingLine(courier: String?, number: String?): String? {
        val c = courier?.trim().orEmpty()
        val n = number?.trim().orEmpty()
        if (n.isNotEmpty()) return "Tracking number: $n" + (if (c.isEmpty()) "" else " ($c)") + "."
        if (c.isNotEmpty()) return "Sent with $c."
        return null
    }

    /** What's wrong with a courier or tracking number (sentProblem(); the database refuses with the same words), from
     *  the shared words: DELIVERY_WORDS.courierProblem and numberProblem. */
    fun sentProblem(courier: String, number: String, words: WordSet): String? {
        val c = courier.trim().split(Regex("""\s+""")).filter { it.isNotEmpty() }.joinToString(" ")
        val n = number.filterNot { it.isWhitespace() }
        if (c.isNotEmpty() && (c.length > 40 || !Regex("""[A-Za-z0-9 &'.()-]+""").matches(c))) return words["courierProblem"]
        if (n.isNotEmpty() && (n.length > 40 || !Regex("""[A-Za-z0-9-]+""").matches(n))) return words["numberProblem"]
        return null
    }

    /** The shipping cost a seller typed (the website's sendCost()): from $0 to $20,000, to the cent, or null. */
    fun typedCost(typed: String): Double? {
        val text = typed.trim()
        if (text.isEmpty()) return null
        val n = text.filter { it in '0'..'9' || it == '.' }.toDoubleOrNull() ?: return null
        if (!n.isFinite() || n < 0 || n > 20_000) return null
        return MemberWords.jsRound(n * 100) / 100
    }
}

/**
 * A buyer's choice as they buy: which way, the address, what's wrong (null when it can go) and what's sent with Buy Now
 * (the website's DeliveryDraft). One way only is chosen for them; the address they last used fills in.
 */
data class DeliveryDraft(val key: String? = null, val address: ShipTo = ShipTo()) {
    fun chosen(choices: List<DeliveryChoice>): DeliveryChoice? = choices.firstOrNull { it.key == key }

    fun start(choices: List<DeliveryChoice>, last: ShipTo?): DeliveryDraft =
        DeliveryDraft(if (choices.size == 1) choices[0].key else null, if (last != null && address.line1.isEmpty()) last else address)

    fun problem(choices: List<DeliveryChoice>, words: WordSet, combine: CombineWith? = null): String? {
        if (choices.isEmpty()) return null
        val c = chosen(choices) ?: return words["chooseFirst"]
        // combined shipping goes with the other purchase, to its address (migration 92)
        if (c.kind == "combine") return if (combine == null) words["combineOnly"] else null
        // and a shipping option for one state goes only to an address in it (migration 94)
        return if (c.kind == "pickup") null else ShipLines.shipToProblem(address) ?: ShipLines.reachProblem(c.kind, c.to, address.state)
    }

    /** What Buy Now (or choosing on the purchase page) sends: the way's key, and the tidied address unless it's picked up. */
    fun body(choices: List<DeliveryChoice>): Map<String, JsonElement> {
        val c = chosen(choices) ?: return emptyMap()
        val o = mutableMapOf<String, JsonElement>("delivery" to JsonPrimitive(c.key))
        if (c.kind != "pickup" && c.kind != "combine") o["shipTo"] = ShipLines.cleanShipTo(address).json
        return o
    }
}

/** A search result's shipping (migration 94; the reference site's cards): the cost line, and the expected delivery when it's known
 *  for where the buyer is. */
data class CardShipping(val line: String, val eta: String?, val free: Boolean)
