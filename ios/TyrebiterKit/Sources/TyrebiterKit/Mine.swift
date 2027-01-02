import Foundation

// My listings in the app (phase 3, part 3b), the website's own: the seller's listings with their side of each (GET
// /api/seller/listings), buyers' questions, the reserve, a decision below the reserve or on an offer, the sale, taking a
// listing down and listing it again. Every rule is the database's; every word is the website's (shared.json
// "words.mine"; the sentences with a number, a name or a date in them are the `Words` lines below, held to the website's
// by tests/fixtures/words/app.json "mine").

// MARK: the words

/// A tab of My listings and the statuses in it ("Referred": referred and offers).
public struct MyTab: Decodable, Sendable, Hashable {
    public var key: String
    public var label: String
    public var statuses: [String]
}

/// What a listing's status is called, and its colour by the theme's name ("sun", "mint").
public struct StatusWords: Decodable, Sendable, Hashable {
    public var label: String
    public var colour: String

    public init(label: String, colour: String) {
        self.label = label
        self.colour = colour
    }
}

/// My listings' words (MY_WORDS, MY_TABS, MY_STATUS, DECIDE, RESERVE_WORDS, SELLER_Q, SALE_WORDS, the failed sale's
/// reasons and the seller's steps once it's sold, and editing a live listing's words).
public struct MineWords: Decodable, Sendable, Hashable {
    public var words: WordSet
    public var tabs: [MyTab]
    public var status: [String: StatusWords]
    public var statusAsking: [String: StatusWords]
    public var decide: WordSet
    public var reserve: WordSet
    public var questions: WordSet
    public var sale: WordSet
    public var failedReasons: [Choice<String>]
    public var paidSteps: [String]
    public var relistLine: String
    public var edit: [String: String]
    public var editNote: String
    public var editNoteAsking: String
    /// A Buy Now only listing's (migration 89): changed until one sells.
    public var editNoteBuy: String
    public var editLockDays: Int
    public var editLocks: [String: String]
    /// Sending a Fixed Price Offer (migration 131): its words, and its sentences with their blanks.
    public var fixedOffer: WordSet
    /// Offers on a private seller's open listing (migration 150): Start a listing's tick, the ones to answer, answering
    /// one, and how each earlier one ended ("how"); and a sale the two of them arrange between them.
    public var offers: WordSet
    public var arrange: WordSet
    /// Telling us the sale has fallen through (migration 142): its words, and its sentences with their blanks ("{when}",
    /// "{days}", "{on}").
    public var fellThrough: WordSet

    enum CodingKeys: String, CodingKey {
        case words, tabs, status, statusAsking, decide, reserve, questions, sale, failedReasons, paidSteps, relistLine
        case edit, editNote, editNoteAsking, editNoteBuy, editLockDays, editLocks, fixedOffer, offers, arrange, fellThrough
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = c.or(.words, WordSet())
        tabs = c.or(.tabs, [])
        status = c.or(.status, [:])
        statusAsking = c.or(.statusAsking, [:])
        decide = c.or(.decide, WordSet())
        reserve = c.or(.reserve, WordSet())
        questions = c.or(.questions, WordSet())
        sale = c.or(.sale, WordSet())
        failedReasons = c.or(.failedReasons, [])
        paidSteps = c.or(.paidSteps, [])
        relistLine = c.or(.relistLine, "")
        edit = c.or(.edit, [:])
        editNote = c.or(.editNote, "")
        editNoteAsking = c.or(.editNoteAsking, "")
        editNoteBuy = c.or(.editNoteBuy, "")
        editLockDays = c.or(.editLockDays, 7)
        editLocks = c.or(.editLocks, [:])
        fixedOffer = c.or(.fixedOffer, WordSet())
        offers = c.or(.offers, WordSet())
        arrange = c.or(.arrange, WordSet())
        fellThrough = c.or(.fellThrough, WordSet())
    }

    /// A listing's status in words and colour: an asking price's own where it differs (it ends rather than selling here).
    public func status(of listing: MyListing) -> StatusWords {
        (listing.asking ? statusAsking[listing.status] : nil) ?? status[listing.status] ?? StatusWords(label: listing.status, colour: "panel")
    }

    /// How many of the listings are in each tab.
    public func counts(_ listings: [MyListing]) -> [String: Int] {
        Dictionary(uniqueKeysWithValues: tabs.map { t in (t.key, listings.filter { t.statuses.contains($0.status) }.count) })
    }

    /// The listings in a tab, newest first (as the API gives them).
    public func listings(_ listings: [MyListing], in tab: String) -> [MyListing] {
        let statuses = tabs.first { $0.key == tab }?.statuses ?? []
        return listings.filter { statuses.contains($0.status) }
    }
}

// MARK: the seller's listings

/// A bid's money and time as the seller sees it (seller_lot_bids(): the bidder's made-up name, never who they are).
public typealias SellerBid = BidRow

/// An offer once it's closed below the reserve (seller_lot_offers()).
public struct SellerOffer: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var amount: Double
    public var status: String
    public var createdAt: String?

    enum CodingKeys: String, CodingKey { case id, amount, status, createdAt = "created_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        amount = c.amount(.amount) ?? 0
        status = c.or(.status, "")
        createdAt = c.maybe(.createdAt)
    }
}

/// The seller's side of a sale (seller_lot_sale()): who bought it, the money arriving, or a sale that fell through.
public struct SellerSale: Decodable, Sendable, Hashable {
    public struct Buyer: Decodable, Sendable, Hashable {
        public var name: String
        public var company: String?
        public var mobile: String?
        public var email: String?

        enum CodingKeys: String, CodingKey { case name, company, mobile, email }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = c.or(.name, "")
            company = c.maybe(.company)
            mobile = c.maybe(.mobile)
            email = c.maybe(.email)
        }
    }

    public var invoice: String
    public var ref: String
    public var price: Double
    public var dueAt: String?
    public var status: String
    public var buyerSaysPaidAt: String?
    public var buyer: Buyer?
    /// The latest time the seller told us it isn't going ahead, and what they can tell us now (migration 142: the reference site's
    /// way, nil while there's nothing to tell, or once it's cancelled).
    public var problem: FellThroughView?
    public var fallThrough: FellThroughOptions?
    /// The two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank transfer
    /// nor PayID taken.
    public var arrange: Bool
    /// How many, from a Buy Now only listing (migration 89), and the price each (one, and none, otherwise).
    public var quantity: Int
    public var unitPrice: Double?
    /// How they're getting it (migration 90): the way, its shipping, the total they pay, the note with a cost the seller
    /// sent, and where to send it.
    public var delivery: DeliveryChoice?
    public var shipping: Double?
    public var total: Double?
    public var shipNote: String?
    public var shipTo: ShipTo?
    /// The day it's to be sent by, and once it's sent, how (migration 93); where it's up to on the seller's clock
    /// (migration 95): "sent", "due", "today" or "late".
    public var sendBy: String?
    public var sentAt: String?
    public var sentCourier: String?
    public var sentNumber: String?
    public var sendState: String?
    /// The first day the buyer can cancel it if it isn't marked as sent, and whether they can now; a cancelled sale's who
    /// and day, the refund owed and the day the seller said they'd refunded it; its dispute report (migration 96).
    public var cancelFrom: String?
    public var canCancel: Bool
    public var cancelledBy: String?
    public var cancelledDay: String?
    /// Why it was cancelled (a sale that fell through: agreed, buyer_default, fell_through).
    public var cancelReason: String?
    public var refundDue: Double?
    public var refundedDay: String?
    public var dispute: DisputeSummary?
    /// The courier either of them has booked for it, and what one can do for its seller now (migration 162): "book", "price"
    /// (they've still to say what shipping costs), or nothing.
    public var courier: CourierBooking?
    public var courierCan: String?

    enum CodingKeys: String, CodingKey {
        case courier, courierCan = "courier_can"
        case cancelFrom = "cancel_from", canCancel = "can_cancel", cancelledBy = "cancelled_by", cancelledDay = "cancelled_day", cancelReason = "cancel_reason"
        case refundDue = "refund_due", refundedDay = "refunded_day", dispute, fallThrough = "fall_through"
        case invoice, ref, price, status, buyer, problem, arrange, quantity, dueAt = "due_at", buyerSaysPaidAt = "buyer_says_paid_at", unitPrice = "unit_price"
        case delivery, shipping, total, shipNote = "ship_note", shipTo = "ship_to"
        case sendBy = "send_by", sentAt = "sent_at", sentCourier = "sent_courier", sentNumber = "sent_number", sendState = "send_state"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invoice = c.or(.invoice, "")
        ref = c.or(.ref, "")
        price = c.amount(.price) ?? 0
        dueAt = c.maybe(.dueAt)
        status = c.or(.status, "")
        buyerSaysPaidAt = c.maybe(.buyerSaysPaidAt)
        buyer = c.maybe(.buyer)
        problem = c.maybe(.problem)
        fallThrough = c.maybe(.fallThrough)
        arrange = c.or(.arrange, false)
        quantity = Int(c.amount(.quantity) ?? 1)
        unitPrice = c.amount(.unitPrice)
        delivery = c.maybe(.delivery)
        shipping = c.amount(.shipping)
        total = c.amount(.total)
        shipNote = c.maybe(.shipNote)
        shipTo = c.maybe(.shipTo)
        sendBy = c.maybe(.sendBy)
        sentAt = c.maybe(.sentAt)
        sentCourier = c.maybe(.sentCourier)
        sentNumber = c.maybe(.sentNumber)
        sendState = c.maybe(.sendState)
        cancelFrom = c.maybe(.cancelFrom)
        canCancel = c.maybe(.canCancel) ?? false
        cancelledBy = c.maybe(.cancelledBy)
        cancelledDay = c.maybe(.cancelledDay)
        cancelReason = c.maybe(.cancelReason)
        refundDue = c.amount(.refundDue)
        refundedDay = c.maybe(.refundedDay)
        dispute = c.maybe(.dispute)
        courier = c.maybe(.courier)
        courierCan = c.maybe(.courierCan)
    }

    /// Cancelled by the buyer (it wasn't sent) or our team (migration 96): the refund is what's left to do.
    public var cancelled: Bool { status == "cancelled" }

    /// Sent to the buyer, not picked up (migration 93): it's marked as sent once it's paid.
    public var sends: Bool { ["free", "ship", "combine", "later"].contains(delivery?.kind ?? "") }

    /// Shipping the seller arranges after the sale (the reference site's "Send shipping costs"): they send its cost until it's paid.
    public var shipsLater: Bool { delivery?.kind == "later" }

    /// A purchase from a Buy Now only listing (migration 89): one of several sales.
    public var buyOnly: Bool { unitPrice != nil }

    /// The buyer's money is in: arrange the pick-up.
    public var paid: Bool { status == "paid" }
    /// The seller has told us it fell through, and it's waiting on the buyer or our team.
    public var problemOpen: Bool { problem?.status == "open" }
}

/// A listing fee's tax invoice (one per payment: the listing, an upgrade, a higher price band).
public struct ListingFeeRow: Decodable, Sendable, Hashable {
    public var id: Int64
    public var status: String
    public var raised: Bool
    /// On the business's monthly account (migration 82): its tax invoice is the month's, by its number once it's issued.
    public var account: Bool
    public var invoice: String?

    enum CodingKeys: String, CodingKey { case id, status, raised, account, invoice }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int64(c.amount(.id) ?? 0)
        status = c.or(.status, "")
        raised = c.or(.raised, false)
        account = c.or(.account, false)
        invoice = c.maybe(.invoice)
    }
}

/// A free promotion our team gave a listing (migration 83): what it is ("Premium"), and why.
public struct GivenPlan: Decodable, Sendable, Hashable {
    public var name: String
    public var why: String

    enum CodingKeys: String, CodingKey { case name, why }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        why = c.or(.why, "")
    }
}

/// The feedback both ways once it's sold (seller_lot_feedback()).
public struct MyFeedback: Decodable, Sendable, Hashable {
    public var invoice: String
    public var view: SaleFeedback
}

/// A listing listed again from this one: the draft, or the listing once it's live.
public struct Relisted: Decodable, Sendable, Hashable {
    public var id: Int64
    public var status: String
}

/// One purchase from a Buy Now only listing (migration 89; seller_lot_sales()), newest first: how many, for how much and
/// when, the sale as seller_lot_sale() gives one (nothing once it's cancelled: they count as unsold), and the feedback both
/// ways once it's paid or cancelled.
public struct MySale: Decodable, Sendable, Hashable, Identifiable {
    public var invoice: String
    public var ref: String
    public var quantity: Int
    public var price: Double
    public var status: String
    public var at: String?
    public var sale: SellerSale?
    public var feedback: MyFeedback?

    enum CodingKeys: String, CodingKey { case invoice, ref, quantity, price, status, at, sale, feedback }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        invoice = c.or(.invoice, "")
        ref = c.or(.ref, "")
        quantity = Int(c.amount(.quantity) ?? 1)
        price = c.amount(.price) ?? 0
        status = c.or(.status, "")
        at = c.maybe(.at)
        sale = c.maybe(.sale)
        feedback = c.maybe(.feedback)
    }

    public var id: String { invoice }
}

/// One of the seller's listings with their side of it (GET /api/seller/listings: the listing's own row and the card's
/// cover, who's watching, the bids, offers, the sale, its fees, feedback, how it came down and its relist).
public struct MyListing: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String
    public var status: String
    public var category: String
    public var backdrop: String?
    public var vehicleType: String?
    public var coverUrl: String?
    public var state: String?
    public var currentBid: Double
    public var startPrice: Double?
    public var soldPrice: Double?
    public var bidCount: Int
    public var endsAt: String?
    public var views: Int
    public var hasReserve: Bool
    public var reserveMet: Bool
    public var buyNowPrice: Double?
    public var relistedFrom: Int64?
    public var decisionBy: String?
    public var liveState: String?
    public var method: String?
    public var askingPrice: Double?
    /// How its asking price shows (migration 164), and whether it's open to near offers.
    public var priceType: String?
    public var nearOffer: Bool
    public var package: String
    public var extras: [String]
    public var runDays: Int?
    public var endHour: Int?
    public var withdrawnAt: String?
    public var watchers: Int
    public var bids: [SellerBid]
    public var offers: [SellerOffer]
    public var sale: SellerSale?
    public var feePaid: Bool
    public var fees: [ListingFeeRow]
    /// Free promotions our team gave it (migration 83).
    public var given: [GivenPlan]
    public var feedback: MyFeedback?
    public var ended: String?
    public var relist: Relisted?
    /// A closed auction or Buy Now listing: its Fixed Price Offer, whether one can go, and how many asked (migration 131).
    public var fixedOffer: FixedOfferBrief?
    /// The offers on one that takes them, or has had one (migration 150).
    public var priceOffers: ListingOffers?
    /// Buy Now only (migration 89): how many, how many have sold, and each purchase.
    public var quantity: Int
    public var quantitySold: Int
    public var sales: [MySale]
    /// A vehicle's background check, with its seller's side of it (migration 157: seller_background()).
    public var background: SellerBackground?
    /// Which copy of it this is: up by one each time something a screen shows of it changes (migration 177).
    public var rev: Int64

    enum CodingKeys: String, CodingKey {
        case id, title, status, category, backdrop, state, views, method, package, extras, watchers, bids, offers, sale, fees, given, feedback, ended, relist, rev
        case fixedOffer = "fixed_offer", priceOffers = "price_offers"
        case quantity, sales, quantitySold = "quantity_sold", background
        case vehicleType = "vehicle_type", coverUrl = "cover_url", currentBid = "current_bid", startPrice = "start_price", soldPrice = "sold_price"
        case bidCount = "bid_count", endsAt = "ends_at", hasReserve = "has_reserve", reserveMet = "reserve_met", buyNowPrice = "buy_now_price"
        case relistedFrom = "relisted_from", decisionBy = "decision_by", liveState = "live_state", askingPrice = "asking_price", priceType = "price_type", nearOffer = "near_offer", runDays = "run_days"
        case endHour = "end_hour", withdrawnAt = "withdrawn_at", feePaid = "fee_paid"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int64(c.amount(.id) ?? 0)
        title = c.or(.title, "")
        status = c.or(.status, "")
        category = c.or(.category, "")
        backdrop = c.maybe(.backdrop)
        vehicleType = c.maybe(.vehicleType)
        coverUrl = c.maybe(.coverUrl)
        state = c.maybe(.state)
        currentBid = c.amount(.currentBid) ?? 0
        startPrice = c.amount(.startPrice)
        soldPrice = c.amount(.soldPrice)
        bidCount = Int(c.amount(.bidCount) ?? 0)
        endsAt = c.maybe(.endsAt)
        views = Int(c.amount(.views) ?? 0)
        hasReserve = c.or(.hasReserve, false)
        reserveMet = c.or(.reserveMet, false)
        buyNowPrice = c.amount(.buyNowPrice)
        relistedFrom = c.amount(.relistedFrom).map { Int64($0) }
        decisionBy = c.maybe(.decisionBy)
        liveState = c.maybe(.liveState)
        method = c.maybe(.method)
        askingPrice = c.amount(.askingPrice)
        priceType = c.maybe(.priceType)
        nearOffer = c.or(.nearOffer, false)
        package = c.or(.package, "basic")
        extras = c.or(.extras, [])
        runDays = c.amount(.runDays).map { Int($0) }
        endHour = c.amount(.endHour).map { Int($0) }
        withdrawnAt = c.maybe(.withdrawnAt)
        watchers = Int(c.amount(.watchers) ?? 0)
        bids = c.or(.bids, [])
        offers = c.or(.offers, [])
        sale = c.maybe(.sale)
        feePaid = c.or(.feePaid, true)
        fees = c.or(.fees, [])
        given = c.or(.given, [])
        feedback = c.maybe(.feedback)
        ended = c.maybe(.ended)
        relist = c.maybe(.relist)
        fixedOffer = c.maybe(.fixedOffer)
        priceOffers = c.maybe(.priceOffers)
        quantity = Int(c.amount(.quantity) ?? 1)
        quantitySold = Int(c.amount(.quantitySold) ?? 0)
        sales = c.or(.sales, [])
        background = c.maybe(.background)
        rev = c.or(.rev, 0)
    }

    /// The copy this screen has, for following it.
    public var followed: Followed { Followed(id: id, rev: rev, status: status, method: method, endsAt: Words.instant(endsAt)) }

    /// The listing as it is now, from news of it: never an older copy than the one shown. True when it's closed, some have sold, or
    /// a bid's gone past an offer: who to, and what's next, are read with the rest of the page.
    @discardableResult
    public mutating func apply(_ live: LiveState) -> Bool {
        guard live.id == id, live.rev >= rev else { return false }
        let more = live.status != status || live.quantitySold != quantitySold || (!(priceOffers?.open ?? []).isEmpty && live.bidCount != bidCount)
        status = live.status
        currentBid = live.currentBid
        bidCount = live.bidCount
        endsAt = live.endsAt ?? endsAt
        hasReserve = live.hasReserve
        reserveMet = live.reserveMet
        soldPrice = live.soldPrice
        decisionBy = live.decisionBy
        buyNowPrice = live.buyNowPrice
        quantity = live.quantity
        quantitySold = live.quantitySold
        if let last = live.bids { bids = LiveRules.bidsNow(last, had: bids) }
        rev = live.rev
        return more
    }

    /// An asking price (migration 64): its price, marked sold or taken down by its seller, renewed when it runs its time.
    public var asking: Bool { method == "classified" }
    /// Buy Now only (migration 89): bought at its price, as many as are left; each purchase is a sale of its own.
    public var buyOnly: Bool { method == "buynow" }
    /// How many are left to buy, or to relist once it's closed (leftOf()).
    public var left: Int { max(max(quantity, 1) - quantitySold, 0) }
    /// What it's shown with now.
    public var plan: ListingPlan { ListingPlan(package: package, extras: extras) }
    /// The offers still waiting on the seller.
    public var pendingOffers: [SellerOffer] { offers.filter { $0.status == "pending" } }
    /// The price to show: its asking price, what it sold for (from the sale, when an offer sold it: migration 150), the
    /// current bid, or where it starts.
    public var shownPrice: Double? {
        if status == "sold", !buyOnly, soldPrice == nil, let p = sale?.price { return p }
        if asking { return askingPrice ?? startPrice }
        if buyOnly { return buyNowPrice ?? startPrice }
        if status == "sold" { return soldPrice }
        return bidCount > 0 ? currentBid : startPrice
    }
}

/// A question a buyer asked on one of the seller's listings (seller_questions(), migration 51).
public struct SellerQuestion: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var lotId: Int64
    public var title: String
    public var question: String
    public var answer: String?
    public var status: String
    public var at: String?
    public var answeredAt: String?
    /// It reads like a known scam (migration 186).
    public var warning: MessageWarning?

    enum CodingKeys: String, CodingKey { case id, title, question, answer, status, at, warning, lotId = "lot_id", answeredAt = "answered_at" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        lotId = Int64(c.amount(.lotId) ?? 0)
        title = c.or(.title, "")
        question = c.or(.question, "")
        answer = c.maybe(.answer)
        status = c.or(.status, "")
        at = c.maybe(.at)
        answeredAt = c.maybe(.answeredAt)
        warning = c.maybe(.warning)
    }

    public var open: Bool { status == "open" }
}

// MARK: the sentences

extension Words {
    /// The seller's steps still to do for what was sold: the last one (the notice of disposal) is for something registered, never
    /// for parts and gear, and it's all that's left once it's paid (sellerSteps() in src/lib/marketplace.ts).
    public static func sellerSteps(_ steps: [String], parts: Bool, paid: Bool) -> [String] {
        (paid ? Array(steps.suffix(1)) : steps).filter { !parts || $0 != steps.last }
    }

    // My listings (MY_WORDS)

    public static func myNoneInTab(_ label: String) -> String { "No \(label.lowercased()) listings." }
    public static func myReserveMet(_ met: Bool?) -> String { met.map { $0 ? "Met" : "Not met" } ?? "None" }
    public static func myPassedBids(_ bid: Double) -> String { "Passed in at \(money(bid)), below your reserve." }
    public static func myPaidFor(plan: String, run: String) -> String { "Paid for: \(plan). \(run)." }
    public static func myReferred(_ bid: Double, by: String?) -> String { "Bidding ended at \(money(bid)), below your reserve. Decide by \(dateLong(by))." }
    public static func myOffers(by: String?) -> String { "Offers are open until \(dateLong(by))." }
    public static func myBidsTitle(_ n: Int) -> String { "Bids (\(n))" }
    /// A free promotion our team gave it: "Given by Tyrebiter: Premium, free (why)." (MY_WORDS.given).
    public static func myGiven(plan: String, why: String, words: WordSet) -> String {
        let said = why.last.map { ".!?".contains($0) } == true ? String(why.dropLast()) : why
        return fill(words[why.isEmpty ? "given" : "givenWhy"], ["plan": plan, "why": said])
    }

    /// A listing fee's tax invoice: the first payment, an upgrade, or the higher price band an edit moved it into.
    public static func myFeeInvoice(raised: Bool, upgrade: Bool, refunded: Bool) -> String {
        "\(raised ? "Higher price band tax invoice" : upgrade ? "Upgrade tax invoice" : "Listing tax invoice")\(refunded ? " (refunded)" : "") ›"
    }
    public static func myListedFor(_ days: Int) -> String { "Listed for \(days) days" }
    public static func myEnded(window: Int, days: Int) -> String {
        "It's run its time. Still for sale? Renew it free on Basic within \(window) days of ending: it runs another \(days) days."
    }
    public static func myTakenDown(sold: Bool) -> String { sold ? "Marked as sold. Congratulations." : "Taken down." }

    // deciding on the top bid below the reserve, or an offer (DECIDE)

    public static func decideAccept(_ amount: Double, referral: Bool) -> String { "Accept\(referral ? " \(money(amount))" : "")" }
    public static func decideAcceptAsk(_ amount: Double) -> String {
        "Accept \(money(amount))? It's binding: it's sold at this price, and the buyer pays you directly."
    }
    public static func decideDeclineAsk(_ amount: Double) -> String { "Decline \(money(amount))?" }
    public static func decideOfferAt(_ amount: Double, when: String?) -> String { "\(money(amount))\(when.map { " · \(dateTime($0))" } ?? "")" }

    // the reserve while it's live (RESERVE_WORDS)

    public static func reserveTitle(_ reserve: Double, met: Bool) -> String { "Your reserve: \(money(reserve))\(met ? " (met)" : "")" }
    public static func reserveSellAt(_ bid: Double) -> String { "Sell at \(money(bid))" }
    public static func reserveLowerAsk(_ to: Double) -> String { "Lower your reserve to \(money(to))? Once it's lowered it can't go back up." }
    public static func reserveSellAsk(_ bid: Double) -> String {
        "Sell at the current bid of \(money(bid))? Your reserve becomes \(money(bid)), so it sells to the highest bid at or above it when it closes."
    }
    public static func reserveLowered(_ to: Double, met: Bool) -> String {
        "Reserve lowered to \(money(to)).\(met ? " The bidding has reached it, so it sells to the highest bidder when it closes." : "")"
    }

    // the sale (SALE_WORDS) and buyers' questions (SELLER_Q)

    public static func saleSold(_ price: Double, by: String?) -> String {
        "Sold for \(money(price)). Your buyer pays you directly\(by.map { " by \(dateLong($0))" } ?? "")."
    }
    public static func questionsTitle(_ open: Int) -> String { "Questions from buyers\(open > 0 ? " (\(open) to answer)" : "")" }
    public static func questionsAnswered(_ n: Int) -> String { "Answered in the last 30 days (\(n))" }
    public static func questionsAsked(_ day: String) -> String { "asked \(day)" }

    /// askedDay(): "18 Dec", Brisbane's day.
    public static func askedDay(_ iso: String?) -> String {
        guard let at = instant(iso) else { return "–" }
        let c = parts(at)
        return "\(c.day ?? 1) \(shortMonths[(c.month ?? 1) - 1])"
    }

    /// myListingsTab(): the tab asked for if there's one, else a decision first, then what's live, sold or waiting.
    public static func myListingsTab(asked: String?, counts: [String: Int], tabs: [String]) -> String {
        if let asked, tabs.contains(asked) { return asked }
        for k in ["referred", "active", "sold", "pending"] where (counts[k] ?? 0) > 0 { return k }
        return "active"
    }

    /// editState(): whether a live listing can still be changed by its seller ("open"), has a bid ("bids"), or isn't
    /// live ("closed").
    public static func editState(status: String, liveState: String?, endsAt: String?, bidCount: Double, method: String? = nil,
                                 quantitySold: Int = 0, now: Date) -> String {
        guard status == "live", liveState == nil || liveState == "", let end = instant(endsAt), end > now else { return "closed" }
        // Buy Now only (migration 89): nothing changes once one has sold
        if method == "buynow" { return quantitySold > 0 ? "sold" : "open" }
        return bidCount > 0 ? "bids" : "open"
    }

    /// planName(): "Basic", "Standard + Highlight".
    public static func planName(_ plan: ListingPlan, words: SellWords) -> String {
        let p = Plans.clean(plan, included: words.included)
        let name = { (k: String) in words.packages.first { $0.key == k }?.name ?? k }
        return ([name(p.package)] + p.extras.map { e in words.extras.first { $0.key == e }?.name ?? e }).joined(separator: " + ")
    }

    /// runLine(): "Runs 7 days, closing at 7pm".
    public static func runLine(days: Int?, hour: Int?, defaultDays: Int = 14, defaultHour: Int = 19) -> String {
        "Runs \(days.flatMap { $0 == 0 ? nil : $0 } ?? defaultDays) days, closing at \(hourLabel(hour ?? defaultHour))"
    }
}

extension MyListing {
    /// Whether the seller can still edit it (editState()).
    public func editState(now: Date) -> String {
        Words.editState(status: status, liveState: liveState, endsAt: endsAt, bidCount: Double(bidCount), method: method, quantitySold: quantitySold, now: now)
    }
}

/// How long an asking price runs, and its free renewal: how long it runs again, and within how long of ending (the
/// site's settings selling.classified_days, renew_days and renew_window_days, as /api/app/config gives them).
public struct SellingDays: Sendable, Equatable {
    public var classified: Int
    public var renew: Int
    public var renewWindow: Int

    public init(classified: Int = 90, renew: Int = 30, renewWindow: Int = 45) {
        self.classified = classified
        self.renew = renew
        self.renewWindow = renewWindow
    }

    /// An asking price that ran its time is renewed free within the window of ending.
    public func renewable(endsAt: String?, now: Date) -> Bool {
        guard let end = Words.instant(endsAt) else { return false }
        return end > now.addingTimeInterval(-Double(renewWindow) * 86_400)
    }
}

// MARK: the calls

extension TyrebiterAPI {
    /// The listing days from the site's settings (the usual ones if it can't be read).
    public func sellingDays() async -> SellingDays {
        guard let data = try? await get("/api/app/config", beside: true), let config = try? JSONDecoder().decode(JSON.self, from: data) else { return SellingDays() }
        let prices = config["prices"] ?? .null
        func days(_ key: String, _ fallback: Int) -> Int {
            let n = prices[key]?.jsNumber ?? 0
            return n > 0 && n.isFinite ? Int(n) : fallback
        }
        return SellingDays(classified: days("classified_days", 90), renew: days("renew_days", 30), renewWindow: days("renew_window_days", 45))
    }

    /// GET /api/seller/listings: the seller's latest 50, with their side of each.
    public func sellerListings() async throws -> [MyListing] {
        struct Answer: Decodable { var listings: [MyListing]? }
        return try decode(Answer.self, try await call("GET", "/api/seller/listings")).listings ?? []
    }

    /// GET /api/seller/questions: buyers' questions on their listings, waiting and answered.
    public func sellerQuestions() async throws -> [SellerQuestion] {
        struct Answer: Decodable { var questions: [SellerQuestion]? }
        return try decode(Answer.self, try await call("GET", "/api/seller/questions")).questions ?? []
    }

    /// Answers a question, for everyone to see on the listing.
    public func answerQuestion(_ id: String, answer: String, within: Double? = nil) async throws {
        _ = try await call("POST", "/api/seller/questions", body: ["id": .string(id), "answer": .string(answer)], within: within)
    }

    /// GET /api/seller/reserve?lot=: the listing's reserve (nil: none).
    public func sellerReserve(lotId: Int64) async throws -> Double? {
        let answer = try decode(JSON.self, try await call("GET", "/api/seller/reserve?lot=\(lotId)"))
        guard let r = answer["reserve"], !r.isNull else { return nil }
        let n = r.jsNumber
        return n.isFinite ? n : nil
    }

    /// Lowers the reserve, or removes it (nil): whether the bidding has reached it now.
    @discardableResult
    public func setReserve(lotId: Int64, reserve: Double?) async throws -> Bool {
        let answer = try decode(JSON.self, try await call("POST", "/api/seller/reserve", body: ["lotId": .number(Double(lotId)), "reserve": reserve.map(JSON.number) ?? .null]))
        return answer["reserve_met"]?.bool ?? false
    }

    /// Accepts or declines the top bid below the reserve ("accept_referral", "decline_referral") or an offer
    /// ("accept_offer", "decline_offer" with its id).
    public func decide(lotId: Int64, action: String, offerId: String? = nil) async throws {
        var body: [String: JSON] = ["lotId": .number(Double(lotId)), "action": .string(action)]
        if let offerId { body["offerId"] = .string(offerId) }
        _ = try await call("POST", "/api/seller/decide", body: .object(body))
    }

    /// The money's in their account: the buyer gets the pick-up address.
    public func confirmPaid(invoiceId: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "confirm_paid", "invoiceId": .string(invoiceId)])
    }

    /// The sale has fallen through (migration 142, the reference site's way): we ask the buyer to confirm.
    public func reportFailedSale(invoiceId: String, reason: String, note: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "report", "invoiceId": .string(invoiceId), "reason": .string(reason), "note": .string(note)])
    }

    /// Takes a live listing down: an asking price once it's sold or isn't for sale ("sold", "not_selling"), or an auction
    /// before its first bid.
    public func endListing(lotId: Int64, reason: String) async throws {
        _ = try await call("POST", "/api/seller/sale", body: ["action": "end", "lotId": .number(Double(lotId)), "reason": .string(reason)])
    }

    /// A listing fee's tax invoice as a PDF (GET /api/listing-fee/{id}: the member's own only).
    public func listingFeeInvoice(_ id: Int64) async throws -> Data {
        try await call("GET", "/api/listing-fee/\(id)")
    }

    /// Lists it again (free within the window): the new listing's id, ready to pay for.
    @discardableResult
    public func relistListing(lotId: Int64) async throws -> Int64? {
        let answer = try decode(JSON.self, try await call("POST", "/api/seller/sale", body: ["action": "relist", "lotId": .number(Double(lotId))]))
        guard let id = answer["lotId"], !id.isNull else { return nil }
        return Int64(id.jsNumber)
    }
}

/// A sale still to be sent (migration 95), for My listings' "To send" (the reference site's sold items by status: paid for, not yet
/// shipped): which listing, what ("2 × Alternator" for several), the sale, where it's up to and the day it's due.
public struct ToSend: Sendable, Hashable, Identifiable {
    public var lot: Int64
    public var what: String
    public var invoice: String
    public var ref: String
    public var state: String
    public var sendBy: String
    /// Where the courier booked for it is (migration 162), said in place of the day it's due.
    public var courier: String?

    public var id: String { invoice }
}

extension Words {
    /// The seller's sales still to send (toSendList()): each listing's sale, or every purchase from a Buy Now only
    /// listing; late first, then due today, then by the day they're due. One a courier's coming for is in hand, so never late
    /// until the courier is.
    public static func toSendList(_ listings: [MyListing]) -> [ToSend] {
        let order = ["late", "today", "due"]
        var out: [(ToSend, Int)] = []
        for l in listings {
            let sales: [SellerSale?] = l.buyOnly ? l.sales.map(\.sale) : [l.sale]
            for case let s? in sales {
                guard let state = s.sendState, order.contains(state), let by = s.sendBy, !by.isEmpty else { continue }
                let n = max(1, s.quantity), c = s.courier.flatMap { ["waiting", "booked"].contains($0.status) && !$0.line.isEmpty ? $0 : nil }
                out.append((ToSend(lot: l.id, what: n > 1 ? "\(n) × \(l.title)" : l.title, invoice: s.invoice, ref: s.ref, state: c?.missed == false ? "due" : state, sendBy: by, courier: c?.line), out.count))
            }
        }
        return out.sorted { a, b in
            let x = order.firstIndex(of: a.0.state) ?? 3, y = order.firstIndex(of: b.0.state) ?? 3
            if x != y { return x < y }
            if a.0.sendBy != b.0.sendBy { return a.0.sendBy < b.0.sendBy }
            if a.0.ref != b.0.ref { return a.0.ref < b.0.ref }
            return a.1 < b.1
        }.map(\.0)
    }
}
