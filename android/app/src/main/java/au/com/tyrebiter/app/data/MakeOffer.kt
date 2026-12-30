package au.com.tyrebiter.app.data

import java.time.Instant
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

// Make an offer, with counter-offers, the reference site's way (migration 150): a private seller lets buyers offer less than the
// price on a listing that's still open. The seller accepts it, declines it or sends one counter-offer back; each runs 24
// hours, or until the listing closes. Accepting is a sale, and what it sold for stays between the two of them. The words
// are shared.json's ("buy" → "makeOffer" and "mine" → "offers"), their blanks filled as src/lib/makeOffer.ts fills them,
// held by app.json's cases. The rules are the database's. The iPhone kit's MakeOffer.swift is the same.

/** An offer, as the database gives it to its buyer or its seller (`price_offer_doc()`). */
@Serializable
data class PriceOffer(
    val id: Long = 0,
    /** Which of theirs on this listing it is (they can make seven). */
    val n: Int = 1,
    /** How much, for each. */
    val amount: Double = 0.0,
    val quantity: Int = 1,
    /** How they'd get it, chosen as they offered, and its shipping. */
    val delivery: DeliveryChoice? = null,
    val shipping: Double? = null,
    @SerialName("sent_at") val sentAt: String = "",
    @SerialName("ends_at") val endsAt: String = "",
    /** open, countered, accepted, declined, withdrawn, ended or closed (with why). */
    val status: String = "open",
    val why: String? = null,
    /** The seller's counter-offer, for each, and until when it can be answered. */
    val counter: Double? = null,
    @SerialName("counter_ends_at") val counterEndsAt: String? = null,
    /** The purchase it became. */
    @SerialName("invoice_id") val invoiceId: String? = null,
    /** For its seller: who it's from by their member name (null without one) and their feedback, no more. */
    val from: String? = null,
    val feedback: FeedbackSummary? = null,
) {
    /** It's still with one of them: the seller has it, or a counter-offer is with the buyer. */
    val waiting: Boolean get() = status == "open" || status == "countered"
}

/**
 * The member's side of a listing that takes offers (`price_offer_mine()`, on /api/lots/{id}/me as `price_offer`): whether
 * they can make one now, what it has to be between, how many they've left, and their latest.
 */
@Serializable
data class MyPriceOffer(
    val can: Boolean = false,
    /** Why it can't take one now, in the database's words (null: it can). */
    val problem: String? = null,
    val min: Double = 1.0,
    val max: Double? = null,
    /** How many can be offered for (what's left of a Buy Now only listing; one for anything else). */
    val stock: Int = 1,
    val used: Int = 0,
    val left: Int = 0,
    val offer: PriceOffer? = null,
    /** The purchase a counter-offer just accepted became. */
    @SerialName("invoice_id") val invoiceId: String? = null,
)

/**
 * The seller's side of a listing (`price_offers_for()`, on GET /api/seller/listings as `price_offers`): whether it takes
 * offers, the ones waiting (the soonest to run out first) and the earlier ones.
 */
@Serializable
data class ListingOffers(
    val on: Boolean = false,
    /** It's open, so it can be turned on or off. */
    val can: Boolean = false,
    val problem: String? = null,
    /** The most a counter-offer can be (null: any amount). */
    val max: Double? = null,
    val open: List<PriceOffer> = emptyList(),
    val earlier: List<PriceOffer> = emptyList(),
)

/** Where the member's latest offer is up to, in lines (`myOfferLines()`), and what they can do about it. */
data class MyOfferLines(val title: String, val line: String, val until: String? = null, val act: Act? = null, val again: String? = null) {
    /** Take it back, or answer a counter-offer. */
    enum class Act { TakeBack, Answer }
}

/** An offer in its seller's list, in lines (`sellerOfferLines()`). */
data class SellerOfferLines(val who: String, val feedback: String, val price: String, val how: String, val until: String)

/** One of a seller's offers still to answer, for My listings' box (`offersToAnswer()`). */
data class OfferToAnswer(val lot: Long, val title: String, val line: String, val offer: PriceOffer)

object MakeOffer {
    /** price_offer_limits(): how long each runs, how many a buyer can make on a listing, and the highest. */
    const val HOURS = 24
    const val MOST = 7
    const val PRICE_MAX = 10_000_000.0

    private fun fill(text: String, values: Map<String, String>) = MemberWords.fill(text, values)

    /** "$250", or for several "$60 for 2 ($30 each)" (offerMoney()). */
    fun money(amount: Double, quantity: Int = 1): String =
        if (quantity > 1) "${Words.money(amount * quantity)} for $quantity (${Words.money(amount)} each)" else Words.money(amount)

    /** What an offer has to be between; no most: any amount. */
    data class Range(val min: Double, val max: Double?)

    /** What an offer on a listing has to be between (offerRange()): a dollar more than the bidding, up to the asking price,
     *  or under the Buy Now price while it can be bought at it. */
    fun range(l: CardLot): Range {
        val bid = l.currentBid ?: 0.0
        val buy = l.buyNowPrice ?: 0.0
        val min = if (l.method == "auction" && l.bidCount > 0) bid + 1 else 1.0
        val max = when {
            l.method == "classified" -> l.askingPrice ?: 0.0
            l.method == "buynow" -> buy - 1
            buy > 0 && bid < buy -> buy - 1
            else -> null
        }
        return Range(min, max)
    }

    /** Whether a listing takes offers now, from what anyone can see of it (takesOffers()). */
    fun takes(l: CardLot, now: Instant): Boolean {
        if (!l.takesOffers || l.sellerType != "private" || l.status != "live") return false
        val ends = Words.instant(l.endsAt) ?: return false
        if (!ends.isAfter(now)) return false
        if (Words.instant(l.startsAt)?.isAfter(now) == true) return false
        if (l.method == "auction" && l.hasReserve && l.reserveMet) return false
        if (l.method == "buynow" && maxOf(l.quantity, 1) - l.quantitySold < 1) return false
        val r = range(l)
        return r.max == null || r.max >= r.min
    }

    /** What an offer can be, under the amount (`w`: BuyWords.makeOffer). */
    fun hint(min: Double, max: Double?, w: WordSet): String = when {
        min > 1 && max == null -> fill(w["wholeMin"], mapOf("min" to Words.money(min)))
        min > 1 -> fill(w["wholeBoth"], mapOf("min" to Words.money(min), "max" to Words.money(max)))
        max != null -> fill(w["wholeMax"], mapOf("max" to Words.money(max)))
        else -> w["whole"]
    }

    /** An amount as it's typed ("$1,250"), or null when it isn't one in whole dollars (offerAmount()). */
    fun amount(text: String): Double? {
        val t = text.filterNot { it == '$' || it == ',' || it.isWhitespace() }
        val n = if (t.isEmpty()) null else t.toDoubleOrNull()
        return n?.takeIf { it.isFinite() && it == Math.floor(it) && it >= 1 && it <= PRICE_MAX }
    }

    /** What's wrong with an offer before it's sent (the database checks it again), or null. */
    fun problem(text: String, min: Double, max: Double?, w: WordSet): String? {
        val n = amount(text) ?: return w["notWhole"]
        if (n < min) return fill(w["tooLow"], mapOf("bid" to Words.money(min - 1), "min" to Words.money(min)))
        if (max != null && n > max) return fill(w["tooHigh"], mapOf("max" to Words.money(max)))
        return null
    }

    /** What's wrong with a counter-offer before it's sent, or null: more than the offer, up to the listing's price
     *  (`w`: MineWords.offers). */
    fun counterProblem(text: String, theirs: Double, max: Double?, w: WordSet): String? {
        val n = amount(text) ?: return w["notWhole"]
        if (n <= theirs) return fill(w["tooLow"], mapOf("price" to Words.money(theirs)))
        if (max != null && n > max) return fill(w["tooHigh"], mapOf("max" to Words.money(max)))
        return null
    }

    /** What a counter-offer can be, under the amount. */
    fun counterHint(amount: Double, max: Double?, w: WordSet): String =
        if (max != null) fill(w["counterHintMax"], mapOf("price" to Words.money(amount), "max" to Words.money(max)))
        else fill(w["counterHint"], mapOf("price" to Words.money(amount)))

    private fun filled(text: String, o: PriceOffer, zone: Zone): String = fill(text, mapOf(
        "price" to money(o.amount, o.quantity),
        "counter" to (o.counter?.let { money(it, o.quantity) } ?: ""),
        "most" to "$MOST",
        "when" to FixedOffers.whenLine(if (o.status == "countered") o.counterEndsAt ?: o.endsAt else o.endsAt, zone),
    ))

    /** Where the member's latest offer is up to: its heading and lines, what they can do about it, and whether another can
     *  be made (`w`: BuyWords.makeOffer). */
    fun mine(m: MyPriceOffer, zone: Zone, w: WordSet): MyOfferLines? {
        val o = m.offer ?: return null
        val countered = (o.counter ?: 0.0) > 0
        if (o.status == "open") {
            return MyOfferLines(w["yours"], filled(w["sent"], o, zone), filled(w["sentUntil"], o, zone), MyOfferLines.Act.TakeBack)
        }
        val again = when {
            m.can -> fill(w["left"], mapOf("left" to "${m.left}"))
            m.problem == null && m.left <= 0 && o.status != "accepted" -> fill(w["most"], mapOf("most" to "$MOST"))
            else -> null
        }
        if (o.status == "countered") {
            return MyOfferLines(w["forYou"], filled(w["counter"], o, zone), filled(w["counterUntil"], o, zone), MyOfferLines.Act.Answer, again)
        }
        val line = filled(w[o.status + if (countered) "Counter" else ""], o, zone)
        val why = if (o.status == "closed") w.map("why")[o.why ?: ""] else null
        return MyOfferLines(w["yours"], if (why != null) "$line $why" else line, again = again)
    }

    /** The watchlist's line for an offer still going, or null. */
    fun watchLine(o: PriceOffer?, zone: Zone, w: WordSet): String? = when (o?.status) {
        "open" -> filled(w["watchSent"], o, zone)
        "countered" -> filled(w["watchCounter"], o, zone)
        else -> null
    }

    /** How the buyer would get it, in the seller's list (offerDeliveryLine()). */
    fun deliveryLine(d: DeliveryChoice?, shipping: Double?): String {
        val ship = shipping ?: 0.0
        return when (d?.kind) {
            "free" -> "They'd have it sent, with your free shipping."
            "ship" -> "They'd have it sent: ${d.label}, ${if (ship > 0) "${MemberWords.moneyAuto(ship)} on top." else "free."}"
            "combine" -> "They'd have it sent with their other purchase from you${if (ship > 0) ", ${MemberWords.moneyAuto(ship)} on top." else "."}"
            "later" -> "They'd like it sent, with the shipping cost arranged after the sale."
            else -> "They'd pick it up."
        }
    }

    /** An offer in the seller's list: who, how much, how they'd get it, and until when it can be answered (or that a
     *  counter-offer is with them) (`w`: MineWords.offers). */
    fun seller(o: PriceOffer, zone: Zone, w: WordSet) = SellerOfferLines(
        who = name(o, w),
        feedback = Words.feedbackLine(o.feedback),
        price = money(o.amount, o.quantity),
        how = deliveryLine(o.delivery, o.shipping),
        until = filled(if (o.status == "countered") w["countered"] else w["answerBy"], o, zone),
    )

    private fun name(o: PriceOffer, w: WordSet) = o.from?.takeIf { it.isNotEmpty() } ?: w["someone"]

    /** Whether the listing takes offers now, for its seller: on, off, or why it can't take one now (offersNowLine()). */
    fun nowLine(on: Boolean, problem: String?, w: WordSet): String =
        if (!on) w["off"] else if (problem.isNullOrEmpty()) w["on"] else "${problem.first().uppercaseChar()}${problem.drop(1)}."

    /** Accepting one, asked first: the listing closes, or (some of a Buy Now only listing's) the rest stay listed. */
    fun acceptAsk(o: PriceOffer, left: Int, w: WordSet): String =
        fill(if (left > o.quantity) w["acceptAskSome"] else w["acceptAsk"], mapOf("price" to money(o.amount, o.quantity)))

    /** An earlier offer in the seller's list: "Ava150 offered $250: you declined it". */
    fun earlierLine(o: PriceOffer, zone: Zone, w: WordSet): String {
        val how = w.map("how")
        val text = if (o.status == "closed") how[o.why ?: ""] ?: how["listing"] else how[o.status + if ((o.counter ?: 0.0) > 0) "Counter" else ""] ?: how["ended"]
        return fill(w["offered"], mapOf("name" to name(o, w), "price" to money(o.amount, o.quantity), "how" to filled(text ?: "", o, zone)))
    }

    /** Every offer waiting on the seller, from their listings: the one that runs out soonest first (offersToAnswer()). */
    fun toAnswer(rows: List<MyListing>, zone: (String?) -> Zone, w: WordSet): List<OfferToAnswer> =
        rows.flatMap { l ->
            (l.priceOffers?.open ?: emptyList()).filter { it.status == "open" }.map { o ->
                OfferToAnswer(l.id, l.title, fill(w["toAnswerLine"], mapOf(
                    "price" to money(o.amount, o.quantity), "name" to name(o, w), "when" to FixedOffers.whenLine(o.endsAt, zone(l.state)),
                )), o)
            }
        }.sortedWith(compareBy({ it.offer.endsAt }, { it.offer.id }))
}

/** The listing with its price, bids and what's left as they are now (news of it: [LivePrices]), unless this copy's newer. */
fun CardLot.now(live: LiveState?): CardLot = if (live == null || (live.id != id && live.id != 0L) || live.rev < rev) this else copy(
    status = live.status, currentBid = live.currentBid, bidCount = live.bidCount, endsAt = live.endsAt ?: endsAt, reserveMet = live.reserveMet,
    hasReserve = live.hasReserve, soldPrice = live.soldPrice,
    buyNowPrice = live.buyNowPrice, quantity = live.quantity, quantitySold = live.quantitySold, rev = live.rev,
)

// ---- the calls

/** Makes an offer: how much for each, how many, and how they'd get it (`DeliveryDraft.body()`). Their side of the listing,
 *  with it waiting on the seller. */
suspend fun TyrebiterApi.makeOffer(lotId: Long, amount: Double, quantity: Int = 1, delivery: Map<String, JsonElement> = emptyMap()): MyPriceOffer {
    val body = JsonObject(mapOf(
        "lotId" to JsonPrimitive(lotId), "op" to JsonPrimitive("make"), "amount" to JsonPrimitive(amount), "quantity" to JsonPrimitive(quantity),
    ) + delivery)
    return decode(MyPriceOffer.serializer(), call("POST", "/api/price-offer", body))
}

/** Takes their offer back ("withdraw"), or answers a counter-offer ("accept", a purchase: its [MyPriceOffer.invoiceId];
 *  "decline"). */
suspend fun TyrebiterApi.replyToOffer(lotId: Long, op: String): MyPriceOffer =
    decode(MyPriceOffer.serializer(), call("POST", "/api/price-offer", buildJsonObject { put("lotId", lotId); put("op", op) }))

/** The seller answers one: "accept" (a sale: true), "decline", "counter" with an amount, or "take-back" their
 *  counter-offer. */
suspend fun TyrebiterApi.answerOffer(offerId: Long, op: String, amount: Double? = null): Boolean {
    val said = call("POST", "/api/seller/price-offer", buildJsonObject { put("offerId", offerId); put("op", op); amount?.let { put("amount", it) } })
    return runCatching { TyrebiterApi.json.parseToJsonElement(said).jsonObject["invoice_id"]?.jsonPrimitive?.contentOrNull }.getOrNull() != null
}

/** Whether the seller's listing takes offers. */
suspend fun TyrebiterApi.takeOffers(lotId: Long, on: Boolean) {
    call("POST", "/api/seller/price-offer", buildJsonObject { put("lotId", lotId); put("op", "switch"); put("on", on) })
}
