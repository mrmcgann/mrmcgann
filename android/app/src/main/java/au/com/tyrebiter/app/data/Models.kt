package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** A listing as the API sends it for a card (the same JSON the website reads). */
@Serializable
data class CardLot(
    val id: Long,
    val title: String,
    val status: String,
    val category: String? = null,
    val suburb: String? = null,
    val state: String? = null,
    val backdrop: String? = null,
    @SerialName("vehicle_type") val vehicleType: String? = null,
    @SerialName("current_bid") val currentBid: Double? = null,
    @SerialName("start_price") val startPrice: Double? = null,
    @SerialName("buy_now_price") val buyNowPrice: Double? = null,
    @SerialName("bid_count") val bidCount: Int = 0,
    @SerialName("ends_at") val endsAt: String? = null,
    @SerialName("has_reserve") val hasReserve: Boolean = false,
    @SerialName("reserve_met") val reserveMet: Boolean = false,
    @SerialName("cover_url") val coverUrl: String? = null,
    @SerialName("sold_price") val soldPrice: Double? = null,
    @SerialName("live_state") val liveState: String? = null,
    val year: Int? = null,
    val make: String? = null,
    val model: String? = null,
    val odometer: Long? = null,
    val hours: Long? = null,
    val transmission: String? = null,
    val fuel: String? = null,
    @SerialName("engine_cc") val engineCc: Int? = null,
    val lams: Boolean? = null,
    val berths: Int? = null,
    @SerialName("length_m") val lengthM: Double? = null,
    @SerialName("gvm_kg") val gvmKg: Int? = null,
    val kind: String? = null,
    val condition: String? = null,
    val subtitle: String? = null,
    @SerialName("card_subtitle") val cardSubtitle: Boolean = false,
    val featured: Boolean = false,
    val highlighted: Boolean = false,
    val registration: String? = null,
) {
    /** What it's at now: the current bid, or the starting price before anyone bids. */
    val price: Double get() = maxOf(currentBid ?: 0.0, startPrice ?: 0.0)
    val reserveLabel: String? get() = if (status != "live") null else if (!hasReserve) "No reserve" else if (reserveMet) "Reserve met" else null

    /** Buy Now while it's live and the bidding hasn't passed it. */
    val buyNow: Double? get() = if (status == "live" && buyNowPrice != null && (currentBid ?: 0.0) < buyNowPrice) buyNowPrice else null

    /** "Current bid · 3 bids", "Starting price" or "Sold for", as the website's cards say it. */
    val priceLabel: String get() = when {
        status == "sold" -> "Sold for"
        bidCount > 0 -> "Current bid · $bidCount bid${if (bidCount == 1) "" else "s"}"
        else -> "Starting price"
    }

    val shownPrice: Double? get() = if (status == "sold") soldPrice else price
    val place: String get() = listOfNotNull(suburb, state).joinToString(" ")
}

/** The home screen's data: GET /api/home. */
@Serializable
data class Home(
    val ending: List<CardLot> = emptyList(),
    val fresh: List<CardLot> = emptyList(),
    val promoted: List<CardLot> = emptyList(),
    val cats: Map<String, Int> = emptyMap(),
    val total: Int = 0,
)

/** One of the categories on Discover, in Trade Me Motors' order (assets/shared.json, exported from the shared rules). */
@Serializable
data class Category(
    val key: String,
    val label: String,
    val short: String,
    val backdrop: String,
    val silhouette: String,
    /** Car parts and stereos: listed free, sold with a success fee, described by condition and kind. */
    val parts: Boolean = false,
    val kinds: Map<String, String> = emptyMap(),
)

@Serializable
data class Zone(val tz: String, val name: String)

/** A value and its words ("buy", "Buy"; "all", "All"), as the shared lists write them. */
@Serializable
data class Choice(val value: String? = null, val key: String? = null, val kind: String? = null, val label: String = "") {
    val id: String get() = value ?: key ?: kind ?: ""
}

/** A reminder's choice: the hours, or none. */
@Serializable
data class RemindChoice(val hours: Int? = null, val label: String = "")

/** Joining (src/lib/memberWords.ts JOIN_WORDS and the rest): each step's heading and line, the box ticked to join, what a free account gives. */
@Serializable
data class JoinWords(
    val accountTitle: String = "", val emailTitle: String = "", val emailSub: String = "", val detailsTitle: String = "", val detailsSub: String = "",
    val intent: String = "", val mobileTitle: String = "", val mobileSub: String = "", val testCode: String = "", val topupTitle: String = "",
    val topupSub: String = "", val readyTitle: String = "", val readySub: String = "",
    val agree: Map<String, String> = emptyMap(),
    val perks: List<String> = emptyList(),
    val note: String = "",
    /** Each screen's heading beside its form: the plain words, then the words in the serif. */
    val side: Map<String, List<String>> = emptyMap(),
    val intents: List<Choice> = emptyList(),
)

/** My Tyrebiter's rows and the settings' words. */
@Serializable
data class AccountWords(
    val rows: Map<String, Map<String, String>> = emptyMap(),
    val settings: Map<String, String> = emptyMap(),
    val purchasesTitle: String = "",
    val purchasesEmpty: String = "",
    val sellingLine: String = "",
)

/** The alerts a member chooses, in the order the settings list them, and what always goes out. */
@Serializable
data class AlertWords(val kinds: List<String> = emptyList(), val rows: List<Choice> = emptyList(), val note: String = "")

/** Watchlist reminders and favourite sellers (src/lib/reminders.ts). */
@Serializable
data class RemindWords(
    val choices: List<RemindChoice> = emptyList(),
    val short: List<RemindChoice> = emptyList(),
    val always: String = "",
    val alwaysSaved: String = "",
    val failed: String = "",
    val hint: String = "",
    val favouriteHint: String = "",
    val noteMax: Int = 500,
)

/** The watchlist (src/lib/buyWords.ts): its tabs and sorts, and what each part says when it's empty. */
@Serializable
data class WatchWords(
    val tabs: List<Choice> = emptyList(),
    val sorts: List<Choice> = emptyList(),
    val empty: List<String> = emptyList(),
    val searchesEmpty: String = "",
    val sellersEmpty: String = "",
    val noteHint: Map<String, String> = emptyMap(),
    val noteAdd: String = "",
    val notePlaceholder: String = "",
    val back: String = "",
    val failed: String = "",
)

/** The balance (src/lib/balance.ts): what authentication unlocks, what it pays, its lines and how a top-up is paid. */
@Serializable
data class BalanceWords(
    val unlocks: List<String> = emptyList(),
    val pays: String = "",
    val entries: Map<String, String> = emptyMap(),
    val methods: Map<String, String> = emptyMap(),
    val check: List<String> = emptyList(),
    val arrives: String = "",
    val gstLine: String = "",
)

@Serializable
data class SharedWords(
    val pickup: Map<String, String> = emptyMap(),
    val pay: Map<String, String> = emptyMap(),
    val authFree: String = "",
    val featured: String = "Featured",
    /** Signing in and joining's words (src/lib/authWords.ts): the API answers in them too. */
    val auth: Map<String, String> = emptyMap(),
    val passwordMin: Int = 10,
    val emailPattern: String = """^\S+@\S+\.\S+$""",
    val join: JoinWords = JoinWords(),
    val account: AccountWords = AccountWords(),
    val notifications: Map<String, String> = emptyMap(),
    val alerts: AlertWords = AlertWords(),
    val remind: RemindWords = RemindWords(),
    val watch: WatchWords = WatchWords(),
    val balance: BalanceWords = BalanceWords(),
    val deleteAccount: Map<String, String> = emptyMap(),
    /** The states a member's address can be in. */
    val states: List<String> = listOf("QLD", "NSW", "VIC", "WA", "SA", "TAS", "NT", "ACT"),
) {
    /** One of signing in's words ("tooMany"), with its blanks filled ("{email}"). */
    fun auth(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(auth[key] ?: "", blanks)
}

/** What the app shares with the website (assets/shared.json, exported from src/lib): categories, clocks and words. */
@Serializable
data class Shared(val categories: List<Category>, val zones: Map<String, Zone> = emptyMap(), val words: SharedWords = SharedWords()) {
    fun category(key: String?): Category? = categories.firstOrNull { it.key == key }

    /** A kind's label ("dual-cab" -> "Dual cab ute"), as the website's kindLabel(): the kind itself when unknown. */
    fun kindLabel(category: String?, kind: String?): String? {
        if (kind.isNullOrBlank()) return null
        val kinds = category(category)?.kinds ?: categories.fold(emptyMap()) { all, c -> all + c.kinds }
        return kinds[kind] ?: kind
    }

    /** A state's clock, and the name we give it: Queensland's when the state is unknown. */
    fun zone(state: String?): Zone = zones[state?.uppercase()] ?: zones["QLD"] ?: Zone("Australia/Brisbane", "Brisbane")
}

/** One page of search results: GET /api/lots/search. */
@Serializable
data class SearchPage(val lots: List<CardLot> = emptyList(), val hasMore: Boolean = false, val page: Int = 1)

@Serializable
data class Photo(val id: String, val url: String? = null, val credit: String? = null)

@Serializable
data class FeedbackSummary(val total: Int = 0, val positive: Int = 0, val neutral: Int = 0, val negative: Int = 0, val percent: Double? = null)

/** About the seller: their member name and feedback (never who or where they are). */
@Serializable
data class SellerCard(
    val name: String? = null,
    val since: String? = null,
    val business: Boolean = false,
    @SerialName("id_verified") val idVerified: Boolean = false,
    val summary: FeedbackSummary = FeedbackSummary(),
)

/** The facts a listing page shows beyond its card. */
@Serializable
data class ListingFacts(
    val take: String? = null,
    val colour: String? = null,
    val body: String? = null,
    val engine: String? = null,
    val pickup: String? = null,
    @SerialName("pay_methods") val payMethods: List<String> = emptyList(),
    @SerialName("pay_note") val payNote: String? = null,
)

/** A listing: GET /api/lots/{id}. */
@Serializable
data class LotBundle(
    val lot: CardLot,
    val photos: List<Photo> = emptyList(),
    val seller: SellerCard? = null,
    val similar: List<CardLot> = emptyList(),
    val watchers: Int = 0,
)

/** A listing page: the bundle plus the listing's own facts (both read from the one listing object the API sends). */
data class Listing(val bundle: LotBundle, val facts: ListingFacts)
