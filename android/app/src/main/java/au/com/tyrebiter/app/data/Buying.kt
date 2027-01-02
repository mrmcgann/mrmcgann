package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.math.pow

// Buying on the marketplace, the reference site's way (the website's bid panel, purchase page and member pages): the answers the
// app reads, and the words with a number or a name in them (BuyLines), held to the website's word for word by
// tests/fixtures/words/app.json, which the iPhone app's tests read too.

/** A bid in a listing's history: the amount, when, and the bidder's made-up name (never who they are). */
@Serializable
data class BidRow(
    val amount: Double = 0.0,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("bidder_mask") val bidderMask: String? = null,
    @SerialName("bidder_tag") val bidderTag: String? = null,
    @SerialName("is_auto") val isAuto: Boolean = false,
) {
    /** The made-up name shown (blurred) for the bidder. */
    val bidder: String get() = bidderMask ?: bidderTag ?: ""
}

/** A question the seller has answered, shown on the listing for everyone. */
@Serializable
data class AnsweredQuestion(val question: String = "", val answer: String? = null)

/** A shipping choice the seller offers, as sent (the website's own cleaning reads it: BuyLines.cleanShipping), and where
 *  it delivers to when its template says (migration 94: "AU" for Australia-wide, or one state; ShipLines.destOf()). */
@Serializable
data class ShipOption(val label: JsonElement? = null, val cost: JsonElement? = null, val to: JsonElement? = null) {
    /** where it delivers to, as the website reads it (nil when it doesn't say, or says something else) */
    val dest: String? get() = to?.let { if (it is kotlinx.serialization.json.JsonNull) null else ShipLines.destOf((it as? kotlinx.serialization.json.JsonPrimitive)?.content) }
}

/** The parts of a listing bidding and the buying words need, beyond its card. */
@Serializable
data class ListingTrade(
    /** Who's in front, and who it went to, by the made-up names their bids go by on it (never who they are). */
    val leader: String? = null,
    val winner: String? = null,
    @SerialName("decision_by") val decisionBy: String? = null,
    @SerialName("reserve_near") val reserveNear: Boolean = false,
    @SerialName("sold_via") val soldVia: String? = null,
    @SerialName("seller_type") val sellerType: String? = null,
    @SerialName("gst_status") val gstStatus: String? = null,
    val pickup: String? = null,
    val shipping: List<ShipOption> = emptyList(),
    @SerialName("ship_arrange") val shipArrange: Boolean = false,
    /** Free shipping Australia-wide, and on a Buy Now only listing of several each item's shipping or the order's (migration 90). */
    @SerialName("ship_free") val shipFree: Boolean = false,
    @SerialName("ship_per") val shipPer: String? = null,
    /** Combined shipping, a shipping template's (migration 92): for an item sent with another bought from the seller. */
    @SerialName("ship_combine") val shipCombine: Double? = null,
    /** Delivery times, a shipping template's (migration 93): the handling time in business days, the order cut-off and
     *  each shipped way's delivery time. */
    @SerialName("ship_handling") val shipHandling: Double? = null,
    @SerialName("ship_cutoff") val shipCutoff: String? = null,
    @SerialName("ship_times") val shipTimes: List<String>? = null,
    @SerialName("pay_methods") val payMethods: List<String> = emptyList(),
    @SerialName("pay_note") val payNote: String? = null,
)

/** The parts of a listing that change as people bid, as they are now (the database's lot_live_doc(): GET /api/live, /api/lots/live
 *  and /api/lots/{id}/live, and a bid's own answer). */
@Serializable
data class LiveState(
    val status: String = "live",
    @SerialName("current_bid") val currentBid: Double = 0.0,
    @SerialName("bid_count") val bidCount: Int = 0,
    @SerialName("ends_at") val endsAt: String? = null,
    @SerialName("reserve_met") val reserveMet: Boolean = false,
    @SerialName("reserve_near") val reserveNear: Boolean = false,
    @SerialName("has_reserve") val hasReserve: Boolean = false,
    /** Who's in front, and who it went to, by the made-up names their bids go by on it (a member's own is [LotMe.mask]). */
    val leader: String? = null,
    val winner: String? = null,
    @SerialName("decision_by") val decisionBy: String? = null,
    @SerialName("sold_price") val soldPrice: Double? = null,
    @SerialName("sold_via") val soldVia: String? = null,
    @SerialName("buy_now_price") val buyNowPrice: Double? = null,
    /** A Buy Now only listing's (migration 89): how many, and how many have sold. */
    val quantity: Int = 1,
    @SerialName("quantity_sold") val quantitySold: Int = 0,
    /** Goes up by one each time any of this changes (migrations 152 and 177): which of two copies of it is the newer. */
    val rev: Long = 0,
    val id: Long = 0,
    /** Its last ten bids, newest first, when they were asked for. */
    val bids: List<BidRow>? = null,
) {
    /** How many can still be bought. */
    val left: Int get() = maxOf(maxOf(quantity, 1) - quantitySold, 0)

    companion object {
        /** What the page loaded, before anything's changed. */
        fun of(lot: CardLot, trade: ListingTrade) = LiveState(
            lot.status, lot.currentBid ?: 0.0, lot.bidCount, lot.endsAt, lot.reserveMet, trade.reserveNear, lot.hasReserve,
            trade.leader, trade.winner, trade.decisionBy, lot.soldPrice, trade.soldVia, lot.buyNowPrice,
            quantity = lot.quantity, quantitySold = lot.quantitySold, rev = lot.rev, id = lot.id,
        )
    }
}

/** The member's last offer on a listing that closed below its reserve. */
@Serializable
data class LotOffer(val amount: Double = 0.0, val status: String = "pending")

/** One of the member's own questions on a listing, answered or waiting. */
@Serializable
data class MyQuestion(val question: String = "", val answer: String? = null, val status: String = "open")

/** The member's own side of a listing (my_lot_state()). */
@Serializable
data class LotMe(
    /** The most they've bid, or will: an auto-bid with more to go than they've bid in full themselves ([myAuto],
     *  migration 154). */
    @SerialName("my_max") val myMax: Double? = null,
    @SerialName("my_auto") val myAuto: Boolean = false,
    @SerialName("is_leader") val isLeader: Boolean? = null,
    /** The made-up name their own bids go by on it, so the app knows when it's them in front (migration 177). */
    val mask: String? = null,
    @SerialName("is_seller") val isSeller: Boolean = false,
    val watched: Boolean = false,
    @SerialName("remind_hours") val remindHours: Int? = null,
    @SerialName("favourite_seller") val favouriteSeller: Boolean = false,
    @SerialName("invoice_id") val invoiceId: String? = null,
    @SerialName("last_offer") val lastOffer: LotOffer? = null,
    val questions: List<MyQuestion> = emptyList(),
    /** What the member has bought from a Buy Now only listing (migration 89), oldest first, each purchase its own; the
     *  latest is [invoiceId]. */
    val purchases: List<LotPurchase> = emptyList(),
    /** The address they last had something sent to (migration 90), to fill in the next. */
    @SerialName("ship_to") val shipTo: ShipTo? = null,
    /** Their other purchase from the seller combined shipping would go with (migration 92). */
    val combine: CombineWith? = null,
    /** The business's offer to the members watching the listing, when they got it and it's still running (migration 84). */
    @SerialName("watch_offer") val watchOffer: WatchOffer? = null,
    /** A seller's Fixed Price Offer sent to them, or whether they can ask the seller for one (migration 131). */
    @SerialName("fixed_offer") val fixedOffer: FixedOfferView? = null,
    @SerialName("fixed_ask") val fixedAsk: FixedAsk? = null,
    /** Their side of a listing that takes offers, or that they've made one on (migration 150). */
    @SerialName("price_offer") val priceOffer: MyPriceOffer? = null,
) {
    /** How many they've bought from it, all told. */
    val bought: Int get() = purchases.sumOf { it.quantity }
}

/**
 * A business's offer to the members watching its asking-price listing (migration 84, the reference site's Watchlist
 * Activator), as `lot_watch_offer()` gives it to a member who got it: a lower price (`discount`) or something included at
 * the asking price (`extra`), until the end of its last day on the listing's clock. Never anyone else's.
 */
@Serializable
data class WatchOffer(
    val id: Long = 0,
    val store: String = "",
    val slug: String? = null,
    /** "discount" or "extra". */
    val kind: String = "discount",
    /** A discount's price (none for an extra). */
    val price: Double? = null,
    /** The asking price when it was sent, and as it is now (it can have come down since). */
    val was: Double? = null,
    /** None for a listing with its price on application (migration 164). */
    val asking: Double? = null,
    /** What's included, for an extra. */
    val extra: String? = null,
    /** Its last day on the listing's clock ("2026-12-21"), and when it ends. */
    @SerialName("last_day") val lastDay: String = "",
    @SerialName("ends_at") val endsAt: String? = null,
    /** The listing's state, for its clock. */
    val state: String? = null,
)

/** What a business's offer says on its listing ([BuyLines.watchOfferLines]): a discount's price and how much off, or
 *  what's included; when it ends; and the email "Ask about this offer" starts. */
data class WatchOfferLines(
    val title: String, val price: String?, val off: String?, val extra: String?,
    /** What goes over [extra]: "With it, at the asking price". */
    val extraLabel: String,
    val ends: String, val ask: String,
)

/** One of the member's purchases from a Buy Now only listing. */
@Serializable
data class LotPurchase(val id: String = "", val quantity: Int = 1, val price: Double = 0.0)

@Serializable
data class LotMeAnswer(val state: LotMe? = null)

/** What a bid came to (place_bid()): leading or not, the price now, and when it closes (later, if it was extended). */
@Serializable
data class BidAnswer(
    val status: String = "",
    @SerialName("current_bid") val currentBid: Double = 0.0,
    @SerialName("ends_at") val endsAt: String? = null,
    val extended: Boolean = false,
    /** Whether bidding has met the reserve (true without one). */
    @SerialName("reserve_met") val reserveMet: Boolean = true,
    /** The listing exactly as the bid left it. */
    val live: LiveState? = null,
    /** The name the member's own bids go by on it. */
    val mask: String? = null,
) {
    val leading: Boolean get() = status == "leading"
}

/** What taking a bid off came to (withdraw_bid()): the listing as that left it. */
@Serializable
data class BidWithdrawn(val live: LiveState? = null)

/** The listing a purchase is of, as the list shows it. */
@Serializable
data class PurchaseLot(
    val title: String = "",
    val backdrop: String? = null,
    val category: String? = null,
    @SerialName("vehicle_type") val vehicleType: String? = null,
)

/** One of the member's purchases (GET /api/purchases), newest first. */
@Serializable
data class PurchaseItem(
    val id: String = "",
    val ref: String = "",
    val status: String = "",
    val price: Double = 0.0,
    val total: Double? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("due_at") val dueAt: String? = null,
    @SerialName("buyer_says_paid_at") val buyerSaysPaidAt: String? = null,
    @SerialName("lot_id") val lotId: Long = 0,
    val lots: PurchaseLot? = null,
    /** How many, from a Buy Now only listing (migration 89), and the price of each (one, and none, otherwise). */
    val quantity: Int = 1,
    @SerialName("unit_price") val unitPrice: Double? = null,
) {
    val title: String get() = lots?.title ?: ""
    /** "3 × Bosch alternator", or the title alone for one. */
    val what: String get() = BuyLines.saleWhat(title, quantity)
    /** What the buyer pays: the price (no buyer fees). */
    val shownTotal: Double get() = total ?: price
    /** Waiting for the buyer to pay the seller ("deposit_paid" is how a direct sale waits). */
    val awaiting: Boolean get() = status == "deposit_paid"
    /** Its state on the list: a colour (as the website names it) and words. */
    val tag: Pair<String, String> get() = BuyLines.purchaseTag(status, buyerSaysPaidAt)
}

/** Feedback one member left another after a sale. */
@Serializable
data class FeedbackRow(
    val id: Long = 0,
    val rating: String = "neutral",
    val comment: String = "",
    val reply: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("edited_at") val editedAt: String? = null,
    @SerialName("from_role") val fromRole: String? = null,
    @SerialName("from_name") val fromName: String? = null,
    @SerialName("lot_title") val lotTitle: String? = null,
    @SerialName("removed_at") val removedAt: String? = null,
    @SerialName("removed_reason") val removedReason: String? = null,
    @SerialName("reported_at") val reportedAt: String? = null,
)

/** The member's side of a sale's feedback (sale_feedback()): theirs to leave until `openUntil`, and the other's. */
@Serializable
data class SaleFeedback(
    val role: String? = null,
    @SerialName("open_until") val openUntil: String? = null,
    @SerialName("has_name") val hasName: Boolean = false,
    val mine: FeedbackRow? = null,
    val theirs: FeedbackRow? = null,
) {
    /** Open to leave: nothing left yet, and before it closes. */
    fun open(now: Instant): Boolean = mine == null && (Words.instant(openUntil)?.let { now.isBefore(it) } ?: false)

    /** Their own feedback can still be changed (within `days` of leaving it, and not taken down). */
    fun canChange(now: Instant, days: Int): Boolean {
        val m = mine ?: return false
        if (m.removedAt != null) return false
        val at = Words.instant(m.createdAt) ?: return false
        return now.toEpochMilli() - at.toEpochMilli() < days * 86_400_000L
    }
}

@Serializable
data class PurchaseRecord(
    val id: String = "",
    val ref: String = "",
    @SerialName("lot_id") val lotId: Long = 0,
    val status: String = "",
    val price: Double = 0.0,
    @SerialName("due_at") val dueAt: String? = null,
    @SerialName("buyer_says_paid_at") val buyerSaysPaidAt: String? = null,
    @SerialName("cancel_reason") val cancelReason: String? = null,
    /** How many, from a Buy Now only listing (migration 89), and the price of each. */
    val quantity: Int = 1,
    @SerialName("unit_price") val unitPrice: Double? = null,
)

/** The seller (or buyer) of a sale, as the other one sees them once it's agreed. */
@Serializable
data class Party(val name: String = "", val company: String? = null, val mobile: String? = null, val email: String? = null)

/** The account the buyer pays the seller into. */
@Serializable
data class SellerAccount(
    @SerialName("account_name") val accountName: String = "",
    val bsb: String = "",
    @SerialName("account_number") val accountNumber: String = "",
    val payid: String? = null,
    /** The day it was changed when that's since they bought it, and whether we've put back one a thief changed (migration 181). */
    @SerialName("changed_day") val changedDay: String? = null,
    @SerialName("put_back") val putBack: Boolean = false,
    /** It's there, and it couldn't be opened (the API's vault): nobody's shown a guess. */
    val gone: Boolean = false,
) {
    /** What to say above it when it isn't the account they were first shown (accountNote(); [w]: BuyWords.purchase). */
    fun note(w: WordSet): String? = when {
        gone -> w["gone"]
        putBack -> w["putBack"]
        changedDay.isNullOrEmpty() -> null
        else -> MemberWords.fill(w["changed"], mapOf("day" to BuyLines.enquiryDay(changedDay)))
    }
}

@Serializable
data class Pickup(val address: String? = null, val notes: String? = null)

/**
 * sale_contacts(): the seller, the account to pay and (once it's paid) where to pick it up; how they're getting it
 * (migration 90): the way chosen, its shipping and the total to pay, where it's going, or the ways to choose from while
 * they haven't, with the address they last used.
 */
@Serializable
data class SaleContacts(
    val seller: Party? = null,
    val pay: SellerAccount? = null,
    /** The two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank transfer
     *  nor PayID taken, so there's no account to pay into. */
    val arrange: Boolean = false,
    val pickup: Pickup? = null,
    val delivery: DeliveryChoice? = null,
    val shipping: Double? = null,
    @SerialName("ship_note") val shipNote: String? = null,
    val total: Double? = null,
    @SerialName("ship_to") val shipTo: ShipTo? = null,
    val choices: List<DeliveryChoice>? = null,
    @SerialName("ship_to_last") val shipToLast: ShipTo? = null,
    /** While they're choosing: their other purchase from the seller combined shipping would go with (migration 92). */
    val combine: CombineWith? = null,
    /** The day it's to be sent by, and once it's sent, how (migration 93); where it's up to on the seller's clock (migration 95). */
    @SerialName("send_by") val sendBy: String? = null,
    @SerialName("sent_at") val sentAt: String? = null,
    @SerialName("sent_courier") val sentCourier: String? = null,
    @SerialName("sent_number") val sentNumber: String? = null,
    @SerialName("send_state") val sendState: String? = null,
    /** Cancelling one that isn't sent (migration 96): the first day it can be, and whether it can now; a cancelled sale's
     *  who and day, and the refund the seller owes (the day they said they'd refunded it); its dispute report, and the
     *  last moment one can be filed. */
    @SerialName("cancel_from") val cancelFrom: String? = null,
    @SerialName("can_cancel") val canCancel: Boolean = false,
    @SerialName("cancelled_by") val cancelledBy: String? = null,
    @SerialName("cancelled_day") val cancelledDay: String? = null,
    @SerialName("refund_due") val refundDue: Double? = null,
    @SerialName("refunded_day") val refundedDay: String? = null,
    val dispute: DisputeSummary? = null,
    @SerialName("dispute_until") val disputeUntil: String? = null,
    /** The courier either of them has booked for it, and whether the buyer can send one ("book": migration 162). */
    val courier: CourierBooking? = null,
    @SerialName("courier_can") val courierCan: String? = null,
)

@Serializable
data class PurchaseLotFacts(val title: String = "", @SerialName("gst_status") val gstStatus: String? = null, val category: String? = null)

/** A purchase (GET /api/purchases/{id}): the record, the listing, the seller's details and account, the feedback. */
@Serializable
data class PurchaseDetail(
    val purchase: PurchaseRecord = PurchaseRecord(),
    val lot: PurchaseLotFacts = PurchaseLotFacts(),
    val contacts: SaleContacts? = null,
    val feedback: SaleFeedback? = null,
    /** The seller told us it isn't going ahead (migration 142): what they said, and the buyer's answer. */
    val problem: FellThroughView? = null,
    /** A vehicle's background check, with its whole VIN (migration 157: sale_background()); null for anything else. */
    val background: SaleBackground? = null,
    /** The seller's note about the shipping reads like a known scam (migration 186). */
    @SerialName("note_warning") val noteWarning: MessageWarning? = null,
) {
    val awaiting: Boolean get() = purchase.status == "deposit_paid"
    val paid: Boolean get() = purchase.status == "paid"
    val cancelled: Boolean get() = purchase.status == "cancelled"
    /** What to pay the seller: the price and any shipping that's known (migration 90). */
    val toPay: Double get() = contacts?.total ?: purchase.price
    /** The ways to choose from, while they haven't (an auction's winner chooses here, once). */
    val choices: List<DeliveryChoice> get() = contacts?.choices ?: emptyList()
    /** Who they bought it from, as the purchase names them: the business, else the seller's name. */
    val who: String get() = contacts?.seller?.let { s -> s.company?.takeIf { it.isNotEmpty() } ?: s.name } ?: "the seller"
    /** A dispute report can be filed while none is open, until its last moment (the reference site's 30 days). */
    fun canFileDispute(now: java.time.Instant = java.time.Instant.now()): Boolean {
        val c = contacts ?: return false
        if (c.dispute?.open == true) return false
        val until = runCatching { java.time.OffsetDateTime.parse(c.disputeUntil ?: return false).toInstant() }.getOrNull() ?: return false
        return until.isAfter(now)
    }
}

/** A member's public page (GET /api/members/{name}): their feedback and what they're selling now. */
@Serializable
data class MemberProfile(
    val name: String = "",
    val since: String? = null,
    @SerialName("id_verified") val idVerified: Boolean = false,
    @SerialName("mobile_verified") val mobileVerified: Boolean = false,
    val suspended: Boolean = false,
    /** A business membership (migration 87): the reference site's in-trade label on the profile. */
    val business: Boolean = false,
    val summary: FeedbackSummary = FeedbackSummary(),
    val feedback: List<FeedbackRow> = emptyList(),
    val lots: List<CardLot> = emptyList(),
)

/** Whether a seller is one of the member's favourites (and whether it's them). */
@Serializable
data class FavouriteState(val on: Boolean = false, @SerialName("self") val isSelf: Boolean = false)

@Serializable
data class FavouriteAnswer(val state: FavouriteState? = null)

/** An asking-price listing's seller's number (migration 64): as it's shown, and the number to ring. */
@Serializable
data class PhoneAnswer(val phone: String? = null, val tel: String? = null)

/** A card top-up started for the app's card sheet: the payment's secret, or paid already (test mode, without Stripe). */
@Serializable
data class CardTopup(val topup: Topup = Topup(), val clientSecret: String? = null, val paid: Boolean = false) {
    /** The payment's id from its secret ("pi_123_secret_abc" -> "pi_123"), to confirm it once the sheet's done. */
    val intentId: String? get() = clientSecret?.substringBefore("_secret_", "")?.takeIf { it.isNotEmpty() }
}

/** Buying's sums and sentences, the website's word for word (src/lib/buyWords.ts, live.ts, listItem.ts, feedback.ts). */
object BuyLines {
    private fun money(n: Double?) = MemberWords.money(n, cents = false)

    // ---- a business's enquiry forms (migration 79): a viewing's day and time

    private val dayLong = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    private val monthLong = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

    /** A day a business offers ("2027-01-02") in words (enquiryDay()): "Saturday 2 January"; "" for anything else. */
    fun enquiryDay(day: String): String {
        if (!Regex("""\d{4}-\d{2}-\d{2}""").matches(day)) return ""
        val d = try { java.time.LocalDate.parse(day) } catch (_: java.time.format.DateTimeParseException) { return "" }
        return "${dayLong[d.dayOfWeek.value - 1]} ${d.dayOfMonth} ${monthLong[d.monthValue - 1]}"
    }

    /** A time it offers ("09:30") in words (enquiryTime()): "9:30 am", "12:00 pm", "12:30 am"; "" for anything else. */
    fun enquiryTime(time: String): String {
        if (!Regex("""\d{2}:\d{2}""").matches(time)) return ""
        val h = time.substring(0, 2).toInt()
        val m = time.substring(3, 5).toInt()
        if (h > 23 || m > 59) return ""
        return "${(h + 11) % 12 + 1}:${time.substring(3, 5)} ${if (h < 12) "am" else "pm"}"
    }

    // ---- an asking price (migration 64): contacted, not bid on

    /** "$12,500" or "$12,500 or near offer" (askingLine()); `nearOffer` is the asking words' own ("or near offer"). */
    fun askingLine(price: Double, near: Boolean, nearOffer: String): String = money(price) + if (near) " $nearOffer" else ""

    /** When an asking-price listing went up, as a card says it (listedAgo()), on Brisbane days (UTC+10 all year). */
    fun listedAgo(iso: String?, now: java.time.Instant): String {
        val t = Words.instant(iso) ?: return ""
        fun day(i: java.time.Instant) = Math.floorDiv(i.toEpochMilli() + 10 * 3_600_000L, 86_400_000L)
        val d = day(now) - day(t)
        return when {
            d <= 0 -> "Listed today"
            d == 1L -> "Listed yesterday"
            d <= 30 -> "Listed $d days ago"
            else -> "Listed more than a month ago"
        }
    }

    // ---- a store's sale on an asking price (migration 67)

    /** What a listing on sale shows beside its price (saleLines()): "Was $10,000", "10% off" (from 5%, rounded down, else
     *  null) and "Sale ends Saturday 3 January". */
    data class Sale(val was: String, val off: String?, val ends: String)

    /** An asking-price listing on sale until a time still to come, below the price it was (saleOn() and saleLines()). */
    fun saleLines(method: String?, price: Double?, was: Double?, endsAt: String?, now: java.time.Instant, plusGst: Boolean = false): Sale? {
        if (method != "classified" || price == null || !(price > 0) || was == null || !(was > price)) return null
        val end = Words.instant(endsAt) ?: return null
        if (!end.isAfter(now)) return null
        val off = Math.floor((was - price) * 100 / was).toInt()
        return Sale("Was ${money(was)}${if (plusGst) " including GST" else ""}", if (off >= 5) "$off% off" else null, "Sale ends ${MemberWords.dateLong(endsAt)}")
    }

    // ---- the next bid (the database's rule: place_bid() refuses less)

    /** The step between bids, the reference site's in whole dollars: $1 up to $200, $5 to $1,000, $10 to $5,000, $50 to $25,000, then
     *  $100 (bid_increment(), migration 151). */
    fun bidIncrement(n: Double): Double = if (n < 200) 1.0 else if (n < 1000) 5.0 else if (n < 5000) 10.0 else if (n < 25000) 50.0 else 100.0

    /** The least the next bid can be: the opening price (at least $1) before anyone bids, then a step above the bid. */
    fun nextBid(currentBid: Double, bidCount: Int, startPrice: Double): Double =
        if (bidCount == 0) maxOf(if (startPrice.isFinite()) startPrice else 0.0, if (currentBid.isFinite()) currentBid else 0.0, 1.0)
        else currentBid + bidIncrement(currentBid)

    // ---- the bid box (a bid or an auto-bid: Bidding.kt)

    fun bidUntilClose(hasReserve: Boolean) =
        "You can withdraw your bid until the auction closes. At the close, the highest bid buys it${if (hasReserve) " if it meets the reserve (if not, it goes to the seller to accept or decline)" else ""}."

    /** How the buyer pays, after "No buyer fees." (the bid words' `noFees`). */
    fun payWays(ways: List<String>, gstInc: Boolean, noFees: String) =
        "$noFees ${if (gstInc) "The price includes GST. " else ""}Pay the seller directly: ${waysWords(ways)}."

    /** The ways a listing takes payment in a sentence: in lower case, but PayID, a name. */
    private fun waysWords(ways: List<String>) = ways.joinToString(", ") { if (it == "PayID") it else it.lowercase() }

    // ---- Buy Now

    fun buyNowTitle(price: Double) = "Buy Now for ${money(price)}?"

    /** "18 others watchlisted" (watchedLine()): everyone watching it but the member looking; "" when nobody else is. */
    fun watchedLine(watchers: Int, mine: Boolean, lot: WordSet): String {
        val n = maxOf(0, watchers - if (mine) 1 else 0)
        return if (n == 0) "" else "$n ${if (n == 1) lot["other"] else lot["others"]} ${lot["watchlisted"]}"
    }

    // ---- a business's offer to the members watching its listing (migration 84), for a member who got it

    /**
     * An offer's lines on the listing (watchOfferLines()): the price and how much off the asking price it is now (the
     * asking price can have come down since), or what's included; when it ends on the listing's clock ([city], the
     * listing's state's: `Shared.zone()`); and what "Ask about this offer" fills the email with. The sentences are the
     * shared words' (`BuyWords.watchOffer`), their blanks filled once each.
     */
    fun watchOfferLines(o: WatchOffer, city: String, words: WordSet): WatchOfferLines {
        val price = o.price
        val discount = o.kind == "discount" && price != null
        val off = if (discount) (o.asking ?: 0.0) - (price ?: 0.0) else 0.0
        return WatchOfferLines(
            title = MemberWords.fill(words["title"], mapOf("store" to o.store)),
            price = if (discount) money(price) else null,
            off = if (discount && off > 0) MemberWords.fill(words["off"], mapOf("amount" to money(off))) else null,
            extra = if (discount) null else o.extra,
            // one with its price on application (migration 164) has no price to say it's at
            extraLabel = words[if (o.asking == null) "withIt" else "extra"],
            ends = MemberWords.fill(words["ends"], mapOf("day" to enquiryDay(o.lastDay), "city" to city)),
            ask = MemberWords.fill(words["askText"], mapOf("what" to if (discount) money(price) else "\"${o.extra ?: ""}\"")),
        )
    }

    // ---- a business's listing (migration 85): more of its listings, and its hours today

    /** "More from Westside Trucks" (moreFromLine()). */
    fun moreFromLine(store: String, lot: WordSet): String = "${lot["moreFrom"]} $store"

    /** "See all 8 listings ›" (seeAllLine()). */
    fun seeAllLine(n: Double?, lot: WordSet): String {
        val k = maxOf(0, kotlin.math.floor(n ?: 0.0).toInt())
        return "${lot["seeAll"]} $k ${if (k == 1) lot["listing"] else lot["listings"]} ›"
    }

    /** A business's hours today on its own clock (todayLine()): "Open today 8:30 am to 5:30 pm (Brisbane time)", "Closed
     *  today", or "" when it hasn't set its hours. */
    fun todayLine(hours: Map<String, List<String>?>, zone: Zone, now: java.time.Instant, lot: WordSet): String {
        if (hours.values.none { it != null }) return ""
        val day = java.time.ZonedDateTime.ofInstant(now, java.time.ZoneId.of(zone.tz)).dayOfWeek.name.take(3).lowercase()
        val h = hours[day]
        return if (h != null && h.size == 2) "${lot["openToday"]} ${StoreLines.hoursLine(hours, day)} (${zone.name} time)" else lot["closedToday"]
    }

    /** "Seller located in Dandenong, VIC · 40 views" (locatedLine()), from the listing words' own ("located", "view", "views"). */
    fun locatedLine(place: String, views: Int, lot: WordSet): String =
        listOf(if (place.isEmpty()) "" else "${lot["located"]} $place", "$views ${if (views == 1) lot["view"] else lot["views"]}").filter { it.isNotEmpty() }.joinToString(" · ")
    fun buyNowLead(title: String) = "$title. The auction ends straight away and it's yours."
    fun buyNowNote(ways: List<String>) =
        "No buyer fees. Shipping is extra if you choose it. Pay the seller directly: ${waysWords(ways)}. Their details are on your purchase page."

    // ---- after the close

    /** What it sold for, or (sold by an offer, migration 150) that what it sold for is between the seller and the buyer. */
    fun soldLine(mine: Boolean, price: Double?) = when {
        mine -> "You bought it."
        price == null || price <= 0 -> "Sold. The seller accepted an offer. What it sold for is between them and the buyer."
        else -> "Sold for ${money(price)}."
    }
    fun referredLine(leading: Boolean, bid: Double, decisionBy: String?) =
        if (leading) "Bidding ended below the reserve. Your bid of ${money(bid)} has gone to the seller, who has until ${MemberWords.dateLong(decisionBy)} to accept or decline. Your bid stays binding until then."
        else "Bidding ended below the reserve and the highest bid is with the seller. If they decline, offers will open here."

    // ---- offers

    fun offerLine(decisionBy: String?) =
        "The auction closed below the seller's reserve. Offer an amount before ${MemberWords.dateLong(decisionBy)}. Offers are binding if accepted, and you can raise yours while the offer period is open."
    fun offerLast(amount: Double, status: String) = "Your last offer: ${money(amount)} (${if (status == "pending") "with the seller" else status})"
    fun offerAsk(amount: Double) = "Offer ${money(amount)}? No buyer fees. If the seller accepts, it's binding and you pay the seller directly, as for a win."

    // ---- a purchase

    fun purchaseRecord(ref: String) = "Purchase $ref"
    fun purchaseBought(who: String, price: Double) = "You bought it from $who for ${money(price)}. No buyer fees: that's the whole price, paid to the seller."

    // ---- Buy Now only, with a quantity (migration 89; BUY_ONLY, availableLine(), boughtLine(), saleWhat() in buyWords.ts)

    /** availableLine(): "12 available", as the reference site says beside the quantity. */
    fun availableLine(left: Int) = "${Words.count(left)} available"
    /** soldCountLine(): "7 sold". */
    fun soldCountLine(sold: Int) = "${Words.count(sold)} sold"
    /** boughtLine(): what the member has bought from the listing so far. */
    fun boughtLine(quantity: Int) = if (quantity == 1) "You've bought 1 from this listing." else "You've bought ${Words.count(quantity)} from this listing."
    /** saleWhat(): "3 × Bosch alternator", or the title alone for one (sale_what() in the database). */
    fun saleWhat(title: String, quantity: Int) = if (quantity > 1) "$quantity × $title" else title
    /** BUY_ONLY.title(): confirming one, or several. */
    fun buyOnlyTitle(quantity: Int, total: Double) = if (quantity > 1) "Buy $quantity for ${money(total)}?" else "Buy Now for ${money(total)}?"
    /** BUY_ONLY.lead(). */
    fun buyOnlyLead(title: String, quantity: Int) =
        "${saleWhat(title, quantity)}. ${if (quantity > 1) "They're" else "It's"} yours straight away: there's no bidding."
    /** PURCHASE.boughtSome(): a purchase of several from a Buy Now only listing, on the buyer's purchase page. */
    fun purchaseBoughtSome(who: String, quantity: Int, each: Double, price: Double) =
        "You bought $quantity from $who for ${money(price)} (${money(each)} each). No buyer fees: that's the whole price, paid to the seller."
    fun purchaseGst(inc: Boolean) =
        if (inc) "The seller is GST-registered: the price includes GST, and they give you their tax invoice." else "A private sale: no GST on the price."
    /** PURCHASE.pay(): the total to pay (migration 90: with any shipping, so dollars and cents when there are cents). */
    fun purchasePay(who: String, price: Double, by: String?) = "Pay $who ${MemberWords.moneyAuto(price)}${by?.let { " by ${MemberWords.dateLong(it)}" } ?: ""}."
    fun purchasePickup(address: String, notes: String?) =
        "Pick it up from $address${notes?.takeIf { it.isNotEmpty() }?.let { " ($it)" } ?: ""}. Agree a time with the seller, bring your licence, and check it's what you bought before you take it away."
    fun purchaseCancelled(buyerDefault: Boolean) =
        "This sale has been cancelled${if (buyerDefault) " because it wasn't paid for" else ""}. If you think that's wrong, contact us."

    /** A purchase's state on the buyer's list, as the website's purchaseTag(): its colour and words. */
    fun purchaseTag(status: String, buyerSaysPaidAt: String?): Pair<String, String> = when (status) {
        "paid" -> "var(--mint)" to "Paid"
        "cancelled" -> "var(--panel2)" to "Cancelled"
        "payment_failed" -> "var(--berry)" to "Not paid"
        else -> if (buyerSaysPaidAt != null) "var(--sky)" to "You've paid" else "var(--sun)" to "Pay the seller"
    }

    // ---- how it gets to the buyer, and how they pay

    /** String(v ?? "") as JavaScript writes it: nothing (or null) is no text. */
    internal fun jsText(v: JsonElement?): String = when (v) {
        null, JsonNull -> ""
        is JsonPrimitive -> if (v.isString) v.content else v.booleanOrNull?.toString() ?: v.doubleOrNull?.let { MemberWords.plain(it) } ?: v.content
        is JsonArray, is JsonObject -> ""
    }

    /** A shipping option's cost as the seller's form reads it (num() in listItem.ts): only digits and points count. */
    private fun shippingCost(raw: JsonElement?): Double? {
        val text = jsText(raw)
        if (text.isBlank()) return null
        val digits = text.filter { it in '0'..'9' || it == '.' }
        if (digits.isEmpty()) return 0.0
        return digits.toDoubleOrNull()?.takeIf { it.isFinite() }
    }

    /** The shipping the seller offers, cleaned the website's way: up to ten (the reference site's), each named and between free and $20,000. */
    fun cleanShipping(list: List<ShipOption>): List<Pair<String, Double>> = cleanShippingTo(list).map { it.first to it.second }

    /** The same, each with where it delivers to (migration 94: a template's destination, or null). */
    fun cleanShippingTo(list: List<ShipOption>): List<Triple<String, Double, String?>> = list.take(10).mapNotNull { o ->
        val label = jsText(o.label).trim().let { if (it.length > 40) it.substring(0, 40) else it }
        val cost = MemberWords.jsRound((shippingCost(o.cost) ?: -1.0) * 100) / 100
        if (label.length >= 2 && cost >= 0 && cost <= 20_000) Triple(label, cost, o.dest) else null
    }

    /** How it gets to the buyer, as the listing says it: the pick-up, then free shipping, each shipping cost (each item's
     *  or the order's, on a Buy Now only listing of more than one), or shipping arranged after the sale (migration 90). */
    fun deliveryLines(
        pickup: String?, shipping: List<ShipOption>, shipArrange: Boolean, suburb: String?, state: String?,
        shipFree: Boolean = false, shipPer: String? = null, method: String? = null, quantity: Double? = null, shipCombine: Double? = null,
        shipHandling: Double? = null, shipCutoff: String? = null, shipTimes: List<String> = emptyList(), zone: String = "Brisbane",
    ): List<String> {
        // each shipped way's delivery time, and how quickly it's sent (a shipping template's: migration 93)
        fun timed(i: Int): String = if (shipHandling == null) "" else ShipLines.shipTimeLabel(shipTimes.getOrNull(i))?.let { " ($it)" } ?: ""
        val place = listOfNotNull(suburb, state).filter { it.isNotEmpty() }.joinToString(", ")
        val out = mutableListOf<String>()
        if (pickup != "none") {
            out += if (pickup == "must") "The buyer must pick it up${if (place.isEmpty()) "" else " from $place"}" else "Pick-up from ${place.ifEmpty { "the seller" }}"
        }
        if (pickup != "must") {
            if (shipFree) {
                out += "Free shipping Australia-wide" + timed(0)
            } else {
                val several = method == "buynow" && (quantity ?: 0.0) > 1
                val per = if (several) (if (shipPer == "order") "an order" else "each") else ""
                val costs = cleanShippingTo(shipping)
                // a cost for one state says so (a template's destination, migration 94: "Brisbane metro (Queensland only): $8")
                costs.forEachIndexed { i, (label, cost, to) ->
                    val only = ShipLines.destOnly(to)?.let { " ($it)" } ?: ""
                    out += "$label$only: ${if (cost == 0.0) "Free" else MemberWords.moneyAuto(cost)}${if (per.isNotEmpty() && cost > 0) " $per" else ""}${timed(i)}"
                }
                // combined shipping, a shipping template's (migration 92)
                if (costs.isNotEmpty() && shipCombine != null && shipCombine.isFinite()) {
                    out += ShipLines.combineLine(shipCombine, if (several) (if (shipPer == "order") "order" else "item") else null)
                }
                if (shipArrange) out += "Shipping arranged after the sale: the seller sends you the cost"
            }
            if (shipFree || cleanShipping(shipping).isNotEmpty()) ShipLines.dispatchLine(shipHandling, shipCutoff, zone)?.let { out += it }
        }
        if (out.isEmpty()) out += "Arrange with the seller"
        return out
    }

    /** How the buyer pays the seller, as the listing says it: each way's words (the shared `pay` list), a note for "other". */
    fun paymentLines(methods: List<String>, note: String?, labels: Map<String, String>): List<String> =
        methods.ifEmpty { listOf("bank") }.map { k -> if (k == "other" && !note.isNullOrEmpty()) note else labels[k]?.takeIf { it.isNotEmpty() } ?: k }

    // ---- feedback

    private val contact = Regex("""(@|https?://|www\.|\.com\b|\.au\b)""", RegexOption.IGNORE_CASE)

    /** What's wrong with feedback a member writes (nothing when it's fine): a few words, no contact details. */
    fun commentProblem(raw: String, max: Int = 280): String? {
        val v = raw.replace(Regex("""\s+"""), " ").trim()
        if (v.length < 3) return "Say a few words about the trade."
        if (v.length > max) return "Up to $max characters."
        if (contact.containsMatchIn(v) || Regex("""\d{8,}""").containsMatchIn(v.replace(Regex("""[\s().+-]"""), ""))) return "No phone numbers, emails or websites."
        return null
    }

    // ---- a store's own colour

    /** A store's colour ("#FF7A2F", or without the #) as red, green and blue from 0 to 1; null when it isn't one. */
    fun rgb(hex: String?): Triple<Double, Double, Double>? {
        val h = (hex ?: "").removePrefix("#")
        if (h.length != 6 || !h.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return null
        val n = h.toLong(16)
        return Triple(((n shr 16) and 0xFF) / 255.0, ((n shr 8) and 0xFF) / 255.0, (n and 0xFF) / 255.0)
    }

    /** White or dark words on a store's colour, as the website's textOn() (WCAG relative luminance). */
    fun textOn(hex: String?): String {
        val (r, g, b) = rgb(hex) ?: return "#FFFFFF"
        fun lin(c: Double) = if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
        val lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
        return if (1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05) "#FFFFFF" else "#1D1D1F"
    }

    // ---- when something happened, on the reader's own clock

    private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    /** "3:04 pm" today ("3:04:17 pm" with [seconds]), "Yesterday, 3:04 pm", "22 Dec, 3:04 pm" this year, "22 Dec 2025, 3:04 pm"
     *  before: whenOn() in src/lib/when.ts, for a chat's messages and a listing's bids. */
    fun whenOn(iso: String?, zone: ZoneId, now: Instant, seconds: Boolean = false): String {
        val a = Words.instant(iso)?.atZone(zone) ?: return ""
        val n = now.atZone(zone)
        fun two(x: Int) = x.toString().padStart(2, '0')
        val back = ChronoUnit.DAYS.between(a.toLocalDate(), n.toLocalDate())
        val time = "${if (a.hour % 12 == 0) 12 else a.hour % 12}:${two(a.minute)}${if (seconds && back == 0L) ":${two(a.second)}" else ""} ${if (a.hour < 12) "am" else "pm"}"
        return when {
            back == 0L -> time
            back == 1L -> "Yesterday, $time"
            a.year == n.year -> "${a.dayOfMonth} ${MONTHS[a.monthValue - 1]}, $time"
            else -> "${a.dayOfMonth} ${MONTHS[a.monthValue - 1]} ${a.year}, $time"
        }
    }

    /** What TalkBack says as bids come in, for who can't see the price move: what it is now, how many bids, and where theirs
     *  stands (bidSaid(); [label]: shared.json's bid words' "current", [tag]: [Bidding.tag]). */
    fun bidSaid(label: String, bid: Double, bids: Int, tag: String?): String =
        "$label ${money(bid)}, $bids ${if (bids == 1) "bid" else "bids"}.${tag?.takeIf { it.isNotEmpty() }?.let { " ${it.replace(" · ", ", ")}." }.orEmpty()}"

    /** When a bid was made: to the second today (a close finish is seconds apart), else its day too (bidWhen()). */
    fun bidWhen(iso: String?, zone: ZoneId = ZoneId.systemDefault(), now: Instant = Instant.now()): String = whenOn(iso, zone, now, seconds = true)
}

/**
 * A listing's bid box as the website's works it out (BidPanel in web/src/app/shared/bid-panel.ts): the price shown, the
 * next bid, Buy Now while it's there and bidding hasn't passed it, whether it's closed by our clock ([ServerClock]), and who leads.
 */
data class BidBox(val live: LiveState, val startPrice: Double) {
    /** Bidding still has a reserve to meet (reserveOpen()): how an auto-bid goes in is said first (migration 152). */
    val reserveOpen: Boolean get() = live.hasReserve && !live.reserveMet

    val minNext: Double get() = BuyLines.nextBid(live.currentBid, live.bidCount, startPrice)

    /** The price shown: what it sold for, the bid, or the opening price before anyone bids. */
    val shownPrice: Double get() = if (live.status == "sold") live.soldPrice ?: 0.0 else maxOf(live.currentBid, if (live.bidCount > 0) 0.0 else startPrice)

    /** Buy Now while the bid is under it. */
    val buyNow: Double? get() = live.buyNowPrice?.takeIf { it > 0 && live.currentBid < it }

    /** The auction as it is now, with the member's side of it, for a bid ([Bidding]). */
    fun side(leading: Boolean, max: Double?, auto: Boolean) =
        BidSide(live.currentBid, live.bidCount, startPrice, reserveOpen, buyNow, leading, max, auto)

    /** When it closes, by our clock. */
    val endsAt: Instant? get() = Words.instant(live.endsAt)

    /** Closed: not live any more, or past its close by our clock ([now]: [ServerClock]'s). */
    fun ended(now: Instant): Boolean = live.status != "live" || (endsAt?.let { !it.isAfter(now) } ?: false)

    /** Whether the member's in front, by the name their own bids go by on it. */
    fun leading(mask: String?): Boolean = LiveRules.leading(live.leader, mask)

    /** Bought by this member (they won it, or they have its purchase). */
    fun mine(mask: String?, invoiceId: String?): Boolean = LiveRules.won(live.winner, mask, invoiceId)

    /** A copy from before the one shown (the edge keeps one for a second or two), by the listing's change number
     *  (olderCopy(), migration 152): never shown over it, so neither the price nor who leads goes backwards. */
    fun older(next: LiveState): Boolean = next.rev < live.rev

    /** News of it (or a bid's answer), never an older copy. */
    fun apply(next: LiveState): BidBox = if (older(next)) this else copy(live = next.copy(bids = null))
}

/** What would be traded in, as the member types it (the API checks it: enquiry_trade_clean()). */
data class TradeIn(val year: String = "", val make: String = "", val model: String = "", val km: String = "", val rego: String = "") {
    /** What's missing before it's sent (tradeProblem()): the year, then the make and model; null when it can go. */
    fun problem(words: WordSet): String? {
        val y = year.trim()
        if (y.length != 4 || !y.all { it in '0'..'9' }) return words["tradeYear"]
        if (make.isBlank() || model.isBlank()) return words["tradeMakeModel"]
        return null
    }
}

/** The answer to an email to a seller: sent, and whether it went on the member's watchlist. */
@kotlinx.serialization.Serializable
data class EnquirySent(val ok: Boolean = true, val watched: Boolean = false)
