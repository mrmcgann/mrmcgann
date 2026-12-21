package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Shipping, the Trade Me way (migration 90): the ways a buyer can get it, the address it goes to, and the words with a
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

    /** The day it's to be sent by, to the seller ("Send it by Wednesday 23 December.") or the buyer. */
    fun sendByLine(day: String?, seller: Boolean): String? {
        val d = BuyLines.enquiryDay(day ?: "")
        if (d.isEmpty()) return null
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
        return if (c.kind == "pickup") null else ShipLines.shipToProblem(address)
    }

    /** What Buy Now (or choosing on the purchase page) sends: the way's key, and the tidied address unless it's picked up. */
    fun body(choices: List<DeliveryChoice>): Map<String, JsonElement> {
        val c = chosen(choices) ?: return emptyMap()
        val o = mutableMapOf<String, JsonElement>("delivery" to JsonPrimitive(c.key))
        if (c.kind != "pickup" && c.kind != "combine") o["shipTo"] = ShipLines.cleanShipTo(address).json
        return o
    }
}
