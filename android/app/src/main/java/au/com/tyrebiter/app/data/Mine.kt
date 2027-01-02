package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Instant

// My listings in the app (phase 3, part 3b), the iPhone app's in Kotlin and the website's own: the seller's listings with
// their side of each (GET /api/seller/listings), buyers' questions, the reserve, a decision below the reserve or on an
// offer, the sale, taking a listing down and listing it again. Every rule is the database's; every word is the
// website's (shared.json "words.mine"; the sentences with a number, a name or a date in them are MineLines, held to the
// website's by tests/fixtures/words/app.json "mine").

// ---- the words

/** A tab of My listings and the statuses in it ("Referred": referred and offers). */
@Serializable
data class MyTab(val key: String = "", val label: String = "", val statuses: List<String> = emptyList())

/** What a listing's status is called, and its colour by the theme's name ("sun", "mint"). */
@Serializable
data class StatusWords(val label: String = "", val colour: String = "panel")

/** My listings' words (MY_WORDS, MY_TABS, MY_STATUS, DECIDE, RESERVE_WORDS, SELLER_Q, SALE_WORDS and editing's). */
@Serializable
data class MineWords(
    val words: WordSet = WordSet(),
    val tabs: List<MyTab> = emptyList(),
    val status: Map<String, StatusWords> = emptyMap(),
    val statusAsking: Map<String, StatusWords> = emptyMap(),
    val decide: WordSet = WordSet(),
    val reserve: WordSet = WordSet(),
    val questions: WordSet = WordSet(),
    val sale: WordSet = WordSet(),
    val failedReasons: List<Choice> = emptyList(),
    val paidSteps: List<String> = emptyList(),
    val relistLine: String = "",
    val edit: Map<String, String> = emptyMap(),
    val editNote: String = "",
    val editNoteAsking: String = "",
    /** A Buy Now only listing's (migration 89): changed until one sells. */
    val editNoteBuy: String = "",
    val editLockDays: Int = 7,
    val editLocks: Map<String, String> = emptyMap(),
    /** Sending a Fixed Price Offer (migration 131): its words, and its sentences with their blanks. */
    val fixedOffer: WordSet = WordSet(),
    /** Offers on a private seller's open listing (migration 150): Start a listing's tick, the ones to answer, answering one,
     *  and how each earlier one ended ("how"); and a sale the two of them arrange between them. */
    val offers: WordSet = WordSet(),
    val arrange: WordSet = WordSet(),
    /** Telling us the sale has fallen through (migration 142): its words, and its sentences with their blanks ("{when}",
     *  "{days}", "{on}"). */
    val fellThrough: WordSet = WordSet(),
) {
    /** A listing's status in words and colour: an asking price's own where it differs (it ends rather than selling here). */
    fun status(of: MyListing): StatusWords =
        (if (of.asking) statusAsking[of.status] else null) ?: status[of.status] ?: StatusWords(of.status, "panel")

    /** How many of the listings are in each tab. */
    fun counts(listings: List<MyListing>): Map<String, Int> = tabs.associate { t -> t.key to listings.count { it.status in t.statuses } }

    /** The listings in a tab, newest first (as the API gives them). */
    fun listings(listings: List<MyListing>, tab: String): List<MyListing> {
        val statuses = tabs.firstOrNull { it.key == tab }?.statuses ?: emptyList()
        return listings.filter { it.status in statuses }
    }
}

// ---- the seller's listings

/** An offer once it's closed below the reserve (seller_lot_offers()). */
@Serializable
data class SellerOffer(val id: String = "", val amount: Double = 0.0, val status: String = "", @SerialName("created_at") val createdAt: String? = null)

/** The seller's side of a sale (seller_lot_sale()): who bought it, the money arriving, or a sale that fell through. */
@Serializable
data class SellerSale(
    val invoice: String = "",
    val ref: String = "",
    val price: Double = 0.0,
    @SerialName("due_at") val dueAt: String? = null,
    val status: String = "",
    @SerialName("buyer_says_paid_at") val buyerSaysPaidAt: String? = null,
    val buyer: Buyer? = null,
    /** The latest time the seller told us it isn't going ahead, and what they can tell us now (migration 142: the reference site's
     *  way, null while there's nothing to tell, or once it's cancelled). */
    val problem: FellThroughView? = null,
    @SerialName("fall_through") val fallThrough: FellThroughOptions? = null,
    /** The two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank transfer
     *  nor PayID taken. */
    val arrange: Boolean = false,
    /** How many, from a Buy Now only listing (migration 89), and the price each (one, and none, otherwise). */
    val quantity: Int = 1,
    @SerialName("unit_price") val unitPrice: Double? = null,
    /** How the buyer's getting it (migration 90): the way, its shipping, the total they pay and where it goes. */
    val delivery: DeliveryChoice? = null,
    val shipping: Double? = null,
    val total: Double? = null,
    @SerialName("ship_note") val shipNote: String? = null,
    @SerialName("ship_to") val shipTo: ShipTo? = null,
    /** The day it's to be sent by, and once it's sent, how (migration 93); where it's up to on the seller's clock (migration 95). */
    @SerialName("send_by") val sendBy: String? = null,
    @SerialName("sent_at") val sentAt: String? = null,
    @SerialName("sent_courier") val sentCourier: String? = null,
    @SerialName("sent_number") val sentNumber: String? = null,
    @SerialName("send_state") val sendState: String? = null,
    /** The first day the buyer can cancel it if it isn't marked as sent, and whether they can now; a cancelled sale's who
     *  and day, the refund owed and the day the seller said they'd refunded it; its dispute report (migration 96). */
    @SerialName("cancel_from") val cancelFrom: String? = null,
    @SerialName("can_cancel") val canCancel: Boolean = false,
    @SerialName("cancelled_by") val cancelledBy: String? = null,
    @SerialName("cancelled_day") val cancelledDay: String? = null,
    /** Why it was cancelled (a sale that fell through: agreed, buyer_default, fell_through). */
    @SerialName("cancel_reason") val cancelReason: String? = null,
    @SerialName("refund_due") val refundDue: Double? = null,
    @SerialName("refunded_day") val refundedDay: String? = null,
    val dispute: DisputeSummary? = null,
    /** The courier either of them has booked for it, and what one can do for its seller now (migration 162): "book", "price"
     *  (what one would cost, for a seller who's still to say what shipping is), or nothing. */
    val courier: CourierBooking? = null,
    @SerialName("courier_can") val courierCan: String? = null,
) {
    /** Cancelled by the buyer (it wasn't sent) or our team (migration 96): the refund is what's left to do. */
    val cancelled: Boolean get() = status == "cancelled"
    /** Sent to the buyer, not picked up (migration 93): it's marked as sent once it's paid. */
    val sends: Boolean get() = delivery?.kind in setOf("free", "ship", "combine", "later")
    /** A purchase from a Buy Now only listing (migration 89): one of several sales. */
    val buyOnly: Boolean get() = unitPrice != null
    /** Shipping the seller prices after the sale (migration 90): they send the buyer the cost. */
    val shipsLater: Boolean get() = delivery?.kind == "later"

    @Serializable
    data class Buyer(val name: String = "", val company: String? = null, val mobile: String? = null, val email: String? = null)

    /** The buyer's money is in: arrange the pick-up. */
    val paid: Boolean get() = status == "paid"
    /** The seller has told us it fell through, and it's waiting on the buyer or our team. */
    val problemOpen: Boolean get() = problem?.status == "open"
}

/** A listing fee's tax invoice (one per payment: the listing, an upgrade, a higher price band). */
@Serializable
data class ListingFeeRow(
    val id: Long = 0, val status: String = "", val raised: Boolean = false,
    /** On the business's monthly account (migration 82): its tax invoice is the month's, by its number once it's issued. */
    val account: Boolean = false, val invoice: String? = null,
)

/** A free promotion our team gave a listing (migration 83): what it is ("Premium"), and why. */
@Serializable
data class GivenPlan(val name: String = "", val why: String = "")

/** The feedback both ways once it's sold (seller_lot_feedback()). */
@Serializable
data class MyFeedback(val invoice: String = "", val view: SaleFeedback = SaleFeedback())

/** A listing listed again from this one: the draft, or the listing once it's live. */
@Serializable
data class Relisted(val id: Long = 0, val status: String = "")

/**
 * One purchase from a Buy Now only listing (migration 89; seller_lot_sales()), newest first: how many, for how much and
 * when, the sale as seller_lot_sale() gives one (nothing once it's cancelled: they count as unsold), and the feedback both
 * ways once it's paid or cancelled.
 */
@Serializable
data class MySale(
    val invoice: String = "",
    val ref: String = "",
    val quantity: Int = 1,
    val price: Double = 0.0,
    val status: String = "",
    val at: String? = null,
    val sale: SellerSale? = null,
    val feedback: MyFeedback? = null,
)

/**
 * One of the seller's listings with their side of it (GET /api/seller/listings: the listing's own row and the card's
 * cover, who's watching, the bids, offers, the sale, its fees, feedback, how it came down and its relist).
 */
@Serializable
data class MyListing(
    val id: Long = 0,
    val title: String = "",
    val status: String = "",
    val category: String = "",
    val backdrop: String? = null,
    @SerialName("vehicle_type") val vehicleType: String? = null,
    @SerialName("cover_url") val coverUrl: String? = null,
    val state: String? = null,
    @SerialName("current_bid") val currentBid: Double = 0.0,
    @SerialName("start_price") val startPrice: Double? = null,
    @SerialName("sold_price") val soldPrice: Double? = null,
    @SerialName("bid_count") val bidCount: Int = 0,
    @SerialName("ends_at") val endsAt: String? = null,
    val views: Int = 0,
    @SerialName("has_reserve") val hasReserve: Boolean = false,
    @SerialName("reserve_met") val reserveMet: Boolean = false,
    @SerialName("buy_now_price") val buyNowPrice: Double? = null,
    @SerialName("relisted_from") val relistedFrom: Long? = null,
    @SerialName("decision_by") val decisionBy: String? = null,
    @SerialName("live_state") val liveState: String? = null,
    val method: String? = null,
    @SerialName("asking_price") val askingPrice: Double? = null,
    /** How its asking price shows (migration 164). */
    @SerialName("price_type") val priceType: String? = null,
    @SerialName("package") val pkg: String = "basic",
    val extras: List<String> = emptyList(),
    @SerialName("run_days") val runDays: Int? = null,
    @SerialName("end_hour") val endHour: Int? = null,
    @SerialName("withdrawn_at") val withdrawnAt: String? = null,
    val watchers: Int = 0,
    val bids: List<BidRow> = emptyList(),
    val offers: List<SellerOffer> = emptyList(),
    val sale: SellerSale? = null,
    @SerialName("fee_paid") val feePaid: Boolean = true,
    val fees: List<ListingFeeRow> = emptyList(),
    val given: List<GivenPlan> = emptyList(),
    val feedback: MyFeedback? = null,
    val ended: String? = null,
    val relist: Relisted? = null,
    /** Buy Now only (migration 89): how many, how many have sold, and each purchase. */
    val quantity: Int = 1,
    @SerialName("quantity_sold") val quantitySold: Int = 0,
    val sales: List<MySale> = emptyList(),
    /** A closed auction or Buy Now listing: its Fixed Price Offer, whether one can go, and how many asked (migration 131). */
    @SerialName("fixed_offer") val fixedOffer: FixedOfferBrief? = null,
    /** The offers on one that takes them, or has had one (migration 150). */
    @SerialName("price_offers") val priceOffers: ListingOffers? = null,
    /** A vehicle's background check, with its seller's side of it (migration 157: seller_background()). */
    val background: SellerBackground? = null,
    /** Which copy of it this is: up by one each time something a screen shows of it changes (migration 177). */
    val rev: Long = 0,
) {
    /** The copy this screen has, for following it. */
    val followed: Followed get() = Followed(id, rev, status, method, Words.instant(endsAt))

    /** The listing as it is now, from news of it: never an older copy than the one shown. */
    fun now(live: LiveState): MyListing = if (live.id != id || live.rev < rev) this else copy(
        status = live.status, currentBid = live.currentBid, bidCount = live.bidCount, endsAt = live.endsAt ?: endsAt,
        hasReserve = live.hasReserve, reserveMet = live.reserveMet, soldPrice = live.soldPrice, decisionBy = live.decisionBy,
        buyNowPrice = live.buyNowPrice, quantity = live.quantity, quantitySold = live.quantitySold,
        bids = live.bids?.let { LiveRules.bidsNow(it, bids) } ?: bids, rev = live.rev,
    )

    /** Whether that's it closed, or some sold, or a bid gone past an offer: who to, and what's next, are read with the rest of the
     *  page. */
    fun more(live: LiveState): Boolean = live.id == id && live.rev >= rev &&
        (live.status != status || live.quantitySold != quantitySold || (priceOffers?.open.orEmpty().isNotEmpty() && live.bidCount != bidCount))

    /** An asking price (migration 64): its price, marked sold or taken down by its seller, renewed when it runs its time. */
    val asking: Boolean get() = method == "classified"
    /** Buy Now only (migration 89): bought at its price, as many as are left; each purchase is a sale of its own. */
    val buyOnly: Boolean get() = method == "buynow"
    /** How many are left to buy, or to relist once it's closed (leftOf()). */
    val left: Int get() = maxOf(maxOf(quantity, 1) - quantitySold, 0)
    /** What it's shown with now. */
    val plan: ListingPlan get() = ListingPlan(pkg, extras)
    /** The offers still waiting on the seller. */
    val pendingOffers: List<SellerOffer> get() = offers.filter { it.status == "pending" }
    /** The price to show: its asking price, what it sold for (from the sale, when an offer sold it: migration 150), the
     *  current bid, or where it starts. */
    val shownPrice: Double? get() = when {
        status == "sold" && !buyOnly && soldPrice == null && sale != null -> sale.price
        asking -> askingPrice ?: startPrice
        buyOnly -> buyNowPrice ?: startPrice
        status == "sold" -> soldPrice
        bidCount > 0 -> currentBid
        else -> startPrice
    }

    /** Whether the seller can still edit it (editState()). */
    fun editState(now: Instant): String = MineLines.editState(status, liveState, endsAt, bidCount.toDouble(), now, method, quantitySold)
}

/** A question a buyer asked on one of the seller's listings (seller_questions(), migration 51). */
@Serializable
data class SellerQuestion(
    val id: String = "",
    @SerialName("lot_id") val lotId: Long = 0,
    val title: String = "",
    val question: String = "",
    val answer: String? = null,
    val status: String = "",
    val at: String? = null,
    @SerialName("answered_at") val answeredAt: String? = null,
    /** It reads like a known scam (migration 186). */
    val warning: MessageWarning? = null,
) {
    val open: Boolean get() = status == "open"
}

@Serializable
private data class ListingsAnswer(val listings: List<MyListing> = emptyList())

@Serializable
private data class QuestionsAnswer(val questions: List<SellerQuestion> = emptyList())

// ---- the sentences

/**
 * A sale still to be sent (migration 95), for My listings' "To send" (the reference site's sold items by status: paid for, not yet
 * shipped): which listing, what ("2 × Alternator" for several), the sale, where it's up to and the day it's due.
 */
data class ToSend(
    val lot: Long, val what: String, val invoice: String, val ref: String, val state: String, val sendBy: String,
    /** Where the courier booked for it is (migration 162), said in place of the day it's due. */
    val courier: String? = null,
)

object MineLines {
    /** The seller's steps still to do for what was sold: the last one (the notice of disposal) is for something registered,
     *  never for parts and gear, and it's all that's left once it's paid (sellerSteps() in src/lib/marketplace.ts). */
    fun sellerSteps(steps: List<String>, parts: Boolean, paid: Boolean): List<String> =
        (if (paid) steps.takeLast(1) else steps).filter { !parts || it != steps.last() }

    private fun money(n: Double) = MemberWords.money(n, cents = false)

    /**
     * The seller's sales still to send (toSendList()): each listing's sale, or every purchase from a Buy Now only
     * listing; late first, then due today, then by the day they're due. One a courier's coming for is in hand, so never late
     * until the courier is.
     */
    fun toSendList(listings: List<MyListing>): List<ToSend> {
        val order = listOf("late", "today", "due")
        val out = mutableListOf<ToSend>()
        for (l in listings) {
            val sales = if (l.buyOnly) l.sales.map { it.sale } else listOf(l.sale)
            for (s in sales) {
                if (s == null) continue
                val state = s.sendState ?: continue
                val by = s.sendBy
                if (state !in order || by.isNullOrEmpty()) continue
                val n = maxOf(1, s.quantity)
                val c = s.courier?.takeIf { it.status in setOf("waiting", "booked") && it.line.isNotEmpty() }
                out += ToSend(l.id, if (n > 1) "$n × ${l.title}" else l.title, s.invoice, s.ref, if (c != null && !c.missed) "due" else state, by, c?.line)
            }
        }
        // a stable sort, as the website's
        return out.sortedWith(compareBy<ToSend> { order.indexOf(it.state) }.thenBy { it.sendBy }.thenBy { it.ref })
    }

    // My listings (MY_WORDS)
    fun noneInTab(label: String) = "No ${label.lowercase()} listings."
    fun reserveMet(met: Boolean?) = when (met) { null -> "None"; true -> "Met"; false -> "Not met" }
    fun passedBids(bid: Double) = "Passed in at ${money(bid)}, below your reserve."
    fun paidFor(plan: String, run: String) = "Paid for: $plan. $run."
    fun referred(bid: Double, by: String?) = "Bidding ended at ${money(bid)}, below your reserve. Decide by ${MemberWords.dateLong(by)}."
    fun offers(by: String?) = "Offers are open until ${MemberWords.dateLong(by)}."
    fun bidsTitle(n: Int) = "Bids ($n)"
    /** A free promotion our team gave it: "Given by Tyrebiter: Premium, free (why)." (MY_WORDS.given). */
    fun given(plan: String, why: String, words: WordSet): String =
        MemberWords.fill(words[if (why.isEmpty()) "given" else "givenWhy"], mapOf("plan" to plan, "why" to why.replace(Regex("[.!?]$"), "")))
    /** A listing fee's tax invoice: the first payment, an upgrade, or the higher price band an edit moved it into. */
    fun feeInvoice(raised: Boolean, upgrade: Boolean, refunded: Boolean) =
        "${if (raised) "Higher price band tax invoice" else if (upgrade) "Upgrade tax invoice" else "Listing tax invoice"}${if (refunded) " (refunded)" else ""} ›"
    fun listedFor(days: Int) = "Listed for $days days"
    fun ended(window: Int, days: Int) = "It's run its time. Still for sale? Renew it free on Basic within $window days of ending: it runs another $days days."
    fun takenDown(sold: Boolean) = if (sold) "Marked as sold. Congratulations." else "Taken down."

    // deciding on the top bid below the reserve, or an offer (DECIDE)
    fun accept(amount: Double, referral: Boolean) = "Accept${if (referral) " ${money(amount)}" else ""}"
    fun acceptAsk(amount: Double) = "Accept ${money(amount)}? It's binding: it's sold at this price, and the buyer pays you directly."
    fun declineAsk(amount: Double) = "Decline ${money(amount)}?"
    fun offerAt(amount: Double, at: String?) = "${money(amount)}${if (at != null) " · ${MemberWords.dateTime(at)}" else ""}"

    // the reserve while it's live (RESERVE_WORDS)
    fun reserveTitle(reserve: Double, met: Boolean) = "Your reserve: ${money(reserve)}${if (met) " (met)" else ""}"
    fun sellAt(bid: Double) = "Sell at ${money(bid)}"
    fun lowerAsk(to: Double) = "Lower your reserve to ${money(to)}? Once it's lowered it can't go back up."
    fun sellAsk(bid: Double) = "Sell at the current bid of ${money(bid)}? Your reserve becomes ${money(bid)}, so it sells to the highest bid at or above it when it closes."
    fun lowered(to: Double, met: Boolean) =
        "Reserve lowered to ${money(to)}.${if (met) " The bidding has reached it, so it sells to the highest bidder when it closes." else ""}"

    // the sale (SALE_WORDS) and buyers' questions (SELLER_Q)
    fun sold(price: Double, by: String?) = "Sold for ${money(price)}. Your buyer pays you directly${if (by != null) " by ${MemberWords.dateLong(by)}" else ""}."
    /** SALE_WORDS.soldSome(): a purchase from a Buy Now only listing (migration 89), waiting on the buyer's payment. */
    fun soldSome(quantity: Int, price: Double, by: String?) =
        "$quantity sold for ${money(price)}. Your buyer pays you directly${if (by != null) " by ${MemberWords.dateLong(by)}" else ""}."

    // Buy Now only (migration 89; MY_WORDS): each purchase a sale of its own
    fun soldOf(sold: Int, quantity: Int) = "$sold of $quantity sold"
    fun salesTitle(n: Int) = "Sales ($n)"
    fun saleLine(quantity: Int, price: Double, at: String?) = "$quantity for ${money(price)}${if (at != null) " · ${askedDay(at)}" else ""}"
    fun relistLeft(left: Int) = if (left == 1) "Relist the 1 left" else "Relist the $left left"
    fun questionsTitle(open: Int) = "Questions from buyers${if (open > 0) " ($open to answer)" else ""}"
    fun answered(n: Int) = "Answered in the last 30 days ($n)"
    fun asked(day: String) = "asked $day"
    /** askedDay(): "18 Dec", Brisbane's day. */
    fun askedDay(iso: String?) = MemberWords.dayMonth(iso)

    /** myListingsTab(): the tab asked for if there's one, else a decision first, then what's live, sold or waiting. */
    fun tab(asked: String?, counts: Map<String, Int>, tabs: List<String>): String {
        if (asked != null && asked in tabs) return asked
        return listOf("referred", "active", "sold", "pending").firstOrNull { (counts[it] ?: 0) > 0 } ?: "active"
    }

    /** editState(): whether a live listing can still be changed by its seller ("open"), has a bid ("bids"), or isn't live. */
    fun editState(status: String, liveState: String?, endsAt: String?, bidCount: Double, now: Instant, method: String? = null, quantitySold: Int = 0): String {
        val end = Words.instant(endsAt)
        if (status != "live" || !liveState.isNullOrEmpty() || end == null || !end.isAfter(now)) return "closed"
        // Buy Now only (migration 89): nothing changes once one has sold
        if (method == "buynow") return if (quantitySold > 0) "sold" else "open"
        return if (bidCount > 0) "bids" else "open"
    }

    /** planName(): "Basic", "Standard + Highlight". */
    fun planName(plan: ListingPlan, words: SellWords): String {
        val p = Plans.clean(plan) { words.included(it) }
        val name = { k: String -> words.packages.firstOrNull { it.key == k }?.name ?: k }
        return (listOf(name(p.pkg)) + p.extras.map { e -> words.extras.firstOrNull { it.key == e }?.name ?: e }).joinToString(" + ")
    }

    /** runLine(): "Runs 7 days, closing at 7pm". */
    fun runLine(days: Int?, hour: Int?, defaultDays: Int = 14, defaultHour: Int = 19) =
        "Runs ${days?.takeIf { it != 0 } ?: defaultDays} days, closing at ${SellLines.hourLabel(hour ?: defaultHour)}"
}

/**
 * How long an asking price runs, and its free renewal: how long it runs again, and within how long of ending (the site's
 * settings selling.classified_days, renew_days and renew_window_days, as /api/app/config gives them).
 */
data class SellingDays(val classified: Int = 90, val renew: Int = 30, val renewWindow: Int = 45) {
    /** An asking price that ran its time is renewed free within the window of ending. */
    fun renewable(endsAt: String?, now: Instant): Boolean {
        val end = Words.instant(endsAt) ?: return false
        return end.isAfter(now.minusSeconds(renewWindow * 86_400L))
    }
}

// ---- the calls

/** The listing days from the site's settings (the usual ones if it can't be read). */
suspend fun TyrebiterApi.sellingDays(): SellingDays = try {
    val prices = TyrebiterApi.json.parseToJsonElement(publicGet("/api/app/config", beside = true)).jsonObject["prices"] as? JsonObject
    fun days(key: String, fallback: Int) = ((prices?.get(key) as? JsonPrimitive)?.doubleOrNull ?: (prices?.get(key) as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull())
        ?.takeIf { it > 0 && it.isFinite() }?.toInt() ?: fallback
    SellingDays(days("classified_days", 90), days("renew_days", 30), days("renew_window_days", 45))
} catch (c: kotlinx.coroutines.CancellationException) {
    throw c
} catch (_: Exception) {
    SellingDays()
}

/** GET /api/seller/listings: the seller's latest 50, with their side of each. */
suspend fun TyrebiterApi.sellerListings(): List<MyListing> = decode(ListingsAnswer.serializer(), call("GET", "/api/seller/listings")).listings

/** GET /api/seller/questions: buyers' questions on their listings, waiting and answered. */
suspend fun TyrebiterApi.sellerQuestions(): List<SellerQuestion> = decode(QuestionsAnswer.serializer(), call("GET", "/api/seller/questions")).questions

/** Answers a question, for everyone to see on the listing. */
suspend fun TyrebiterApi.answerQuestion(id: String, answer: String, within: Double? = null) {
    call("POST", "/api/seller/questions", buildJsonObject { put("id", id); put("answer", answer) }, within = within)
}

/** GET /api/seller/reserve?lot=: the listing's reserve (null: none). */
suspend fun TyrebiterApi.sellerReserve(lotId: Long): Double? {
    val answer = TyrebiterApi.json.parseToJsonElement(call("GET", "/api/seller/reserve?lot=$lotId")) as? JsonObject
    return (answer?.get("reserve") as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() }
}

/** Lowers the reserve, or removes it (null): whether the bidding has reached it now. */
suspend fun TyrebiterApi.setReserve(lotId: Long, reserve: Double?): Boolean {
    val text = call("POST", "/api/seller/reserve", buildJsonObject { put("lotId", lotId); put("reserve", if (reserve == null) JsonNull else JsonPrimitive(reserve)) })
    return ((TyrebiterApi.json.parseToJsonElement(text) as? JsonObject)?.get("reserve_met") as? JsonPrimitive)?.booleanOrNull ?: false
}

/** Accepts or declines the top bid below the reserve ("accept_referral", "decline_referral") or an offer ("…_offer"). */
suspend fun TyrebiterApi.decide(lotId: Long, action: String, offerId: String? = null) {
    call("POST", "/api/seller/decide", buildJsonObject { put("lotId", lotId); put("action", action); if (offerId != null) put("offerId", offerId) })
}

/** The money's in their account: the buyer gets the pick-up address. */
suspend fun TyrebiterApi.confirmPaid(invoiceId: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "confirm_paid"); put("invoiceId", invoiceId) })
}

/** The cost of shipping the seller arranges after the sale (migration 90, the reference site's "Send shipping costs"): the buyer
 *  is told; it can change until the sale's paid. */
suspend fun TyrebiterApi.sendShipping(invoiceId: String, amount: Double, note: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "shipping"); put("invoiceId", invoiceId); put("amount", amount); put("note", note) })
}

/** The seller says it's sent, with its courier and tracking number if they like (migration 93): the buyer is told. */
suspend fun TyrebiterApi.markSent(invoiceId: String, courier: String, number: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "sent"); put("invoiceId", invoiceId); put("courier", courier); put("number", number) })
}

/** The sale has fallen through: we ask the buyer for their side. */
suspend fun TyrebiterApi.reportFailedSale(invoiceId: String, reason: String, note: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "report"); put("invoiceId", invoiceId); put("reason", reason); put("note", note) })
}

/** Takes a live listing down: an asking price once it's sold or isn't for sale ("sold", "not_selling"), or an auction before a bid. */
suspend fun TyrebiterApi.endListing(lotId: Long, reason: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "end"); put("lotId", lotId); put("reason", reason) })
}

/** A listing fee's tax invoice as a PDF (GET /api/listing-fee/{id}: the member's own only). */
suspend fun TyrebiterApi.listingFeeInvoice(id: Long): ByteArray = callBytes("/api/listing-fee/$id")

/** Lists it again (free within the window): the new listing's id, ready to pay for. */
suspend fun TyrebiterApi.relistListing(lotId: Long): Long? {
    val text = call("POST", "/api/seller/sale", buildJsonObject { put("action", "relist"); put("lotId", lotId) })
    return ((TyrebiterApi.json.parseToJsonElement(text).jsonObject["lotId"]) as? JsonPrimitive)?.doubleOrNull?.toLong()
}
