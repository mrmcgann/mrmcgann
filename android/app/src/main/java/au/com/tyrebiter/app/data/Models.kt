package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** A business's store on a listing's card: its name, and its logo's address when it has one. */
@Serializable
data class CardStore(val name: String, @SerialName("logo_url") val logoUrl: String? = null)

/** A listing as the API sends it for a card (the same JSON the website reads). */
@Serializable
data class CardLot(
    val id: Long,
    val title: String,
    val status: String,
    val category: String? = null,
    val suburb: String? = null,
    val postcode: String? = null,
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
    /** What its seller paid for: its package ("premium"), or a dealer's boost that lifts it (migration 165). */
    @SerialName("package") val plan: String? = null,
    val boosted: Boolean = false,
    val highlighted: Boolean = false,
    val registration: String? = null,
    /** An asking price (migration 64): "classified", with its price, "or near offer", whether the seller shows their mobile,
     *  and when it went up (nobody bids on it). */
    val method: String? = null,
    @SerialName("asking_price") val askingPrice: Double? = null,
    /** How it shows (migration 164): "plus_gst", or "poa" for one that's on application; [askingView] says it. */
    @SerialName("price_type") val priceType: String? = null,
    @SerialName("near_offer") val nearOffer: Boolean = false,
    @SerialName("show_phone") val showPhone: Boolean = true,
    @SerialName("starts_at") val startsAt: String? = null,
    /** When it went live, for what's new on a saved search (migration 153). */
    @SerialName("published_at") val publishedAt: String? = null,
    /** Whether its seller lets buyers make an offer (migration 150), and who's selling ("private" or "business"). */
    @SerialName("takes_offers") val takesOffers: Boolean = false,
    @SerialName("seller_type") val sellerType: String? = null,
    /** A store's sale (migration 67): the price it came down from and when the sale ends (both, or neither). */
    @SerialName("was_price") val wasPrice: Double? = null,
    @SerialName("sale_ends_at") val saleEndsAt: String? = null,
    /** Whether it shows a 360° spin (migration 88): the 360° tag on its card. */
    val spin: Boolean = false,
    /** Buy Now only, one or several the same (migration 89): how many, and how many have sold (one, none otherwise). */
    val quantity: Int = 1,
    @SerialName("quantity_sold") val quantitySold: Int = 0,
    /** Free shipping Australia-wide (migration 90): the tag on its card, as the reference site's search shows it. */
    @SerialName("ship_free") val shipFree: Boolean = false,
    /** Its pick-up and shipping, for a part's card (migration 94: ShipLines.cardShipping(), the reference site's "$9.99 shipping
     *  nationwide" and "Expected delivery in 3-5 business days"): each cost with where it delivers to, shipping priced after
     *  the sale, and a template's handling time and delivery times (migration 93). */
    val pickup: String? = null,
    val shipping: List<ShipOption> = emptyList(),
    @SerialName("ship_arrange") val shipArrange: Boolean = false,
    @SerialName("ship_handling") val shipHandling: Double? = null,
    @SerialName("ship_times") val shipTimesSent: List<String?>? = null,
    /** Its business's store while it's on show: its name and logo, under the listing on its card, as the reference site's dealer
     *  logo appears under a dealer's vehicles on its search cards (null otherwise). */
    val store: CardStore? = null,
    /** On a search near a place (migration 123), how far it is in whole kilometres: after where it is on its card. */
    val distance: Double? = null,
    /** Goes up by one each time the listing changes (migration 152), so an older copy of it is never shown over a newer one. */
    val rev: Long = 0,
) {
    /** A template's delivery times, one for each way it ships (none without them). */
    val shipTimes: List<String?> get() = shipTimesSent ?: emptyList()
    /** Its seller paid for it to come before others in the default order, so its card says "Featured" (cardLook()). */
    val featured: Boolean get() = plan == "premium" || boosted
    /** Sold with an asking price (migration 64): contacted, not bid on. */
    val isAsking: Boolean get() = method == "classified"
    /** Buy Now only (migration 89): bought at its price, as many as are left; never bid on. */
    val isBuyOnly: Boolean get() = method == "buynow"
    /** How many can still be bought (leftOf()). */
    val left: Int get() = maxOf(maxOf(quantity, 1) - quantitySold, 0)

    /** On a store's sale now (migration 67): "Was $10,000", "10% off" (from 5%) and "Sale ends Saturday 3 January". */
    fun sale(now: java.time.Instant): BuyLines.Sale? = if (status == "live") BuyLines.saleLines(method, askingPrice, wasPrice, saleEndsAt, now, plusGst = priceType == "plus_gst") else null

    /** What it's at now: the asking price; else the current bid, or the starting price before anyone bids. */
    val price: Double get() = when {
        isBuyOnly -> buyNowPrice ?: startPrice ?: 0.0
        isAsking -> askingPrice ?: startPrice ?: 0.0
        else -> maxOf(currentBid ?: 0.0, startPrice ?: 0.0)
    }
    val reserveLabel: String? get() = if (status != "live" || isAsking || isBuyOnly) null else if (!hasReserve) "No reserve" else if (reserveMet) "Reserve met" else null

    /** Buy Now while it's live and the bidding hasn't passed it. */
    val buyNow: Double? get() = if (status == "live" && !isAsking && !isBuyOnly && buyNowPrice != null && (currentBid ?: 0.0) < buyNowPrice) buyNowPrice else null

    /** "Current bid · 3 bids", "Starting price" or "Sold for", as the website's cards say it. */
    val priceLabel: String get() = when {
        // Buy Now only (migration 89): its price, how many are left while it's listed, and "Sold out" once they've all sold
        isBuyOnly && status == "sold" && left == 0 -> "Sold out"
        isBuyOnly -> if (status == "live" && quantity > 1) "Buy Now · ${BuyLines.availableLine(left)}" else "Buy Now"
        // an auction sold by an offer (migration 150): how, never for how much
        soldByOffer -> "Offer accepted"
        status == "sold" -> "Sold for"
        bidCount > 0 -> "Current bid · $bidCount bid${if (bidCount == 1) "" else "s"}"
        else -> "Starting price"
    }

    val shownPrice: Double? get() = if (status == "sold" && !isAsking && !isBuyOnly) soldPrice else price
    /** An auction its seller sold by accepting an offer: what it sold for stays between them and the buyer. */
    val soldByOffer: Boolean get() = status == "sold" && !isAsking && !isBuyOnly && (soldPrice ?: 0.0) <= 0
    /** What it's at, as a card writes it: its price, or just "Sold" ([BuyWords.soldByOffer]) for one an offer sold. */
    fun priceText(buy: BuyWords): String = if (isAsking) askingView(buy).short else if (soldByOffer) buy.soldByOffer["title"] else Words.money(shownPrice)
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

/** One of the categories on Discover, in the reference site's order (assets/shared.json, exported from the shared rules). */
@Serializable
data class Category(
    val key: String,
    val label: String,
    val short: String,
    val backdrop: String,
    val silhouette: String,
    /** Parts and gear (car, motorbike and boat parts, motorbike helmets and clothing, car stereos): listed free, sold with a
     *  success fee, described by condition and type, then [rows] (migration 155). */
    val parts: Boolean = false,
    val kinds: Map<String, String> = emptyMap(),
    /** Parts and gear: what a part suits ("Suits": its make and model), or its own brand, model or size. */
    val rows: List<PartRow> = emptyList(),
)

/** One of those rows: its label and which of the listing's own columns it's made of. */
@Serializable
data class PartRow(val label: String = "", val of: List<String> = emptyList())

@Serializable
data class Zone(val tz: String, val name: String)

/** A value and its words ("buy", "Buy"; "all", "All"), as the shared lists write them. */
@Serializable
data class Choice(val value: String? = null, val key: String? = null, val kind: String? = null, val label: String = "", /** Only a business has it (a demonstrator). */ val business: Boolean = false) {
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
    /** Personal and business memberships (migration 87). */
    val membership: MembershipWords = MembershipWords(),
    /** A date of birth (BIRTHDAY): what it's called, and why it's asked for. */
    val birthday: WordSet = WordSet(),
)

/** A kind of membership (migration 87): its value ("personal", "business"), its name and what it's for. */
@Serializable
data class MembershipKind(val value: String = "", val label: String = "", val line: String = "")

/**
 * Personal and business memberships (MEMBERSHIPS and MEMBERSHIP_WORDS in src/lib/memberWords.ts, migration 87): the join
 * screen's choice, a business's details, My Tyrebiter's Membership panel and List an item's line.
 */
@Serializable
data class MembershipWords(
    val kinds: List<MembershipKind> = emptyList(),
    val choose: String = "", val businessTitle: String = "", val businessSub: String = "", val name: String = "", val abn: String = "",
    val abnHint: String = "", val gst: String = "", val forGood: String = "", val personalInstead: String = "", val businessInstead: String = "",
    val title: String = "", val personal: String = "", val personalLine: String = "", val business: String = "", val businessLine: String = "",
    val switchTitle: String = "", val switchLine: String = "", val switchAgree: String = "", val switchGo: String = "", val notNow: String = "",
    val switched: String = "", val save: String = "", val saved: String = "", val sellingBusiness: String = "", val sellingPrivate: String = "",
    val sellingSwitch: String = "", val label: String = "", val nameError: String = "", val abnError: String = "", val gstError: String = "",
    val agreeError: String = "",
)

/** The alerts a member chooses, in the order the settings list them, and what always goes out. */
@Serializable
data class AlertWords(
    val kinds: List<String> = emptyList(),
    val rows: List<Choice> = emptyList(),
    val note: String = "",
    /** The kinds that only ever come by email (a business's automatic reply, migration 79): no push switch for them. */
    val emailOnly: List<String> = emptyList(),
)

/** Watchlist reminders and favourite sellers (src/lib/reminders.ts). */
@Serializable
data class RemindWords(
    val choices: List<RemindChoice> = emptyList(),
    val short: List<RemindChoice> = emptyList(),
    /** what the choice is for: "Remind me before it closes" */
    val label: String = "",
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
    /** Refunds of our fees (migration 142): where each went ("to"), and where it's written down ("{number}", "{month}"). */
    val refunds: WordSet = WordSet(),
    /** A cash-out that isn't paid straight away (migration 181): until when ("{when}") and why, or that we're checking it. */
    val cashout: WordSet = WordSet(),
)

/**
 * A set of words as the shared lists write them: each one text, a list ("ack": the words around a link) or a map ("steps":
 * by joining's step), read by its key.
 */
@Serializable(with = WordSet.Serializer::class)
data class WordSet(val all: Map<String, JsonElement> = emptyMap()) {
    operator fun get(key: String): String = (all[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: ""
    fun list(key: String): List<String> = (all[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()
    fun map(key: String): Map<String, String> =
        (all[key] as? JsonObject)?.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.contentOrNull?.let { k to it } }?.toMap() ?: emptyMap()

    object Serializer : KSerializer<WordSet> {
        private val inner = MapSerializer(String.serializer(), JsonElement.serializer())
        override val descriptor: SerialDescriptor = inner.descriptor
        override fun deserialize(decoder: Decoder): WordSet = WordSet(inner.deserialize(decoder))
        override fun serialize(encoder: Encoder, value: WordSet) = inner.serialize(encoder, value.all)
    }
}

/**
 * Buying's words (src/lib/buyWords.ts, marketplace.ts, listing.ts): the bid box, confirming, Buy Now, the closed states,
 * offers, questions, reporting a concern, a purchase, paying the seller, and the consumer-rights words for each kind of
 * seller (never typed into an app).
 */
@Serializable
data class BuyWords(
    val gate: WordSet = WordSet(),
    val bid: WordSet = WordSet(),
    val confirm: WordSet = WordSet(),
    /** A bid or an auto-bid (migration 154): the sentences [Bidding] fills. */
    val bidding: WordSet = WordSet(),
    val buyNow: WordSet = WordSet(),
    val closed: WordSet = WordSet(),
    val offer: WordSet = WordSet(),
    val question: WordSet = WordSet(),
    val report: WordSet = WordSet(),
    val purchase: WordSet = WordSet(),
    /** The listing page's own lines: unregistered, no buyer fees, GST included. */
    val lot: WordSet = WordSet(),
    /** An asking-price listing's (migration 64): its price, contacting the seller, buying safely. */
    val asking: WordSet = WordSet(),
    /** How an asking price shows (migration 164): plus GST with the full price beside it, or on application (PRICE_WAYS). */
    val priceWays: WordSet = WordSet(),
    /** A business's offer to the members watching its listing (migration 84), on the listing for a member who got it: its
     *  words, and its sentences with their blanks ("{store}", "{amount}", "{day}" and "{city}", "{what}"). */
    val watchOffer: WordSet = WordSet(),
    /** A seller's Fixed Price Offer (migration 131), for a member it was sent to, and asking for one: its words, and its
     *  sentences with their blanks ("{seller}", "{price}", "{left}", "{when}", "{title}"). */
    val fixedOffer: WordSet = WordSet(),
    /** Making an offer on a private seller's open listing (migration 150): its words, its sentences with their blanks
     *  ("{price}", "{counter}", "{when}", "{min}", "{max}", "{left}", "{most}", "{title}") and why one closed ("why"); a
     *  listing sold by one, which never says for how much; and a sale the two of them arrange (no account to pay into). */
    val makeOffer: WordSet = WordSet(),
    val soldByOffer: WordSet = WordSet(),
    val arrange: WordSet = WordSet(),
    /** A sale that falls through (migration 142): what the seller says, and the buyer's answer; its sentences with their
     *  blanks ("{note}", "{when}", "{money}", "{max}", "{on}", "{days}") and what each reason says ("said"). */
    val fellThrough: WordSet = WordSet(),
    /** Buy Now only, with a quantity (migration 89): the listing's box and its confirming step. */
    val buyOnly: WordSet = WordSet(),
    /** A business's enquiry forms (migration 79): a viewing request and a trade-in, and the kinds in the form's order. */
    val enquiry: WordSet = WordSet(),
    val enquiryKinds: List<Choice> = emptyList(),
    /** How a buyer gets it (migration 90, DELIVERY_WORDS): choosing as they buy, the address, the seller's shipping cost. */
    val delivery: WordSet = WordSet(),
    /** The listing's shipping words (SHIP_WORDS): free shipping, arranged after the sale, the card's tag. */
    val ship: WordSet = WordSet(),
    /** Shipping by destination (migration 94): where an option can deliver to, choosing where you're delivering to (under
     *  Refine), and a card's fixed shipping lines. */
    val shipDests: List<String> = emptyList(),
    val deliverTo: WordSet = WordSet(),
    val cardShip: WordSet = WordSet(),
    /** Problems with a trade (migration 96): cancelling one that isn't sent and its refund, and a dispute report's words. */
    val cancel: WordSet = WordSet(),
    val dispute: DisputeWords = DisputeWords(),
    /** The card's mark for a store's listing on sale (migration 67): "On sale" (when it's under 5% off). */
    val onSale: String = "",
    val seePurchase: String = "",
    val reserveNote: String = "",
    val safe: String = "",
    val paySteps: List<String> = emptyList(),
    val payWarning: String = "",
    val rights: Map<String, String> = emptyMap(),
    val rightsLine: Map<String, String> = emptyMap(),
) {
    /** The consumer-rights paragraph for a listing's seller (a business, or a private owner). */
    fun rightsFor(sellerType: String?): String = rights[if (sellerType == "business") "business" else "private"] ?: ""
    fun rightsLineFor(sellerType: String?): String = rightsLine[if (sellerType == "business") "business" else "private"] ?: ""
}

/** A rating's key, words and colour (as the website names it). */
@Serializable
data class Rating(val key: String = "", val label: String = "", val tone: String = "")

/** Feedback after a sale (src/lib/feedback.ts): the ratings, the rules, what's asked for, how long. */
@Serializable
data class FeedbackWords(
    val ratings: List<Rating> = emptyList(),
    val rules: List<String> = emptyList(),
    val ask: Map<String, String> = emptyMap(),
    val notRemoved: String = "",
    val promise: String = "",
    val commentMax: Int = 280,
    val changeDays: Int = 30,
    val days: Int = 60,
) {
    fun rating(key: String): Rating? = ratings.firstOrNull { it.key == key }
}

@Serializable
data class SharedWords(
    val pickup: Map<String, String> = emptyMap(),
    val pay: Map<String, String> = emptyMap(),
    val authFree: String = "",
    val featured: String = "Featured",
    /** The header's words, the reference site's (src/lib/marketplace.ts HEADER_WORDS): "Log in", "Sign up", "Log out", "Start a listing". */
    val header: Map<String, String> = emptyMap(),
    /** "All categories", after Discover's six tiles. */
    val allCategories: String = "All categories",
    /** Signing in and joining's words (src/lib/authWords.ts): the API answers in them too. */
    val auth: Map<String, String> = emptyMap(),
    /** Logging in's buttons and headings (AUTH_LABELS): the second step, passkeys, "Use another way". */
    val authLabels: Map<String, String> = emptyMap(),
    /** Log-in and security's words (LOGIN_SECURITY). */
    val loginSecurity: Map<String, String> = emptyMap(),
    /** What each change to an account is called (ACCOUNT_CHANGES), and each state in words ("the Northern Territory"). */
    val accountChanges: Map<String, String> = emptyMap(),
    val statePlaces: Map<String, String> = emptyMap(),
    val passwordMin: Int = 10,
    val emailPattern: String = """^\S+@\S+\.\S+$""",
    val join: JoinWords = JoinWords(),
    val account: AccountWords = AccountWords(),
    val notifications: Map<String, String> = emptyMap(),
    val alerts: AlertWords = AlertWords(),
    /** What can be done from an alert itself (migration 174): its buttons, and what's said once it's answered. */
    val acts: AlertActWords = AlertActWords(),
    /** What's under the app's icon when it's held, by the screen each opens. */
    val shortcuts: Map<String, ShortcutWords> = emptyMap(),
    val remind: RemindWords = RemindWords(),
    val watch: WatchWords = WatchWords(),
    val balance: BalanceWords = BalanceWords(),
    val deleteAccount: Map<String, String> = emptyMap(),
    val buy: BuyWords = BuyWords(),
    val feedback: FeedbackWords = FeedbackWords(),
    /** Selling: List an item's steps, fields and words, and how a listing is shown. */
    val sell: SellWords = SellWords(),
    /** My listings: the tabs, each status, deciding, the reserve, questions, the sale and editing a live listing. */
    val mine: MineWords = MineWords(),
    /** The states a member's address can be in. */
    val states: List<String> = listOf("QLD", "NSW", "VIC", "WA", "SA", "TAS", "NT", "ACT"),
    /** Search: the orders, every filter's choices and words, what each category shows, and saving a search. */
    val search: SearchWords = SearchWords(),
    /** The screen an app too old to use shows. */
    val update: UpdateWords = UpdateWords(),
    /** Stores: the list and a store's page. */
    val stores: StoreWords = StoreWords(),
    /** Compare: the tick, the tray and the screen. */
    val compare: CompareWords = CompareWords(),
    /** The legal documents' pages and Help: their own words (the documents are the API's). */
    val legal: LegalWords = LegalWords(),
    /** Finance and insurance: the pages', the listing's box and "Ask them to call me" (the law's own words among them). */
    val finance: FinanceWords = FinanceWords(),
    /** 360° spins (migration 88): the viewer's words and the tag on a card ("{title}", "{pct}" and "{deg}" filled in), and
     *  its 360° photo of the inside's (migration 136). */
    val spins: Map<String, String> = mapOf("tag" to "360°"),
    /** The inside's view (migration 136): how wide it starts, how far it zooms, how far it looks up and down. */
    val insides: InsideRules = InsideRules(),
    /** When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner's words and the status page's. */
    val status: ReachWords = ReachWords(),
    /** Keeping on when an answer doesn't come (src/lib/steady.ts). */
    val steady: SteadyWords = SteadyWords(),
    /** Following what's on the screen as it changes (src/lib/livePrices.ts): how many at once, how long to wait, when to look instead. */
    val live: LiveRules = LiveRules(),
    /** Ads in the apps (migration 121; register section 69): the label, "About this ad", reporting one, and the spots' sizes. */
    val ads: AdWords = AdWords(),
    /** Recently viewed (migration 122): its screen's words, its limits, and Discover's Look again. */
    val recent: RecentWords = RecentWords(),
    /** Saved searches that say how many listings are new (migration 153): Discover's row, the counts and the results' line. */
    val saved: SavedWords = SavedWords(),
    /** A listing's YouTube video (migration 124): List an item's words, the listing's, and how a link is read. */
    val video: VideoWords = VideoWords(),
    /** Saved cards (migration 132): the screen's words, the brands' names, and paying with one. */
    val cards: CardsWords = CardsWords(),
    /** AutoPay (migration 133): the balance's lines and the plan picker's, and its limits. */
    val autopay: AutoPayWords = AutoPayWords(),
    /** Shipping templates (migrations 92 to 94): their screen's words, what a seller chooses from, and a new one's start. */
    val templates: TemplateWords = TemplateWords(),
    /** Monthly invoicing (migration 82): its name in the menu, and paying a listing fee on the account. */
    val invoicing: InvoicingWords = InvoicingWords(),
    /** Search by photo (register section 82): the camera's panel, the results' line, and the API's words when it doesn't work. */
    val photo: PhotoWords = PhotoWords(),
    /** Listings you might like (migration 134): Discover's row, how many it asks for, and its switch on Recently viewed. */
    val suggest: SuggestWords = SuggestWords(),
    /** Live chat (migration 137): the buyer's words, why someone can't start one, reporting one, and how often it asks. */
    val chat: ChatWords = ChatWords(),
    /** A message that reads like a known scam (migration 186): what's said under it to whoever it was written to. */
    val scam: ScamWords = ScamWords(),
    /** Help writing a listing (register section 92): "Write it for me" and the price guide in List an item. */
    val listHelp: ListHelpWords = ListHelpWords(),
    /** Hotspots on 360° spins (migration 144): each kind's name and colour, and the viewer's words. */
    val spots: SpotWords = SpotWords(),
    /** Taking a listing's spin in the app (build 17), for a business: the camera, the page and the hotspots' editor. */
    val spinMake: SpinMakeWords = SpinMakeWords(),
    /** A vehicle's background check (migration 157): a listing's, its seller's, a purchase's, and what a listing asks for. */
    val background: BackgroundWords = BackgroundWords(),
    /** Paying for something bought on its own (migration 159): another background check, or a history report. */
    val services: ServicePayWords = ServicePayWords(),
    /** Before you buy (migration 160): booking an inspection, finding a mechanic, and the history reports they've bought. */
    val beforeYouBuy: BeforeYouBuyWords = BeforeYouBuyWords(),
    /** Shipping estimates and Book a courier (migration 162). */
    val courier: CourierWords = CourierWords(),
    /** A business's pin on the map (migration 166): its page's and its listings'. */
    val map: MapWords = MapWords(),
    /** Value my car (migration 161): the page, the kinds it prices, and valuing by number plate. */
    val value: ValueWords = ValueWords(),
    /** A car's safety and fuel ratings on its listing (migration 158). */
    val carRatings: CarRatingsWords = CarRatingsWords(),
    /** New, a demonstrator or used (migration 168): the row's name on a listing, and each in a word. */
    val condition: ConditionWords = ConditionWords(),
    /** Reviews & advice (migration 168): its sections, the pages' words, and what a piece without a picture shows. */
    val reading: ReadingWords = ReadingWords(),
    /** The New Car Showroom (migration 168): its pages' words, and what a version of a model can say. */
    val showroom: ShowroomWords = ShowroomWords(),
) {
    /** One of the 360° spin's words ("hint"), with its blanks filled ("{title}"). */
    fun spin(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(spins[key] ?: "", blanks)

    /** One of signing in's words ("tooMany"), with its blanks filled ("{email}"). */
    fun auth(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(auth[key] ?: "", blanks)

    /** One of logging in's buttons or headings ("checkTitle", "passkeyLogin"). */
    fun label(key: String): String = authLabels[key] ?: ""

    /** One of Log-in and security's words ("gateButton"), with its blanks filled ("{n}"). */
    fun security(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(loginSecurity[key] ?: "", blanks)
}

/** New, a demonstrator or used (migration 168; src/lib/newOrUsed.ts): the row's name on a listing, and each in a word. */
@Serializable
data class ConditionWords(val label: String = "", private val words: Map<String, String> = emptyMap()) {
    /** "New", "Demonstrator", "Used", or null for one that doesn't say (conditionWord()). */
    fun word(condition: String?): String? = condition?.let { words[it] }

    /** What a card says (conditionTag()): a part's either way, a vehicle's only when it's new or a demonstrator, since most
     *  are used. */
    fun tag(condition: String?, part: Boolean): String? = if (condition == "used" && !part) null else word(condition)
}

/** What the app shares with the website (assets/shared.json, exported from src/lib): categories, clocks and words. */
@Serializable
data class Shared(
    val categories: List<Category>,
    val zones: Map<String, Zone> = emptyMap(),
    val words: SharedWords = SharedWords(),
    /** the reference site's six home tiles, in its order (HOME_TILES): Discover's row, then "All categories". */
    val homeTiles: List<String> = emptyList(),
    /** Photos at the size they're shown (src/lib/photoSizes.ts): the widths and which addresses; none, every photo as it is. */
    val photos: PhotoSizes? = null,
) {
    fun category(key: String?): Category? = categories.firstOrNull { it.key == key }

    /** The home tiles' categories, in their order. */
    val tiles: List<Category> get() = homeTiles.mapNotNull { category(it) }

    /** A kind's label ("dual-cab" -> "Dual cab ute"), as the website's kindLabel(): the kind itself when unknown. */
    fun kindLabel(category: String?, kind: String?): String? {
        if (kind.isNullOrBlank()) return null
        val kinds = category(category)?.kinds ?: categories.fold(emptyMap()) { all, c -> all + c.kinds }
        return kinds[kind] ?: kind
    }

    /** A state's clock, and the name we give it: Queensland's when the state is unknown. */
    fun zone(state: String?): Zone = zones[state?.uppercase()] ?: zones["QLD"] ?: Zone("Australia/Brisbane", "Brisbane")
}

/**
 * One page of search results: GET /api/lots/search. With it, the search as the API read it (cleaned), the counts beside
 * every filter, its heading ("Toyota HiLux") and the filters chosen as chips ([key, words]), the way the website shows them.
 */
@Serializable
data class SearchPage(
    val lots: List<CardLot> = emptyList(),
    val hasMore: Boolean = false,
    val page: Int = 1,
    @SerialName("filters") val rawFilters: Map<String, JsonElement> = emptyMap(),
    val facets: Facets? = null,
    val heading: String? = null,
    val chips: List<FilterOption> = emptyList(),
) {
    val filters: Map<String, String> get() = filtersOf(rawFilters)
}

@Serializable
data class Photo(val id: String, val url: String? = null, val credit: String? = null)

@Serializable
data class FeedbackSummary(val total: Int = 0, val positive: Int = 0, val neutral: Int = 0, val negative: Int = 0, val percent: Double? = null)

/** About the seller: their member name and feedback (never who or where they are), and their store if they have one. */
@Serializable
data class SellerCard(
    val name: String? = null,
    val since: String? = null,
    val business: Boolean = false,
    @SerialName("id_verified") val idVerified: Boolean = false,
    val summary: FeedbackSummary = FeedbackSummary(),
    val store: SellerStore? = null,
)

/** A store as a listing names its seller's: its name and page (on the website), its colour and logo, a dealer's licence,
 *  and its enquiry forms on an asking-price listing (migration 79). With an Enhanced, Premium or Ultimate dealer package
 *  its listings carry its branding (migration 85, the reference site's branded listing page): its store page's tagline, words (450
 *  characters at most), banner, website, place and opening hours, its own banners in place of the website's ad spot, and
 *  how many it has live. */
@Serializable
data class SellerStore(
    val slug: String = "",
    val name: String = "",
    val colour: String? = null,
    val licence: String? = null,
    val forms: EnquiryForms? = null,
    @SerialName("logo_url") val logoUrl: String? = null,
    val branded: Boolean = false,
    val tagline: String? = null,
    val about: String? = null,
    @SerialName("banner_url") val bannerUrl: String? = null,
    val website: String? = null,
    val suburb: String? = null,
    val state: String? = null,
    /** Each open day's opening and closing ("mon": ["08:30", "17:30"]), on its own state's clock; a day not there, or null, is closed. */
    val hours: Map<String, List<String>?> = emptyMap(),
    val promos: List<StorePage.Promo> = emptyList(),
    /** How many listings it has live. */
    val listings: Int = 0,
    /** Its standard text, at the end of every one of its listings' descriptions (migration 86). */
    @SerialName("standard_text") val standardText: String? = null,
    /** What else it offers, while it's branded (migration 107; the reference site's Dealer Services), as it keeps them. */
    val services: List<DealerService> = emptyList(),
    /** Live chat on a live listing while it's on (migration 137): its greeting, and whether anyone on its team is answering now. */
    val chat: StoreChat? = null,
    /** Where it is on the map (migration 166), once the business has put its pin there: the pin with the address it's for, and
     *  the pictures. Any store on show, whatever its package. */
    val pin: StorePin? = null,
    val map: StoreMap? = null,
) {
    /** Where it is: "Wacol, QLD". */
    val place: String get() = listOfNotNull(suburb, state).filter { it.isNotEmpty() }.joinToString(", ")
}

/** A business's enquiry forms beside its listing (lot_seller_card()'s store.forms, migration 79): whether it takes viewing
 *  requests and what its form says, whether it takes trade-ins, its clock's state, and the days and times it offers. */
@Serializable
data class EnquiryForms(
    val viewing: Boolean = false,
    val note: String? = null,
    @SerialName("trade_in") val tradeIn: Boolean = false,
    val state: String? = null,
    val days: List<EnquiryDay> = emptyList(),
)

/** A day a business offers viewings ("2027-01-02") and its times ("09:30"). */
@Serializable
data class EnquiryDay(val day: String = "", val times: List<String> = emptyList())

/** The listing that replaced this one, once the seller listed it again. */
@Serializable
data class Relist(val id: Long = 0)

/** The facts a listing page shows beyond its card. */
@Serializable
data class ListingFacts(
    val take: String? = null,
    val colour: String? = null,
    val body: String? = null,
    val engine: String? = null,
    /** A vehicle's variant, or the size of motorbike gear (migration 155). */
    val variant: String? = null,
    val pickup: String? = null,
    @SerialName("pay_methods") val payMethods: List<String> = emptyList(),
    @SerialName("pay_note") val payNote: String? = null,
    /** How many people have looked at it (one a visitor a day), for "Seller located in … · 40 views". */
    val views: Int = 0,
    /** A registered vehicle's number plate, its state and until when, as its seller gave them; and its VIN. */
    @SerialName("rego_plate") val regoPlate: String? = null,
    @SerialName("rego_state") val regoState: String? = null,
    @SerialName("rego_expiry") val regoExpiry: String? = null,
    val vin: String? = null,
)

/** A listing: GET /api/lots/{id}. */
@Serializable
data class LotBundle(
    val lot: CardLot,
    val photos: List<Photo> = emptyList(),
    val seller: SellerCard? = null,
    val similar: List<CardLot> = emptyList(),
    /** The seller's other live listings while they have a store on show (migration 85: the reference site's dealer's other listings). */
    val more: List<CardLot> = emptyList(),
    val watchers: Int = 0,
    /** The latest bids, made-up names only. */
    val history: List<BidRow> = emptyList(),
    /** The questions the seller has answered. */
    val questions: List<AnsweredQuestion> = emptyList(),
    val relist: Relist? = null,
    /** While it's for sale: what it'd cost a week on finance at the lowest advertised rate (none when no lender fits). */
    val finance: FinanceEstimate? = null,
    /** Its 360° spin, while it shows one (migration 88): second in its photos. */
    val spin: ListingSpin? = null,
    /** How a buyer can get it (migration 90: lot_delivery_choices()), in the order to choose from. */
    val delivery: List<DeliveryChoice> = emptyList(),
    /** A vehicle's background check (migration 157: lot_background()); null while there's nothing to say. */
    val background: Background? = null,
    /** A car's safety and fuel ratings (migration 158: lot_ratings()); null for anything else. */
    val ratings: CarRatings? = null,
    /** Before you buy (migration 160): what its vehicle history report costs, while one can be bought, and whether there's a
     *  company that would look it over where it is. */
    val report: ReportOffer? = null,
    val inspect: Boolean = false,
    /** Its business's special offer and finance offer (migration 163); null while it shows neither. */
    val offers: DealerOffers? = null,
)

/** What a listing's vehicle history report costs (lot_report()). */
@Serializable
data class ReportOffer(val price: Double = 0.0)

/**
 * A listing page: the bundle plus the listing's own facts and what bidding and buying need (who leads, the seller's
 * kind, delivery and payment), all read from the one listing object the API sends.
 */
data class Listing(
    val bundle: LotBundle, val facts: ListingFacts, val trade: ListingTrade = ListingTrade(),
    /** Its YouTube video's id (migration 124): after the spin in its photos, opened on YouTube. */
    val video: String? = null,
)
