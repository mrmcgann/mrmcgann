package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Locale

/** Who's signed in, as the API says it. */
@Serializable
data class MeUser(val id: String = "", val email: String? = null)

/**
 * The answer to signing in, joining, a code, or a refresh: signed in (an app's session), a code to enter first, or a
 * password to choose after a reset code.
 */
@Serializable
data class SessionAnswer(
    val user: MeUser? = null,
    val session: Tokens? = null,
    /** The account has two-step sign-in and this session hasn't passed it (staff): the code comes next. */
    val twoStep: Boolean = false,
    /** Joining: we've emailed a code to confirm the email. */
    val confirm: Boolean = false,
    /** A forgotten password's code: signed in to choose a new one. */
    val reset: Boolean = false,
    val message: String? = null,
    /** Our own sign-in: the second step comes next (a passkey, an app's code, a text or emailed code), not a session yet. */
    val check: SecondStepCheck? = null,
)

/** A forgotten password's code, on its way: what to say, and how many digits to look for. */
@Serializable
data class ResetSent(val message: String = "", val digits: Int = 6)

/** The member's profile (me() in the database), the parts the app shows. */
@Serializable
data class Profile(
    val id: String = "",
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
    val mobile: String? = null,
    @SerialName("mobile_verified") val mobileVerified: Boolean = false,
    val street: String? = null,
    val suburb: String? = null,
    val state: String? = null,
    val postcode: String? = null,
    val intent: String? = null,
    @SerialName("details_done") val detailsDone: Boolean = false,
    val email: String? = null,
    val suspended: Boolean = false,
    @SerialName("suspended_reason") val suspendedReason: String? = null,
    val unread: Int = 0,
    @SerialName("watch_count") val watchCount: Int = 0,
    @SerialName("is_seller") val isSeller: Boolean = false,
    @SerialName("terms_current") val termsCurrent: Boolean = true,
    val marketplace: Boolean = true,
    val authenticated: Boolean = false,
    val balance: Double = 0.0,
    /** Each alert kind's channels the member has chosen ({ outbid: { push: true, email: true } }). */
    val notify: Map<String, Map<String, Boolean>> = emptyMap(),
    /** The reminder a new watch takes (1, 12 or 24 hours), or none. */
    @SerialName("remind_default") val remindDefault: Int? = null,
    @SerialName("company_name") val companyName: String? = null,
    val abn: String? = null,
    /** personal or business (migration 87): a business membership is for good, and its listings are a business's */
    val membership: String = "personal",
    @SerialName("business_since") val businessSince: String? = null,
    @SerialName("gst_registered") val gstRegistered: Boolean = false,
    /** Monthly invoicing (migration 82), once a business has asked for it: where it's up to, and why it's on hold. */
    val invoicing: InvoicingState? = null,
    /** They've bought a vehicle history report (migration 160): in their menu from then on. */
    val reports: Boolean = false,
    /** They've booked a courier (migration 162): their bookings are kept in their menu, whether or not one can be booked now. */
    val couriers: Boolean = false,
    /** The business whose dealer dashboard they have (its owner, or on its team: migration 80), and what they are there. */
    val dealer: DealerSeat? = null,
) {
    val fullName: String get() = listOfNotNull(firstName, lastName).filter { it.isNotBlank() }.joinToString(" ")

    /** A business membership (migration 87). */
    val isBusiness: Boolean get() = membership == "business"

    /** Monthly invoicing is theirs to ask for or has been asked for: a business that's given its name and ABN. */
    val canInvoice: Boolean get() = invoicing != null || (!companyName.isNullOrEmpty() && !abn.isNullOrEmpty())
}

/** Someone's place at a business: its owner's, or a manager's, sales person's or stock person's on its team. */
@Serializable
data class DealerSeat(val role: String = "", val store: String = "", val slug: String = "")

/** Where a business's monthly invoicing is up to (new, asked, open, declined or closed), and its hold ("overdue", "staff"). */
@Serializable
data class InvoicingState(val status: String = "", val hold: String? = null)

/** Our bank account, for a top-up by bank transfer or PayID. */
@Serializable
data class Bank(val name: String = "", val bsb: String = "", val account: String = "", val payId: String? = null) {
    /** Set up: a BSB and an account number. */
    val ready: Boolean get() = bsb.isNotEmpty() && account.isNotEmpty()
}

/** What joining and topping up need to know (/api/me's config). */
@Serializable
data class MeConfig(
    val stripe: Boolean = false,
    /** Stripe's publishable key for the app's card sheet (public by design), when cards are set up. */
    val stripeKey: String? = null,
    val testMode: Boolean = false,
    val sms: Boolean = false,
    val payMode: String = "direct",
    val bank: Bank? = null,
    /** Who signs members in: "own" (ours: passkeys, Log-in and security) or "supabase", until the data move. */
    val signin: String = "supabase",
    /** Google Pay in Stripe's card sheet (migration 132): "production" or "test" while it's set up; null, none. */
    val googlePay: String? = null,
    /** What isn't working just now, and what to say about it ("stripe": paying by card). */
    val trouble: List<Trouble> = emptyList(),
) {
    @Serializable
    data class Trouble(val key: String = "", val line: String = "")

    /** Why a card can't be taken just now; null while one can. */
    val cardsDown: String? get() = trouble.firstOrNull { it.key == "stripe" }?.line

    /** Our own sign-in is on: passkeys and Log-in and security are offered. */
    val ownSignIn: Boolean get() = signin == "own"

    /** Google Pay's environment for Stripe's sheet, only as the API names it. */
    val googlePayOn: String? get() = googlePay?.takeIf { it == "production" || it == "test" }
}

/** GET /api/me?watched=1: who's signed in, their profile, the joining steps still to do, what they watch, and the config. */
@Serializable
data class Me(
    val user: MeUser? = null,
    val profile: Profile? = null,
    val memberName: String? = null,
    /** Joining's steps not done yet: 2 details, 3 mobile, 4 the top-up that authenticates them. */
    val missing: List<Int> = emptyList(),
    val watched: List<Long> = emptyList(),
    val config: MeConfig? = null,
)

/** Something we sent the member (GET /api/notifications: the latest 60). */
@Serializable
data class Notice(
    val id: String = "",
    val kind: String = "account",
    val title: String = "",
    val body: String? = null,
    val link: String? = null,
    @SerialName("read_at") val readAt: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
)

/** The member's side of a listing on their watchlist (the rest of the object is its card). */
@Serializable
data class WatchSide(
    val watched: Boolean = false,
    val remind: Boolean = false,
    @SerialName("remind_hours") val remindHours: Int? = null,
    val note: String? = null,
    @SerialName("added_at") val addedAt: String? = null,
    /** The most they've bid, or will: an auto-bid ([myAuto], migration 154). */
    @SerialName("my_max") val myMax: Double? = null,
    @SerialName("my_auto") val myAuto: Boolean = false,
    @SerialName("is_seller") val isSeller: Boolean = false,
    @SerialName("invoice_id") val invoiceId: String? = null,
    /** Who's in front, and who it went to, by the made-up names their bids go by on it, and the one the member's own do. */
    val leader: String? = null,
    val winner: String? = null,
    val mask: String? = null,
    @SerialName("decision_by") val decisionBy: String? = null,
    /** A private owner or a business: the consumer-rights line when bidding from the watchlist. */
    @SerialName("seller_type") val sellerType: String? = null,
    /** A seller's Fixed Price Offer sent to them on a listing that closed without selling (migration 131). */
    @SerialName("fixed_offer") val fixedOffer: FixedOfferView? = null,
    /** Their offer on it that's still going, or the seller's counter-offer (migration 150). */
    @SerialName("price_offer") val priceOffer: PriceOffer? = null,
)

/** A listing on the watchlist: its card, and the member's side of it. */
data class WatchItem(val lot: CardLot, val side: WatchSide) {
    val id: Long get() = lot.id
    /** The auction as it is on the list, with their side of it, for bidding from here. */
    fun bidSide(): BidSide {
        val bid = lot.currentBid ?: 0.0
        return BidSide(
            bid, lot.bidCount, lot.startPrice ?: 0.0, lot.hasReserve && !lot.reserveMet, lot.buyNowPrice?.takeIf { it > bid },
            leading = LiveRules.leading(side.leader, side.mask), max = side.myMax, auto = side.myAuto,
        )
    }

    /** The listing as it is now, from news of it: never an older copy than the one shown. */
    fun now(live: LiveState): WatchItem =
        if (live.id != id || live.rev < lot.rev) this else WatchItem(lot.now(live), side.copy(leader = live.leader, winner = live.winner, decisionBy = live.decisionBy))

    /** Whether that's it closed, on something they've bid on: what they've bought, or can do next, is read with the rest of the list. */
    fun closes(live: LiveState): Boolean = live.id == id && live.rev >= lot.rev && lot.status == "live" && live.status != "live" && side.myMax != null

    /** The reminder as the picker shows it: the hours, or none. */
    val reminder: Int? get() = if (side.remind) side.remindHours ?: 1 else null
}

/** A seller the member saved, with their feedback and what they have live. */
@Serializable
data class FavouriteSeller(
    val name: String = "",
    val added: String? = null,
    val since: String? = null,
    val live: Int = 0,
    val summary: FeedbackSummary = FeedbackSummary(),
)

/** GET /api/watchlist: what the member watches or has bid on, their saved searches and their favourite sellers. */
data class Watchlist(val items: List<WatchItem> = emptyList(), val searches: List<SavedSearch> = emptyList(), val sellers: List<FavouriteSeller> = emptyList())

/** GET /api/notify-settings: whose alerts they are, what each kind sends, and the reminder a new watch takes. */
@Serializable
data class NotifySettings(
    val email: String? = null,
    val notify: Map<String, Map<String, Boolean>> = emptyMap(),
    @SerialName("remind_default") val remindDefault: Int? = null,
)

/** One line on the balance: a top-up, a fee, a withdrawal, a refund. */
@Serializable
data class BalanceEntry(
    val id: Long = 0,
    val kind: String = "",
    val amount: Double = 0.0,
    val note: String? = null,
    @SerialName("lot_id") val lotId: Long? = null,
    val at: String? = null,
)

/** A top-up by PayID or bank transfer, waiting for the money (and a card one, just started). */
@Serializable
data class Topup(
    val id: Long = 0,
    val amount: Double = 0.0,
    val fee: Double = 0.0,
    val total: Double = 0.0,
    val method: String = "bank",
    val reference: String = "",
    val at: String? = null,
)

/** Money on its way back to the member's bank, or paid, or cancelled. */
@Serializable
data class Withdrawal(
    val id: Long = 0,
    val amount: Double = 0.0,
    val fee: Double = 0.0,
    val payout: Double = 0.0,
    val status: String = "requested",
    val account: String = "",
    val at: String? = null,
    @SerialName("paid_at") val paidAt: String? = null,
    /** It waits three days after how they log in was changed (until when, and which change it was), or our team's looking at it first
     *  ([Cashout.lines]). */
    @SerialName("wait_until") val waitUntil: String? = null,
    @SerialName("wait_why") val waitWhy: String? = null,
    val held: Boolean = false,
)

/** GET /api/balance (my_balance()): the balance, when they were authenticated, its rules, and what's on it. */
@Serializable
data class Balance(
    val balance: Double = 0.0,
    @SerialName("authenticated_at") val authenticatedAt: String? = null,
    val settings: Map<String, JsonElement> = emptyMap(),
    val entries: List<BalanceEntry> = emptyList(),
    val pending: List<Topup> = emptyList(),
    val withdrawals: List<Withdrawal> = emptyList(),
    /** AutoPay (migration 133): whether it's on, its card, and the week's charge. */
    val autopay: AutoPayState? = null,
) {
    val rules: BalanceRules get() = BalanceRules(settings)
    /** A withdrawal on its way (one at a time). */
    val open: Withdrawal? get() = withdrawals.firstOrNull { it.status == "requested" }
}

/** A top-up started: paid already (test mode), or our details and the reference to pay with. */
@Serializable
data class TopupStarted(val topup: Topup, val paid: Boolean = false)

/** A member's details as the form sends them (/api/profile). */
data class Details(
    val firstName: String = "",
    val lastName: String = "",
    /** yyyy-mm-dd, only when it's asked for ([Birthday]): we don't keep it. */
    val dob: String = "",
    val mobile: String = "",
    val street: String = "",
    val suburb: String = "",
    val state: String = "QLD",
    val postcode: String = "",
    val intent: String = "buy",
    /** Joining as a business, or a business member's own details (migration 87): its name, ABN and GST go with them. */
    val business: Boolean = false,
    val company: String = "",
    val abn: String = "",
    val gst: Boolean = false,
) {
    fun json(): JsonObject = buildJsonObject {
        put("first_name", firstName); put("last_name", lastName); put("mobile", mobile); put("street", street)
        put("suburb", suburb); put("state", state); put("postcode", postcode); put("intent", intent)
        if (dob.isNotEmpty()) put("dob", dob)
        if (business) { put("membership", "business"); put("company", company); put("abn", abn); put("gst", gst) }
    }

    companion object {
        fun of(p: Profile?): Details = if (p == null) Details() else Details(
            p.firstName ?: "", p.lastName ?: "", "", p.mobile ?: "", p.street ?: "", p.suburb ?: "", p.state ?: "QLD", p.postcode ?: "", p.intent ?: "buy",
            p.isBusiness, p.companyName ?: "", p.abn ?: "", p.gstRegistered,
        )
    }
}

/**
 * A date of birth: asked for as they join, to see they're 18, and never kept (migration 183). Asked for again only when the name on the
 * account changes, or when the API says so (BIRTHDAY in src/lib/memberWords.ts; held by app.json's sameName and newName cases).
 */
object Birthday {
    private fun letters(s: String?) = buildString { s.orEmpty().codePoints().filter { Character.isLetter(it) }.forEach { appendCodePoint(it) } }.lowercase(Locale.ROOT)

    /** Whether two are the same name: its letters, however they're spaced, hyphenated or capitalised (sameName()). */
    fun sameName(a: String?, b: String?): Boolean = letters(a) == letters(b)

    /** Whether what's been typed is another name for an account that has one (newName()). */
    fun newName(done: Boolean, first: String?, last: String?, typedFirst: String, typedLast: String): Boolean =
        done && (!sameName(typedFirst, first) || !sameName(typedLast, last))

    fun renames(p: Profile?, d: Details): Boolean = newName(p?.detailsDone == true, p?.firstName, p?.lastName, d.firstName, d.lastName)

    /** Whether the form asks for it: [refused] when the API has. */
    fun asked(p: Profile?, d: Details, refused: Boolean): Boolean = refused || p?.detailsDone != true || renames(p, d)
}
