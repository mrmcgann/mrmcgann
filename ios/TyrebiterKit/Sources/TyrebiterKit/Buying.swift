import Foundation

// Buying on the marketplace, the reference site's way (the website's bid panel, purchase page and member pages): the answers the
// apps read and the calls they make. Every rule is the database's; the words are the website's (BuyLines.swift).

/// A bid in a listing's history: the amount, when, and the bidder's made-up name (never who they are).
public struct BidRow: Decodable, Sendable, Hashable {
    public var amount: Double
    public var createdAt: String?
    public var bidderMask: String?
    public var bidderTag: String?
    public var isAuto: Bool

    enum CodingKeys: String, CodingKey { case amount, createdAt = "created_at", bidderMask = "bidder_mask", bidderTag = "bidder_tag", isAuto = "is_auto" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        amount = c.amount(.amount) ?? 0
        createdAt = c.maybe(.createdAt)
        bidderMask = c.maybe(.bidderMask)
        bidderTag = c.maybe(.bidderTag)
        isAuto = c.or(.isAuto, false)
    }

    /// The made-up name shown (blurred) for the bidder.
    public var bidder: String { bidderMask ?? bidderTag ?? "" }
}

/// A question the seller has answered, shown on the listing for everyone.
public struct AnsweredQuestion: Decodable, Sendable, Hashable {
    public var question: String
    public var answer: String?

    enum CodingKeys: String, CodingKey { case question, answer }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        question = c.or(.question, "")
        answer = c.maybe(.answer)
    }
}

/// A shipping choice the seller offers ("Brisbane metro": $49), and where it delivers to when its template says
/// (migration 94: "AU" for Australia-wide, or one state).
public struct ShipOption: Decodable, Sendable, Hashable {
    public var label: String
    public var cost: Double?
    /// The cost as it was sent (a number, or text the seller typed): the website's own cleaning reads it.
    public var raw: JSON
    /// Where it delivers to, as the website reads it (Words.destOf()): nil when it doesn't say, or says something else.
    public var to: String?

    enum CodingKeys: String, CodingKey { case label, cost, to }

    public init(label: String, cost: JSON, to: String? = nil) {
        self.label = label
        raw = cost
        self.cost = cost.number
        self.to = Words.destOf(to)
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // String(label ?? "") as the website reads it: nothing (or null) is no label
        let l: JSON = c.or(.label, JSON.null)
        label = l.isNull ? "" : l.jsString
        raw = c.or(.cost, JSON.null)
        cost = raw.number
        let t: JSON = c.or(.to, JSON.null)
        to = t.isNull ? nil : Words.destOf(t.jsString)
    }
}

/// The parts of a listing the bid box and the buying words need, beyond its card: who leads and won (the made-up names their
/// bids go by on it, never who they are), when the seller decides, the reserve's nearness, the seller's kind, and how it's
/// delivered and paid for.
public struct ListingTrade: Decodable, Sendable, Hashable {
    public var leader: String?
    public var winner: String?
    public var decisionBy: String?
    public var reserveNear: Bool
    public var soldVia: String?
    public var sellerType: String?
    public var gstStatus: String?
    public var pickup: String?
    public var shipping: [ShipOption]
    public var shipArrange: Bool
    /// Free shipping Australia-wide, and on a Buy Now only listing of several each item's shipping or the order's
    /// (migration 90: the reference site's shipping).
    public var shipFree: Bool
    public var shipPer: String?
    /// Combined shipping, a shipping template's (migration 92): for an item sent with another bought from the seller.
    public var shipCombine: Double?
    /// Delivery times, a shipping template's (migration 93): the handling time in business days, the order cut-off and
    /// each shipped way's delivery time.
    public var shipHandling: Double?
    public var shipCutoff: String?
    public var shipTimes: [String] = []
    public var payMethods: [String]
    public var payNote: String?

    enum CodingKeys: String, CodingKey {
        case pickup, shipping, leader, winner
        case decisionBy = "decision_by", reserveNear = "reserve_near", soldVia = "sold_via"
        case sellerType = "seller_type", gstStatus = "gst_status", shipArrange = "ship_arrange", payMethods = "pay_methods", payNote = "pay_note"
        case shipFree = "ship_free", shipPer = "ship_per", shipCombine = "ship_combine"
        case shipHandling = "ship_handling", shipCutoff = "ship_cutoff", shipTimes = "ship_times"
    }

    public init() {
        reserveNear = false; shipping = []; shipArrange = false; shipFree = false; payMethods = []
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        leader = c.maybe(.leader)
        winner = c.maybe(.winner)
        decisionBy = c.maybe(.decisionBy)
        reserveNear = c.or(.reserveNear, false)
        soldVia = c.maybe(.soldVia)
        sellerType = c.maybe(.sellerType)
        gstStatus = c.maybe(.gstStatus)
        pickup = c.maybe(.pickup)
        shipping = c.or(.shipping, [])
        shipArrange = c.or(.shipArrange, false)
        shipFree = c.or(.shipFree, false)
        shipPer = c.maybe(.shipPer)
        shipCombine = c.amount(.shipCombine)
        shipHandling = c.amount(.shipHandling)
        shipCutoff = c.maybe(.shipCutoff)
        shipTimes = (try? c.decodeIfPresent([String].self, forKey: .shipTimes)) ?? []
        payMethods = c.or(.payMethods, [])
        payNote = c.maybe(.payNote)
    }
}

/// The parts of a listing that change as people bid, as they are now (the database's lot_live_doc(): GET /api/live,
/// /api/lots/live and /api/lots/{id}/live, and a bid's own answer).
public struct LiveState: Decodable, Sendable, Hashable {
    public var id: Int64
    public var status: String
    public var currentBid: Double
    public var bidCount: Int
    public var endsAt: String?
    public var reserveMet: Bool
    public var reserveNear: Bool
    public var hasReserve: Bool
    /// Who's in front, and who it went to, by the made-up names their bids go by on it (a member's own is LotMe.mask).
    public var leader: String?
    public var winner: String?
    public var decisionBy: String?
    public var soldPrice: Double?
    public var soldVia: String?
    public var buyNowPrice: Double?
    /// A Buy Now only listing's (migration 89): how many, and how many have sold.
    public var quantity: Int
    public var quantitySold: Int
    /// Goes up by one each time any of this changes (migrations 152 and 177): which of two copies of it is the newer.
    public var rev: Int64
    /// Its last ten bids, newest first, when they were asked for.
    public var bids: [BidRow]?

    enum CodingKeys: String, CodingKey {
        case id, status, quantity, rev, leader, winner, bids
        case currentBid = "current_bid", bidCount = "bid_count", endsAt = "ends_at", reserveMet = "reserve_met", reserveNear = "reserve_near"
        case hasReserve = "has_reserve", decisionBy = "decision_by", soldPrice = "sold_price"
        case soldVia = "sold_via", buyNowPrice = "buy_now_price", quantitySold = "quantity_sold"
    }

    public init(id: Int64 = 0, status: String, currentBid: Double = 0, bidCount: Int = 0, endsAt: String? = nil) {
        self.id = id; self.status = status; self.currentBid = currentBid; self.bidCount = bidCount; self.endsAt = endsAt
        reserveMet = false; reserveNear = false; hasReserve = false; quantity = 1; quantitySold = 0; rev = 0
    }

    /// How many can still be bought.
    public var left: Int { max(max(quantity, 1) - quantitySold, 0) }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        status = c.or(.status, "live")
        currentBid = c.amount(.currentBid) ?? 0
        bidCount = c.or(.bidCount, 0)
        endsAt = c.maybe(.endsAt)
        reserveMet = c.or(.reserveMet, false)
        reserveNear = c.or(.reserveNear, false)
        hasReserve = c.or(.hasReserve, false)
        leader = c.maybe(.leader)
        winner = c.maybe(.winner)
        decisionBy = c.maybe(.decisionBy)
        soldPrice = c.amount(.soldPrice)
        soldVia = c.maybe(.soldVia)
        buyNowPrice = c.amount(.buyNowPrice)
        quantity = c.or(.quantity, 1)
        quantitySold = c.or(.quantitySold, 0)
        rev = c.or(.rev, 0)
        bids = c.maybe(.bids)
    }

    /// What the page loaded, before anything's changed.
    public init(_ lot: CardLot, _ trade: ListingTrade) {
        id = lot.id
        status = lot.status
        currentBid = lot.currentBid ?? 0
        bidCount = lot.bidCount
        endsAt = lot.endsAt
        reserveMet = lot.reserveMet
        reserveNear = trade.reserveNear
        hasReserve = lot.hasReserve
        leader = trade.leader
        winner = trade.winner
        decisionBy = trade.decisionBy
        soldPrice = lot.soldPrice
        soldVia = trade.soldVia
        buyNowPrice = lot.buyNowPrice
        quantity = lot.quantity
        quantitySold = lot.quantitySold
        rev = lot.rev
    }
}

/// The member's own side of a listing (my_lot_state()): their maximum, whether they lead, watch or sell it, their
/// purchase once it's theirs, their last offer, and their questions.
public struct LotMe: Decodable, Sendable, Hashable {
    public struct Offer: Decodable, Sendable, Hashable {
        public var amount: Double
        public var status: String

        enum CodingKeys: String, CodingKey { case amount, status }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            amount = c.amount(.amount) ?? 0
            status = c.or(.status, "pending")
        }
    }

    public struct Question: Decodable, Sendable, Hashable {
        public var question: String
        public var answer: String?
        public var status: String

        enum CodingKeys: String, CodingKey { case question, answer, status }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            question = c.or(.question, "")
            answer = c.maybe(.answer)
            status = c.or(.status, "open")
        }
    }

    /// The most they've bid, or will: an auto-bid with more to go than they've bid in full themselves (`myAuto`, migration 154).
    public var myMax: Double?
    public var myAuto: Bool
    public var isLeader: Bool?
    /// The made-up name their own bids go by on it, so the app knows when it's them in front (migration 177).
    public var mask: String?
    public var isSeller: Bool
    public var watched: Bool
    public var remindHours: Int?
    public var favouriteSeller: Bool
    public var invoiceId: String?
    public var lastOffer: Offer?
    public var questions: [Question]
    /// What the member has bought from a Buy Now only listing (migration 89), oldest first, each purchase its own; the
    /// latest is `invoiceId`.
    public var purchases: [Purchase]

    public struct Purchase: Decodable, Sendable, Hashable {
        public var id: String
        public var quantity: Int
        public var price: Double

        enum CodingKeys: String, CodingKey { case id, quantity, price }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = c.or(.id, "")
            quantity = Int(c.amount(.quantity) ?? 1)
            price = c.amount(.price) ?? 0
        }
    }

    /// How many they've bought from it, all told.
    public var bought: Int { purchases.reduce(0) { $0 + $1.quantity } }
    /// The address they last had something sent to, to fill in Buy Now (migration 90).
    public var shipTo: ShipTo?
    /// Their other purchase from the seller combined shipping would go with (migration 92).
    public var combine: CombineWith?
    /// The business's offer to the members watching the listing, when they got it and it's still running (migration 84).
    public var watchOffer: WatchOffer?
    /// A seller's Fixed Price Offer sent to them, or whether they can ask the seller for one (migration 131).
    public var fixedOffer: FixedOfferView?
    public var fixedAsk: FixedAsk?
    /// Their side of a listing that takes offers, or that they've made one on (migration 150).
    public var priceOffer: MyPriceOffer?

    enum CodingKeys: String, CodingKey {
        case watched, questions, purchases, combine, mask
        case myMax = "my_max", myAuto = "my_auto", isLeader = "is_leader", isSeller = "is_seller", remindHours = "remind_hours", favouriteSeller = "favourite_seller"
        case invoiceId = "invoice_id", lastOffer = "last_offer", shipTo = "ship_to", watchOffer = "watch_offer"
        case fixedOffer = "fixed_offer", fixedAsk = "fixed_ask", priceOffer = "price_offer"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        myMax = c.amount(.myMax)
        myAuto = c.or(.myAuto, false)
        isLeader = c.maybe(.isLeader)
        mask = c.maybe(.mask)
        isSeller = c.or(.isSeller, false)
        watched = c.or(.watched, false)
        remindHours = c.maybe(.remindHours)
        favouriteSeller = c.or(.favouriteSeller, false)
        invoiceId = c.maybe(.invoiceId)
        lastOffer = c.maybe(.lastOffer)
        questions = c.or(.questions, [])
        purchases = c.or(.purchases, [])
        shipTo = c.maybe(.shipTo)
        combine = c.maybe(.combine)
        watchOffer = c.maybe(.watchOffer)
        fixedOffer = c.maybe(.fixedOffer)
        fixedAsk = c.maybe(.fixedAsk)
        priceOffer = c.maybe(.priceOffer)
    }
}

/// A business's offer to the members watching its asking-price listing (migration 84, the reference site's Watchlist
/// Activator), as `lot_watch_offer()` gives it to a member who got it: a lower price (`discount`) or something included
/// at the asking price (`extra`), until the end of its last day on the listing's clock. Never anyone else's.
public struct WatchOffer: Decodable, Sendable, Hashable {
    public var id: Int
    public var store: String
    public var slug: String?
    /// "discount" or "extra".
    public var kind: String
    /// A discount's price (none for an extra).
    public var price: Double?
    /// The asking price when it was sent, and as it is now (it can have come down since).
    public var was: Double
    /// Its asking price now; nil for a listing with its price on application (migration 164).
    public var asking: Double?
    /// What's included, for an extra.
    public var extra: String?
    /// Its last day on the listing's clock ("2026-12-21"), and when it ends.
    public var lastDay: String
    public var endsAt: String?
    /// The listing's state, for its clock.
    public var state: String?

    enum CodingKeys: String, CodingKey {
        case id, store, slug, kind, price, was, asking, extra, state
        case lastDay = "last_day", endsAt = "ends_at"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int(c.amount(.id) ?? 0)
        store = c.or(.store, "")
        slug = c.maybe(.slug)
        kind = c.or(.kind, "discount")
        price = c.amount(.price)
        was = c.amount(.was) ?? 0
        asking = c.amount(.asking)
        extra = c.maybe(.extra)
        lastDay = c.or(.lastDay, "")
        endsAt = c.maybe(.endsAt)
        state = c.maybe(.state)
    }
}

/// What a bid came to (place_bid()): leading or not, the price now, when it closes (later, if it was extended), and the
/// listing exactly as the bid left it.
public struct BidAnswer: Decodable, Sendable, Hashable {
    public var status: String
    public var currentBid: Double
    public var endsAt: String?
    public var extended: Bool
    /// Whether bidding has met the reserve (true without one).
    public var reserveMet: Bool
    public var live: LiveState?
    /// The name the member's own bids go by on it.
    public var mask: String?

    enum CodingKeys: String, CodingKey { case status, extended, live, mask, currentBid = "current_bid", endsAt = "ends_at", reserveMet = "reserve_met" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = c.or(.status, "")
        currentBid = c.amount(.currentBid) ?? 0
        endsAt = c.maybe(.endsAt)
        extended = c.or(.extended, false)
        reserveMet = c.or(.reserveMet, true)
        live = c.maybe(.live)
        mask = c.maybe(.mask)
    }

    public var leading: Bool { status == "leading" }
}

/// One of the member's purchases (GET /api/purchases), newest first.
public struct PurchaseItem: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var ref: String
    public var status: String
    public var price: Double
    /// What the buyer pays: the price (no buyer fees).
    public var total: Double
    public var createdAt: String?
    public var dueAt: String?
    public var buyerSaysPaidAt: String?
    public var lotId: Int64
    public var title: String
    public var backdrop: String?
    public var category: String?
    public var vehicleType: String?
    /// How many, from a Buy Now only listing (migration 89), and the price of each (one, and none, otherwise).
    public var quantity: Int
    public var unitPrice: Double?

    enum CodingKeys: String, CodingKey {
        case id, ref, status, price, total, lots, quantity
        case createdAt = "created_at", dueAt = "due_at", buyerSaysPaidAt = "buyer_says_paid_at", lotId = "lot_id", unitPrice = "unit_price"
    }

    enum LotKeys: String, CodingKey { case title, backdrop, category, vehicleType = "vehicle_type" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        ref = c.or(.ref, "")
        status = c.or(.status, "")
        price = c.amount(.price) ?? 0
        total = c.amount(.total) ?? price
        createdAt = c.maybe(.createdAt)
        dueAt = c.maybe(.dueAt)
        buyerSaysPaidAt = c.maybe(.buyerSaysPaidAt)
        lotId = c.or(.lotId, 0)
        let l = try? c.nestedContainer(keyedBy: LotKeys.self, forKey: .lots)
        title = l?.maybe(.title) ?? ""
        backdrop = l?.maybe(.backdrop)
        category = l?.maybe(.category)
        vehicleType = l?.maybe(.vehicleType)
        quantity = c.or(.quantity, 1)
        unitPrice = c.amount(.unitPrice)
    }

    /// "3 × Bosch alternator", or the title alone for one.
    public var what: String { Words.saleWhat(title, quantity) }

    /// Waiting for the buyer to pay the seller ("deposit_paid" is how a direct sale waits), paid, or cancelled.
    public var awaiting: Bool { status == "deposit_paid" }
    /// Its state on the list: a colour and words.
    public var tag: (tone: String, text: String) { Words.purchaseTag(status: status, buyerSaysPaidAt: buyerSaysPaidAt) }
}

/// Feedback one member left another after a sale.
public struct FeedbackRow: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var rating: String
    public var comment: String
    public var reply: String?
    public var createdAt: String?
    public var editedAt: String?
    public var fromRole: String?
    public var fromName: String?
    public var lotTitle: String?
    public var removedAt: String?
    public var removedReason: String?
    public var reportedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, rating, comment, reply
        case createdAt = "created_at", editedAt = "edited_at", fromRole = "from_role", fromName = "from_name", lotTitle = "lot_title"
        case removedAt = "removed_at", removedReason = "removed_reason", reportedAt = "reported_at"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        rating = c.or(.rating, "neutral")
        comment = c.or(.comment, "")
        reply = c.maybe(.reply)
        createdAt = c.maybe(.createdAt)
        editedAt = c.maybe(.editedAt)
        fromRole = c.maybe(.fromRole)
        fromName = c.maybe(.fromName)
        lotTitle = c.maybe(.lotTitle)
        removedAt = c.maybe(.removedAt)
        removedReason = c.maybe(.removedReason)
        reportedAt = c.maybe(.reportedAt)
    }
}

/// The member's side of a sale's feedback (sale_feedback()): theirs to leave until `openUntil`, and the other's.
public struct SaleFeedback: Decodable, Sendable, Hashable {
    public var role: String?
    public var openUntil: String?
    public var hasName: Bool
    public var mine: FeedbackRow?
    public var theirs: FeedbackRow?

    enum CodingKeys: String, CodingKey { case role, mine, theirs, openUntil = "open_until", hasName = "has_name" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        role = c.maybe(.role)
        openUntil = c.maybe(.openUntil)
        hasName = c.or(.hasName, false)
        mine = c.maybe(.mine)
        theirs = c.maybe(.theirs)
    }

    /// Open to leave: nothing left yet, and before it closes.
    public func open(now: Date) -> Bool { mine == nil && (Words.instant(openUntil).map { now < $0 } ?? false) }

    /// Their own feedback can still be changed (within `days` of leaving it, and not taken down).
    public func canChange(now: Date, days: Int) -> Bool {
        guard let m = mine, m.removedAt == nil, let at = Words.instant(m.createdAt) else { return false }
        return now.timeIntervalSince(at) < Double(days) * 86_400
    }
}

/// A purchase (GET /api/purchases/{id}): the record, the listing, the seller's details and account (sale_contacts()),
/// and the feedback both ways.
public struct PurchaseDetail: Decodable, Sendable, Hashable {
    public struct Record: Decodable, Sendable, Hashable {
        public var id: String
        public var ref: String
        public var lotId: Int64
        public var status: String
        public var price: Double
        public var dueAt: String?
        public var buyerSaysPaidAt: String?
        public var cancelReason: String?
        /// How many, from a Buy Now only listing (migration 89), and the price of each.
        public var quantity: Int
        public var unitPrice: Double?

        enum CodingKeys: String, CodingKey {
            case id, ref, status, price, quantity
            case lotId = "lot_id", dueAt = "due_at", buyerSaysPaidAt = "buyer_says_paid_at", cancelReason = "cancel_reason"
            case unitPrice = "unit_price"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = c.or(.id, "")
            ref = c.or(.ref, "")
            lotId = c.or(.lotId, 0)
            status = c.or(.status, "")
            price = c.amount(.price) ?? 0
            dueAt = c.maybe(.dueAt)
            buyerSaysPaidAt = c.maybe(.buyerSaysPaidAt)
            cancelReason = c.maybe(.cancelReason)
            quantity = c.or(.quantity, 1)
            unitPrice = c.amount(.unitPrice)
        }
    }

    public struct Party: Decodable, Sendable, Hashable {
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

    public struct Pay: Decodable, Sendable, Hashable {
        public var accountName: String
        public var bsb: String
        public var accountNumber: String
        public var payId: String?
        /// The day it was changed when that's since they bought it, and whether we've put back one a thief changed (migration 181).
        public var changedDay: String?
        public var putBack: Bool
        /// It's there, and it couldn't be opened (the API's vault): nobody's shown a guess.
        public var gone: Bool

        enum CodingKeys: String, CodingKey {
            case bsb, gone, accountName = "account_name", accountNumber = "account_number", payId = "payid", changedDay = "changed_day", putBack = "put_back"
        }

        /// What to say above it when it isn't the account they were first shown (accountNote(); `words`: BuyWords.purchase).
        public func note(words w: WordSet) -> String? {
            if gone { return w["gone"] }
            if putBack { return w["putBack"] }
            guard let changedDay, !changedDay.isEmpty else { return nil }
            return Words.fill(w["changed"], ["day": Words.enquiryDay(changedDay)])
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            accountName = c.or(.accountName, "")
            bsb = c.or(.bsb, "")
            accountNumber = c.or(.accountNumber, "")
            payId = c.maybe(.payId)
            changedDay = c.maybe(.changedDay)
            putBack = c.or(.putBack, false)
            gone = c.or(.gone, false)
        }
    }

    public struct Pickup: Decodable, Sendable, Hashable {
        public var address: String?
        public var notes: String?
    }

    public var purchase: Record
    public var title: String
    public var gstStatus: String?
    /// Its listing's category: nobody registers parts or gear.
    public var category: String?
    public var seller: Party?
    public var pay: Pay?
    /// The two of them arrange how it's paid (migration 150): an asking price sold by an offer, or neither a bank transfer
    /// nor PayID taken; there's no account to pay into.
    public var arrange: Bool
    public var pickup: Pickup?
    public var feedback: SaleFeedback?
    /// How they're getting it (migration 90): the way chosen, its shipping and the total to pay; where it's going; or the
    /// ways to choose from while they haven't, with the address they last used.
    public var delivery: DeliveryChoice?
    public var shipping: Double?
    public var shipNote: String?
    public var total: Double?
    public var shipTo: ShipTo?
    public var choices: [DeliveryChoice]
    public var shipToLast: ShipTo?
    /// While they're choosing: their other purchase from the seller combined shipping would go with (migration 92).
    public var combine: CombineWith?
    /// The day it's to be sent by, and once it's sent, how (migration 93); where it's up to on the seller's clock
    /// (migration 95): "sent", "due", "today" or "late".
    public var sendBy: String?
    public var sentAt: String?
    public var sentCourier: String?
    public var sentNumber: String?
    public var sendState: String?
    /// Cancelling one that isn't sent (migration 96): the first day it can be, and whether it can now; a cancelled sale's
    /// who and day, and the refund the seller owes (the day they said they'd refunded it); its dispute report, and the last
    /// moment one can be filed.
    public var cancelFrom: String?
    public var canCancel: Bool
    public var cancelledBy: String?
    public var cancelledDay: String?
    public var refundDue: Double?
    public var refundedDay: String?
    public var dispute: DisputeSummary?
    public var disputeUntil: String?
    /// The seller told us it isn't going ahead (migration 142): what they said, and the buyer's answer.
    public var problem: FellThroughView?
    /// A vehicle's background check, with its whole VIN (migration 157: sale_background()); nil for anything else.
    public var background: SaleBackground?
    /// The seller's note about the shipping reads like a known scam (migration 186).
    public var noteWarning: MessageWarning?
    /// The courier either of them has booked for it, and whether the buyer can send one ("book": migration 162).
    public var courier: CourierBooking?
    public var courierCan: String?

    enum CodingKeys: String, CodingKey { case purchase, lot, contacts, feedback, problem, background, noteWarning = "note_warning" }
    enum LotKeys: String, CodingKey { case title, category, gstStatus = "gst_status" }
    enum ContactKeys: String, CodingKey {
        case seller, pay, arrange, pickup, delivery, shipping, total, choices, combine
        case shipNote = "ship_note", shipTo = "ship_to", shipToLast = "ship_to_last"
        case sendBy = "send_by", sentAt = "sent_at", sentCourier = "sent_courier", sentNumber = "sent_number", sendState = "send_state"
        case cancelFrom = "cancel_from", canCancel = "can_cancel", cancelledBy = "cancelled_by", cancelledDay = "cancelled_day"
        case refundDue = "refund_due", refundedDay = "refunded_day", dispute, disputeUntil = "dispute_until"
        case courier, courierCan = "courier_can"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        purchase = try c.decode(Record.self, forKey: .purchase)
        let l = try? c.nestedContainer(keyedBy: LotKeys.self, forKey: .lot)
        title = l?.maybe(.title) ?? ""
        gstStatus = l?.maybe(.gstStatus)
        category = l?.maybe(.category)
        let k = try? c.nestedContainer(keyedBy: ContactKeys.self, forKey: .contacts)
        seller = k?.maybe(.seller)
        pay = k?.maybe(.pay)
        arrange = k?.maybe(.arrange) ?? false
        pickup = k?.maybe(.pickup)
        feedback = c.maybe(.feedback)
        delivery = k?.maybe(.delivery)
        shipping = k?.amount(.shipping)
        shipNote = k?.maybe(.shipNote)
        total = k?.amount(.total)
        shipTo = k?.maybe(.shipTo)
        choices = k?.maybe(.choices) ?? []
        shipToLast = k?.maybe(.shipToLast)
        combine = k?.maybe(.combine)
        sendBy = k?.maybe(.sendBy)
        sentAt = k?.maybe(.sentAt)
        sentCourier = k?.maybe(.sentCourier)
        sentNumber = k?.maybe(.sentNumber)
        sendState = k?.maybe(.sendState)
        cancelFrom = k?.maybe(.cancelFrom)
        canCancel = k?.maybe(.canCancel) ?? false
        cancelledBy = k?.maybe(.cancelledBy)
        cancelledDay = k?.maybe(.cancelledDay)
        refundDue = k?.amount(.refundDue)
        refundedDay = k?.maybe(.refundedDay)
        dispute = k?.maybe(.dispute)
        disputeUntil = k?.maybe(.disputeUntil)
        problem = c.maybe(.problem)
        background = c.maybe(.background)
        noteWarning = c.maybe(.noteWarning)
        courier = k?.maybe(.courier)
        courierCan = k?.maybe(.courierCan)
    }

    /// A dispute report can be filed while none is open, until its last moment (the reference site's 30 days).
    public func canFileDispute(now: Date = Date()) -> Bool {
        guard dispute?.open != true, let until = Words.instant(disputeUntil) else { return false }
        return until > now
    }

    /// What to pay the seller: the price and any shipping that's known.
    public var toPay: Double { total ?? purchase.price }

    /// Waiting for the buyer to pay the seller, paid, or cancelled.
    public var awaiting: Bool { purchase.status == "deposit_paid" }
    public var paid: Bool { purchase.status == "paid" }
    public var cancelled: Bool { purchase.status == "cancelled" }
    /// Who they bought it from, as the purchase names them: the business, else the seller's name.
    public var who: String { seller.map { ($0.company?.isEmpty == false ? $0.company : nil) ?? $0.name } ?? "the seller" }
}

/// A member's public page (GET /api/members/{name}): their feedback and what they're selling now.
public struct MemberProfile: Decodable, Sendable, Hashable {
    public var name: String
    public var since: String?
    public var idVerified: Bool
    public var mobileVerified: Bool
    public var suspended: Bool
    /// A business membership (migration 87): the reference site's in-trade label on the profile.
    public var business: Bool
    public var summary: FeedbackSummary
    public var feedback: [FeedbackRow]
    public var lots: [CardLot]

    enum CodingKeys: String, CodingKey {
        case name, since, suspended, business, summary, feedback, lots
        case idVerified = "id_verified", mobileVerified = "mobile_verified"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.or(.name, "")
        since = c.maybe(.since)
        idVerified = c.or(.idVerified, false)
        mobileVerified = c.or(.mobileVerified, false)
        suspended = c.or(.suspended, false)
        business = c.or(.business, false)
        summary = c.or(.summary, FeedbackSummary())
        feedback = c.or(.feedback, [])
        lots = c.or(.lots, [])
    }
}

/// Whether a seller is one of the member's favourites (and whether it's them).
public struct FavouriteState: Decodable, Sendable, Hashable {
    public var on: Bool
    public var isSelf: Bool

    enum CodingKeys: String, CodingKey { case on, isSelf = "self" }

    public init(on: Bool = false, isSelf: Bool = false) { self.on = on; self.isSelf = isSelf }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, false)
        isSelf = c.or(.isSelf, false)
    }
}

/// A card top-up started for the app's card sheet: the top-up, and the payment's secret for Stripe's sheet.
public struct CardTopup: Decodable, Sendable {
    public var topup: Topup
    public var clientSecret: String?
    /// Paid already (test mode, without Stripe).
    public var paid: Bool

    enum CodingKeys: String, CodingKey { case topup, clientSecret, paid }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        topup = try c.decode(Topup.self, forKey: .topup)
        clientSecret = c.maybe(.clientSecret)
        paid = c.or(.paid, false)
    }

    /// The payment's id from its secret ("pi_123_secret_abc" -> "pi_123"), to confirm it once the sheet's done.
    public var intentId: String? {
        guard let s = clientSecret, let r = s.range(of: "_secret_") else { return nil }
        return String(s[..<r.lowerBound])
    }
}

extension TyrebiterAPI {
    // ---- a listing's bidding

    /// The listing's changing parts, from the edge (no token, so it's shared).
    /// Their side of a listing, asked for until it comes: a bid on it was never answered, and it says whether it's in. Nil once
    /// they've left, or it's been long enough.
    public func sideWhenItComes(_ lotId: Int64, waits: [Double] = [1, 2, 4, 8, 15, 30], times: Int = 30) async -> LotMe? {
        for i in 0..<times {
            if Task.isCancelled { return nil }
            if let mine = try? await lotState(lotId) { return mine }
            try? await Task.sleep(nanoseconds: UInt64((waits.isEmpty ? 30 : waits[min(i, waits.count - 1)]) * 1_000_000_000))
        }
        return nil
    }

    public func live(_ lotId: Int64) async throws -> LiveState { try decode(LiveState.self, try await get("/api/lots/\(lotId)/live", once: true)) }

    /// The latest bids, made-up names only.
    public func history(_ lotId: Int64) async throws -> [BidRow] { try decode([BidRow].self, try await get("/api/lots/\(lotId)/history", once: true)) }

    /// The member's own side of a listing (nothing when signed out).
    public func lotState(_ lotId: Int64) async throws -> LotMe? {
        struct Answer: Decodable { var state: LotMe? }
        return try decode(Answer.self, try await call("GET", "/api/lots/\(lotId)/me")).state
    }

    /// A bid in whole dollars, all of which goes in, or an auto-bid: the most they'd pay (migration 154). A 409 means the
    /// Terms have changed since the member accepted them.
    public func bid(_ lotId: Int64, max: Double, auto: Bool) async throws -> BidAnswer {
        try decode(BidAnswer.self, try await call("POST", "/api/bid", body: ["lotId": .number(Double(lotId)), "max": .number(max), "auto": .bool(auto)]))
    }

    /// Takes the member's bid off: the listing as that leaves it (the price is worked out as if they'd never bid).
    @discardableResult
    public func withdrawBid(_ lotId: Int64) async throws -> LiveState? {
        struct Answer: Decodable { var live: LiveState? }
        return try decode(Answer.self, try await call("DELETE", "/api/bid", body: ["lotId": .number(Double(lotId))])).live
    }

    /// Buy Now: the auction ends and it's theirs; from a Buy Now only listing (migration 89), as many as they choose; and
    /// how they'll get it (migration 90: DeliveryDraft.body()). The purchase's id.
    public func buyNow(_ lotId: Int64, quantity: Int = 1, delivery: [String: JSON] = [:]) async throws -> String {
        struct Answer: Decodable { var invoiceId: String? }
        var o: [String: JSON] = ["lotId": .number(Double(lotId)), "quantity": .number(Double(quantity))]
        for (k, v) in delivery { o[k] = v }
        let body = JSON.object(o)
        guard let id = try decode(Answer.self, try await call("POST", "/api/buy-now", body: body)).invoiceId else {
            throw APIFailure(status: 200, message: APIFailure.fallback)
        }
        return id
    }

    /// An offer, once a listing closes below its reserve and the seller declines the highest bid.
    public func offer(_ lotId: Int64, amount: Double) async throws {
        _ = try await call("POST", "/api/offer", body: ["lotId": .number(Double(lotId)), "amount": .number(amount)])
    }

    /// The member accepts the current Terms (they've changed since they last did).
    public func acceptTerms() async throws { _ = try await call("POST", "/api/terms/accept", body: [:]) }

    /// A question for the seller: the answer shows on the listing for everyone.
    public func ask(_ lotId: Int64, question: String) async throws {
        _ = try await call("POST", "/api/questions", body: ["lotId": .number(Double(lotId)), "question": .string(question)])
    }

    /// An asking-price listing's seller's number (migration 64), to a signed-in member: "0477 000 013" and the number to ring.
    public func sellerPhone(_ lotId: Int64) async throws -> (phone: String, tel: String) {
        struct Answer: Decodable { var phone: String?; var tel: String? }
        let a = try decode(Answer.self, try await call("GET", "/api/lots/\(lotId)/phone"))
        guard let phone = a.phone, !phone.isEmpty else { throw APIFailure(status: 200, message: APIFailure.fallback) }
        return (phone, a.tel ?? "")
    }

    /// "Email the seller" (migration 64): the message, the member's name and email go to the seller, who replies direct.
    /// Since migration 79 it can ask a business for a viewing at a day and time it offers, or offer a trade-in, with the
    /// member's checked mobile and a copy to them if they choose; whether the listing went on their watchlist comes back.
    @discardableResult
    public func emailSeller(_ lotId: Int64, message: String, kind: String = "general", viewing: (day: String, time: String)? = nil,
                            trade: TradeIn? = nil, phone: Bool = false, copy: Bool = false) async throws -> EnquirySent {
        var body: [String: JSON] = ["message": .string(message), "kind": .string(kind), "phone": .bool(phone), "copy": .bool(copy)]
        if let viewing { body["viewing"] = .object(["day": .string(viewing.day), "time": .string(viewing.time)]) }
        if let trade {
            body["trade"] = .object(["year": .string(trade.year), "make": .string(trade.make), "model": .string(trade.model), "km": .string(trade.km), "rego": .string(trade.rego)])
        }
        return try decode(EnquirySent.self, try await call("POST", "/api/lots/\(lotId)/enquiry", body: .object(body)))
    }

    /// A concern about a listing, for our team.
    public func report(_ lotId: Int64, kind: String, details: String) async throws {
        _ = try await call("POST", "/api/reports", body: ["lotId": .number(Double(lotId)), "type": .string(kind), "details": .string(details)])
    }

    /// Whether a seller is one of the member's favourites (nothing when the API doesn't know them).
    public func favouriteState(_ name: String) async throws -> FavouriteState? {
        struct Answer: Decodable { var state: FavouriteState? }
        return try decode(Answer.self, try await call("GET", "/api/favourites?name=\(Self.enc(name))")).state
    }

    // ---- purchases and feedback

    public func purchases() async throws -> [PurchaseItem] { try decode([PurchaseItem].self, try await call("GET", "/api/purchases")) }

    public func purchase(_ id: String) async throws -> PurchaseDetail {
        try decode(PurchaseDetail.self, try await call("GET", "/api/purchases/\(Self.enc(id))"))
    }

    /// The buyer has paid the seller: the seller is asked to check their account and confirm it.
    public func saidPaid(_ invoiceId: String) async throws { _ = try await call("POST", "/api/purchase", body: ["invoiceId": .string(invoiceId)]) }

    /// Feedback for the other person after a sale (or changed, within 30 days).
    public func leaveFeedback(_ invoiceId: String, rating: String, comment: String) async throws {
        _ = try await call("POST", "/api/feedback", body: ["invoiceId": .string(invoiceId), "rating": .string(rating), "comment": .string(comment)])
    }

    /// One reply to feedback about the member.
    public func replyFeedback(_ id: Int64, reply: String) async throws {
        _ = try await call("POST", "/api/feedback", body: ["id": .number(Double(id)), "reply": .string(reply)])
    }

    /// Feedback about the member that breaks the rules, for our team.
    public func reportFeedback(_ id: Int64, report: String) async throws {
        _ = try await call("POST", "/api/feedback", body: ["id": .number(Double(id)), "report": .string(report)])
    }

    // ---- members

    /// A member's public page (their feedback a page at a time: 20 to a page).
    public func member(_ name: String, page: Int = 1) async throws -> MemberProfile {
        try decode(MemberProfile.self, try await get("/api/members/\(Self.enc(name).replacingOccurrences(of: "+", with: "%20"))\(page > 1 ? "?page=\(page)" : "")"))
    }

    // ---- a card top-up in the app

    /// A card top-up for Stripe's card sheet: the payment's secret (or paid already, in test mode).
    public func cardTopUp(amount: Double) async throws -> CardTopup {
        try decode(CardTopup.self, try await call("POST", "/api/balance", body: ["op": "topup", "amount": .number(amount), "method": "card", "sheet": true]))
    }

    /// The card sheet's done: the top-up is recorded once Stripe says it's paid (the webhook records it too).
    public func confirmCardTopUp(_ intentId: String) async throws -> Bool {
        struct Answer: Decodable { var ok: Bool? }
        return try decode(Answer.self, try await call("POST", "/api/balance", body: ["op": "confirm-intent", "intentId": .string(intentId)])).ok ?? false
    }
}

/// What would be traded in, as the member types it (the API checks it: enquiry_trade_clean()).
public struct TradeIn: Sendable, Hashable {
    public var year: String
    public var make: String
    public var model: String
    public var km: String
    public var rego: String

    public init(year: String = "", make: String = "", model: String = "", km: String = "", rego: String = "") {
        self.year = year; self.make = make; self.model = model; self.km = km; self.rego = rego
    }

    /// What's missing before it's sent (tradeProblem()): the year, then the make and model; nil when it can go.
    public func problem(_ words: WordSet) -> String? {
        let y = year.trimmingCharacters(in: .whitespaces)
        if y.count != 4 || !y.allSatisfy({ $0.isASCII && $0.isNumber }) { return words["tradeYear"] }
        if make.trimmingCharacters(in: .whitespaces).isEmpty || model.trimmingCharacters(in: .whitespaces).isEmpty { return words["tradeMakeModel"] }
        return nil
    }
}

/// The answer to an email to a seller: sent, and whether it went on the member's watchlist.
public struct EnquirySent: Decodable, Sendable, Hashable {
    public var ok: Bool
    public var watched: Bool

    enum CodingKeys: String, CodingKey { case ok, watched }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = c.or(.ok, true)
        watched = c.or(.watched, false)
    }
}
