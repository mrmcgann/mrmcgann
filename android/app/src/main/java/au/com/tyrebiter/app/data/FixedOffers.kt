package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

// Fixed Price Offers, the reference site's way (migration 131): within 45 days of an auction or a Buy Now listing closing without
// selling, its seller sends one offer, at a price they choose, to the members who bid on it or watched it, for 1, 3 or 7
// days; whoever accepts first buys it, as Buy Now does. The words are shared.json's ("buy" → "fixedOffer" and "mine" →
// "fixedOffer"), their blanks filled once each as src/lib/fixedOffers.ts fills them (held by app.json's cases). The
// iPhone kit's FixedOffers.swift is the same.

/** A seller's Fixed Price Offer sent to the member, as `fixed_offer_mine()` gives it (on /api/lots/{id}/me as
 *  `fixed_offer`, and on the watchlist): never anyone else's. */
@Serializable
data class FixedOfferView(
    val price: Double = 0.0,
    /** How many are left of it, and how many it offered (one, unless it's a Buy Now listing's). */
    val left: Int = 1,
    val quantity: Int = 1,
    @SerialName("buy_only") val buyOnly: Boolean = false,
    @SerialName("ends_at") val endsAt: String = "",
    /** open, sold, withdrawn or ended; and theirs ([mine]): sent, accepted or declined. */
    val status: String = "open",
    val mine: String = "sent",
    val bought: Int? = null,
    @SerialName("invoice_id") val invoiceId: String? = null,
    /** The listing's state (its clock) and the seller's member name. */
    val state: String? = null,
    val seller: String? = null,
) {
    /** It can still be accepted. */
    val isOpen: Boolean get() = status == "open" && mine == "sent"
}

/** Whether the member can ask the seller for one (`fixed_offer_ask_state()`, on /api/lots/{id}/me as `fixed_ask`). */
@Serializable
data class FixedAsk(val can: Boolean = false, val asked: Boolean = false)

/** The seller's offer as they see it (`fixed_offer_doc()`): how it's going, never who it went to. */
@Serializable
data class FixedOfferDoc(
    val id: Long = 0,
    val price: Double = 0.0,
    val quantity: Int = 1,
    val sold: Int = 0,
    val days: Int = 3,
    @SerialName("sent_to") val sentTo: Int = 0,
    @SerialName("ends_at") val endsAt: String = "",
    val status: String = "open",
    val accepted: Int = 0,
    val declined: Int = 0,
)

/** My listings' short of it for a closed listing (`fixed_offer_brief()`). */
@Serializable
data class FixedOfferBrief(
    val can: Boolean = false,
    val reach: Int? = null,
    val asks: Int = 0,
    val offer: FixedOfferDoc? = null,
) {
    /** Worth showing: one can go to someone, someone asked, or one's been sent. */
    val shown: Boolean get() = offer != null || (can && ((reach ?: 0) > 0 || asks > 0))
}

/** What sending one needs (GET /api/seller/fixed-offer: `fixed_offer_view()`). */
@Serializable
data class FixedOfferSendView(
    val can: Boolean = false,
    val problem: String? = null,
    val until: String = "",
    val left: Int = 1,
    val state: String? = null,
    val prices: Prices = Prices(),
    val bidders: List<Bidder> = emptyList(),
    val watchers: Int = 0,
    val asks: Int = 0,
) {
    /** One of its bidders, by the made-up name its bid history shows them by, and their highest bid. */
    @Serializable
    data class Bidder(val key: String = "", val top: Double = 0.0, val highest: Boolean = false)

    @Serializable
    data class Prices(
        @SerialName("highest_bid") val highestBid: Double? = null,
        @SerialName("buy_now") val buyNow: Double? = null,
        val start: Double? = null,
    )

    /** What the price starts at: the highest bid, else the Buy Now price, else the start. */
    val suggested: Double? get() = prices.highestBid ?: prices.buyNow ?: prices.start
}

/** What the members would get, and how many (checking it first). */
@Serializable
data class FixedOfferCheck(val to: Int = 0, val title: String = "", val body: String = "")

/** The member's offer in lines (`fixedOfferLines()`). */
data class FixedOfferLines(val line: String, val until: String, val note: String, val done: String?, val open: Boolean)

/** The seller's offer in lines (`fixedOfferSentLines()`). */
data class FixedSentLines(val sent: String, val progress: String)

object FixedOffers {
    /** How long members have to accept it (fixed_offer_limits()). */
    val days = listOf(1, 3, 7)

    private fun money(n: Double) = Words.money(n)
    private fun fill(text: String, values: Map<String, String>) = MemberWords.fill(text, values)

    /** When it ends, as the listing's close is said: "Fri 18th Dec, 7:00pm Brisbane time" (fixedOfferWhen()). */
    fun whenLine(iso: String, zone: Zone): String = Words.closesLine(iso, zone).removePrefix("Closes: ")

    /** The member's offer: what it is, until when, how it works, and where it's up to (`words`: BuyWords.fixedOffer). */
    fun lines(o: FixedOfferView, zone: Zone, words: WordSet): FixedOfferLines {
        val w = words
        val seller = o.seller?.takeIf { it.isNotEmpty() } ?: w["theSeller"]
        val line = if (o.buyOnly) fill(w["lineEach"], mapOf("seller" to seller, "price" to money(o.price), "left" to "${o.left}"))
        else fill(w["line"], mapOf("seller" to seller, "price" to money(o.price)))
        val done = when {
            o.mine == "accepted" -> w["accepted"]
            o.mine == "declined" && o.status == "open" -> w["declined"]
            o.status == "sold" -> w["sold"]
            o.status == "withdrawn" -> w["withdrawn"]
            o.status == "ended" -> w["ended"]
            o.mine == "declined" -> w["declined"]
            else -> null
        }
        return FixedOfferLines(
            line = line,
            until = fill(w["until"], mapOf("when" to whenLine(o.endsAt, zone))),
            note = "${if (o.buyOnly && o.quantity > 1) w["several"] else w["first"]} ${w["pay"]}",
            done = done,
            open = o.isOpen,
        )
    }

    /** The watchlist's line for an offer still open to the member, or nothing. */
    fun watchLine(o: FixedOfferView?, zone: Zone, words: WordSet): String? =
        if (o == null || !o.isOpen) null else fill(words["watchLine"], mapOf("price" to money(o.price), "when" to whenLine(o.endsAt, zone)))

    /** The seller's offer: who it went to, at what and until when; how it's going (`words`: MineWords.fixedOffer). */
    fun sentLines(o: FixedOfferDoc, zone: Zone, buyOnly: Boolean, words: WordSet): FixedSentLines {
        val w = words
        val v = mapOf("n" to "${o.sentTo}", "price" to money(o.price), "quantity" to "${o.quantity}", "when" to whenLine(o.endsAt, zone))
        val sent = fill(if (buyOnly) (if (o.sentTo == 1) w["sentEachOne"] else w["sentEachMany"]) else (if (o.sentTo == 1) w["sentOne"] else w["sentMany"]), v)
        val answers = if (o.accepted > 0 || o.declined > 0) {
            listOfNotNull(
                if (o.accepted > 0) fill(w["accepted"], mapOf("n" to "${o.accepted}")) else null,
                if (o.declined > 0) fill(w["declined"], mapOf("n" to "${o.declined}")) else null,
            ).joinToString(", ") + "."
        } else w["progressNone"]
        val some = fill(w["soldSome"], mapOf("sold" to "${o.sold}", "quantity" to "${o.quantity}"))
        val progress = if (o.status == "sold") {
            if (buyOnly && o.quantity > 1) some else w["soldOne"]
        } else {
            listOfNotNull(
                if (buyOnly && o.sold > 0) some else null,
                when (o.status) { "withdrawn" -> w["withdrawn"]; "ended" -> w["ended"]; else -> null },
                answers,
            ).joinToString(" ")
        }
        return FixedSentLines(sent, progress)
    }

    /** "1 day", "3 days" */
    fun dayLabel(n: Int, words: WordSet): String = if (n == 1) words["dayOne"] else fill(words["dayMany"], mapOf("n" to "$n"))

    /** A price as the seller types it: whole dollars, $1 to $10,000,000 (fixedPriceProblem()). */
    fun priceProblem(text: String): String? {
        val n = text.filterNot { it in "$, " }.toDoubleOrNull()
        return if (text.isBlank() || n == null || n != Math.floor(n) || n < 1 || n > 10_000_000) "Give your price in whole dollars, from $1." else null
    }

    /** The price typed, as a number ("$1,250" is 1250). */
    fun priceOf(text: String): Double = text.filterNot { it in "$, " }.toDoubleOrNull() ?: 0.0
}

// ---- the calls

/** What sending one needs, for the seller's own closed listing. */
suspend fun TyrebiterApi.fixedOffer(lotId: Long): FixedOfferSendView =
    decode(FixedOfferSendView.serializer(), call("GET", "/api/seller/fixed-offer?lotId=$lotId"))

/** The seller's offer as they've filled it in: the price (each, for a Buy Now listing's), how long, how many, and who. */
data class FixedOfferInput(val price: Double, val days: Int, val quantity: Int, val bidders: List<String>, val watchers: Boolean)

private fun fixedBody(lotId: Long, op: String, o: FixedOfferInput): JsonObject =
    buildJsonObject {
        put("lotId", lotId); put("op", op); put("price", o.price); put("days", o.days); put("quantity", o.quantity)
        put("bidders", JsonArray(o.bidders.map { JsonPrimitive(it) })); put("watchers", o.watchers)
    }

/** Checks it: exactly what the members would get, and how many, changing nothing. */
suspend fun TyrebiterApi.checkFixedOffer(lotId: Long, offer: FixedOfferInput): FixedOfferCheck =
    decode(FixedOfferCheck.serializer(), call("POST", "/api/seller/fixed-offer", fixedBody(lotId, "check", offer)))

/** Sends it. */
suspend fun TyrebiterApi.sendFixedOffer(lotId: Long, offer: FixedOfferInput) {
    call("POST", "/api/seller/fixed-offer", fixedBody(lotId, "send", offer))
}

/** Withdraws it, until someone accepts it. */
suspend fun TyrebiterApi.withdrawFixedOffer(lotId: Long) {
    call("POST", "/api/seller/fixed-offer", buildJsonObject { put("lotId", lotId); put("op", "withdraw") })
}

/** Accepts the offer sent to the member: a purchase (how many, and how they'll get it: `DeliveryDraft.body()`). The
 *  purchase's id. */
suspend fun TyrebiterApi.acceptFixedOffer(lotId: Long, quantity: Int = 1, delivery: Map<String, JsonElement> = emptyMap()): String? {
    val body = JsonObject(mapOf("lotId" to JsonPrimitive(lotId), "op" to JsonPrimitive("accept"), "quantity" to JsonPrimitive(quantity)) + delivery)
    return TyrebiterApi.json.parseToJsonElement(call("POST", "/api/fixed-offer", body)).jsonObject["invoice_id"]?.jsonPrimitive?.contentOrNull
}

/** Says no thanks. */
suspend fun TyrebiterApi.declineFixedOffer(lotId: Long) {
    call("POST", "/api/fixed-offer", buildJsonObject { put("lotId", lotId); put("op", "decline") })
}

/** Asks the seller for one (they're told someone asked, never who). */
suspend fun TyrebiterApi.askFixedOffer(lotId: Long) {
    call("POST", "/api/fixed-offer", buildJsonObject { put("lotId", lotId); put("op", "ask") })
}
