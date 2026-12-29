import Foundation

/// A listing as the API sends it for a card (the same JSON the website and the Android app read).
public struct CardLot: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String
    public var status: String
    public var category: String?
    public var suburb: String?
    public var state: String?
    public var postcode: String?
    public var backdrop: String?
    public var vehicleType: String?
    public var currentBid: Double?
    public var startPrice: Double?
    public var buyNowPrice: Double?
    public var bidCount: Int
    public var endsAt: String?
    public var hasReserve: Bool
    public var reserveMet: Bool
    public var coverUrl: String?
    public var soldPrice: Double?
    public var year: Int?
    public var make: String?
    public var model: String?
    public var odometer: Int64?
    public var hours: Int64?
    public var transmission: String?
    public var fuel: String?
    public var engineCc: Int?
    public var lams: Bool?
    public var berths: Int?
    public var lengthM: Double?
    public var gvmKg: Int?
    public var kind: String?
    public var condition: String?
    public var subtitle: String?
    public var cardSubtitle: Bool
    /// What its seller paid for: its package ("premium"), or a dealer's boost that lifts it (migration 165).
    public var plan: String?
    public var boosted: Bool
    /// Its seller paid for it to come before others in the default order, so its card says "Featured" (cardLook()).
    public var featured: Bool { plan == "premium" || boosted }
    public var highlighted: Bool
    public var registration: String?
    /// An asking price (migration 64): "classified", with its price, "or near offer", whether the seller shows their
    /// mobile, and when it went up (nobody bids on it).
    public var method: String?
    public var askingPrice: Double?
    /// How it shows (migration 164): "plus_gst", or "poa" for one that's on application; `askingView(_:)` says it.
    public var priceType: String?
    public var nearOffer: Bool
    public var showPhone: Bool
    public var startsAt: String?
    /// When it went live, for what's new on a saved search (migration 153).
    public var publishedAt: String?
    /// Whether its seller lets buyers make an offer (migration 150), and who's selling ("private" or "business").
    public var takesOffers: Bool
    public var sellerType: String?
    /// A store's sale (migration 67): the price it came down from and when the sale ends (both, or neither).
    public var wasPrice: Double?
    public var saleEndsAt: String?
    /// Whether it shows a 360° spin (migration 88): the 360° tag on its card.
    public var spin: Bool
    /// Buy Now only, one or several the same (migration 89): how many, and how many have sold (one, none otherwise).
    public var quantity: Int
    public var quantitySold: Int
    /// Free shipping Australia-wide (migration 90): the tag on its card, as the reference site's search shows it.
    public var shipFree: Bool
    /// Its pick-up and shipping, for a part's card (migration 94: Words.cardShipping(), the reference site's "$9.99 shipping
    /// nationwide" and "Expected delivery in 3-5 business days"): each cost with where it delivers to, shipping priced
    /// after the sale, and a template's handling time and delivery times (migration 93).
    public var pickup: String?
    public var shipping: [ShipOption]
    public var shipArrange: Bool
    public var shipHandling: Double?
    public var shipTimes: [String?]
    /// Its business's store while it's on show: its name and logo, under the listing on its card, as the reference site's dealer
    /// logo appears under a dealer's vehicles on its search cards (nil otherwise).
    public var store: CardStore?
    /// On a search near a place (migration 123), how far it is in whole kilometres: after where it is on its card.
    public var distance: Double?
    /// Goes up by one each time the listing changes (migration 152), so an older copy of it is never shown over a newer one.
    public var rev: Int64

    enum CodingKeys: String, CodingKey {
        case id, title, status, category, suburb, state, postcode, backdrop, year, make, model, odometer, hours, transmission, fuel
        case lams, berths, kind, condition, subtitle, boosted, highlighted, registration, method
        case plan = "package"
        case askingPrice = "asking_price", priceType = "price_type", nearOffer = "near_offer", showPhone = "show_phone", startsAt = "starts_at", publishedAt = "published_at"
        case takesOffers = "takes_offers", sellerType = "seller_type"
        case wasPrice = "was_price", saleEndsAt = "sale_ends_at"
        case vehicleType = "vehicle_type", currentBid = "current_bid", startPrice = "start_price", buyNowPrice = "buy_now_price"
        case bidCount = "bid_count", endsAt = "ends_at", hasReserve = "has_reserve", reserveMet = "reserve_met"
        case coverUrl = "cover_url", soldPrice = "sold_price", engineCc = "engine_cc", lengthM = "length_m", gvmKg = "gvm_kg"
        case cardSubtitle = "card_subtitle", spin, quantity, quantitySold = "quantity_sold", shipFree = "ship_free"
        case pickup, shipping, shipArrange = "ship_arrange", shipHandling = "ship_handling", shipTimes = "ship_times"
        case store, distance, rev
    }

    public init(id: Int64, title: String, status: String, category: String? = nil) {
        self.id = id; self.title = title; self.status = status; self.category = category
        bidCount = 0; hasReserve = false; reserveMet = false; cardSubtitle = false; boosted = false; highlighted = false
        nearOffer = false; showPhone = true; takesOffers = false; spin = false; quantity = 1; quantitySold = 0; shipFree = false
        shipping = []; shipArrange = false; shipTimes = []; rev = 0
    }

    // Every field but the id, title and status may be missing or null: a missing one takes its default.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        title = try c.decode(String.self, forKey: .title)
        status = try c.decode(String.self, forKey: .status)
        category = try c.decodeIfPresent(String.self, forKey: .category)
        suburb = try c.decodeIfPresent(String.self, forKey: .suburb)
        state = try c.decodeIfPresent(String.self, forKey: .state)
        postcode = c.maybe(.postcode)
        backdrop = try c.decodeIfPresent(String.self, forKey: .backdrop)
        vehicleType = try c.decodeIfPresent(String.self, forKey: .vehicleType)
        currentBid = try c.decodeIfPresent(Double.self, forKey: .currentBid)
        startPrice = try c.decodeIfPresent(Double.self, forKey: .startPrice)
        buyNowPrice = try c.decodeIfPresent(Double.self, forKey: .buyNowPrice)
        bidCount = try c.decodeIfPresent(Int.self, forKey: .bidCount) ?? 0
        endsAt = try c.decodeIfPresent(String.self, forKey: .endsAt)
        hasReserve = try c.decodeIfPresent(Bool.self, forKey: .hasReserve) ?? false
        reserveMet = try c.decodeIfPresent(Bool.self, forKey: .reserveMet) ?? false
        coverUrl = try c.decodeIfPresent(String.self, forKey: .coverUrl)
        soldPrice = try c.decodeIfPresent(Double.self, forKey: .soldPrice)
        year = try c.decodeIfPresent(Int.self, forKey: .year)
        make = try c.decodeIfPresent(String.self, forKey: .make)
        model = try c.decodeIfPresent(String.self, forKey: .model)
        odometer = try c.decodeIfPresent(Int64.self, forKey: .odometer)
        hours = try c.decodeIfPresent(Int64.self, forKey: .hours)
        transmission = try c.decodeIfPresent(String.self, forKey: .transmission)
        fuel = try c.decodeIfPresent(String.self, forKey: .fuel)
        engineCc = try c.decodeIfPresent(Int.self, forKey: .engineCc)
        lams = try c.decodeIfPresent(Bool.self, forKey: .lams)
        berths = try c.decodeIfPresent(Int.self, forKey: .berths)
        lengthM = try c.decodeIfPresent(Double.self, forKey: .lengthM)
        gvmKg = try c.decodeIfPresent(Int.self, forKey: .gvmKg)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        condition = try c.decodeIfPresent(String.self, forKey: .condition)
        subtitle = try c.decodeIfPresent(String.self, forKey: .subtitle)
        cardSubtitle = try c.decodeIfPresent(Bool.self, forKey: .cardSubtitle) ?? false
        plan = c.maybe(.plan)
        boosted = try c.decodeIfPresent(Bool.self, forKey: .boosted) ?? false
        highlighted = try c.decodeIfPresent(Bool.self, forKey: .highlighted) ?? false
        registration = try c.decodeIfPresent(String.self, forKey: .registration)
        method = try c.decodeIfPresent(String.self, forKey: .method)
        askingPrice = try c.decodeIfPresent(Double.self, forKey: .askingPrice)
        priceType = c.maybe(.priceType)
        nearOffer = try c.decodeIfPresent(Bool.self, forKey: .nearOffer) ?? false
        showPhone = try c.decodeIfPresent(Bool.self, forKey: .showPhone) ?? true
        startsAt = try c.decodeIfPresent(String.self, forKey: .startsAt)
        publishedAt = c.maybe(.publishedAt)
        takesOffers = c.or(.takesOffers, false)
        sellerType = c.maybe(.sellerType)
        wasPrice = try c.decodeIfPresent(Double.self, forKey: .wasPrice)
        saleEndsAt = try c.decodeIfPresent(String.self, forKey: .saleEndsAt)
        spin = (try? c.decodeIfPresent(Bool.self, forKey: .spin)) ?? false
        quantity = (try? c.decodeIfPresent(Int.self, forKey: .quantity)) ?? 1
        quantitySold = (try? c.decodeIfPresent(Int.self, forKey: .quantitySold)) ?? 0
        shipFree = (try? c.decodeIfPresent(Bool.self, forKey: .shipFree)) ?? false
        pickup = c.maybe(.pickup)
        shipping = c.or(.shipping, [])
        shipArrange = c.or(.shipArrange, false)
        shipHandling = c.amount(.shipHandling)
        shipTimes = c.or(.shipTimes, [])
        store = try? c.decodeIfPresent(CardStore.self, forKey: .store)
        distance = c.amount(.distance)
        rev = c.or(.rev, 0)
    }

    /// Sold with an asking price (migration 64): contacted, not bid on.
    public var isAsking: Bool { method == "classified" }
    /// Buy Now only (migration 89): bought at its price, as many as are left; never bid on.
    public var isBuyOnly: Bool { method == "buynow" }
    /// How many can still be bought (leftOf()).
    public var left: Int { max(max(quantity, 1) - quantitySold, 0) }

    /// On a store's sale now (migration 67): "Was $10,000", "10% off" (from 5%) and "Sale ends Saturday 3 January".
    public func sale(now: Date) -> Words.Sale? {
        status == "live" ? Words.saleLines(method: method, price: askingPrice, was: wasPrice, endsAt: saleEndsAt, plusGst: priceType == "plus_gst", now: now) : nil
    }

    /// What it's at now: the asking price in full (0 for one on application); else the current bid, or the starting price
    /// before anyone bids.
    public var price: Double {
        if isBuyOnly { return buyNowPrice ?? startPrice ?? 0 }
        return isAsking ? askingPrice ?? startPrice ?? 0 : max(currentBid ?? 0, startPrice ?? 0)
    }

    public var reserveLabel: String? {
        guard status == "live", !isAsking, !isBuyOnly else { return nil }
        if !hasReserve { return "No reserve" }
        return reserveMet ? "Reserve met" : nil
    }

    /// Buy Now while it's live and the bidding hasn't passed it.
    public var buyNow: Double? {
        guard status == "live", !isAsking, !isBuyOnly, let b = buyNowPrice, (currentBid ?? 0) < b else { return nil }
        return b
    }

    /// "Current bid · 3 bids", "Starting price" or "Sold for", as the website's cards say it.
    public var priceLabel: String {
        // Buy Now only (migration 89): its price, how many are left while it's listed, and "Sold out" once they've all sold
        if isBuyOnly {
            if status == "sold" && left == 0 { return "Sold out" }
            return status == "live" && quantity > 1 ? "Buy Now · \(Words.availableLine(left))" : "Buy Now"
        }
        // an auction sold by an offer (migration 150): how, never for how much
        if soldByOffer { return "Offer accepted" }
        if status == "sold" { return "Sold for" }
        if bidCount > 0 { return "Current bid · \(bidCount) bid\(bidCount == 1 ? "" : "s")" }
        return "Starting price"
    }

    public var shownPrice: Double? { status == "sold" && !isAsking && !isBuyOnly ? soldPrice : price }
    /// An auction its seller sold by accepting an offer: what it sold for stays between them and the buyer.
    public var soldByOffer: Bool { status == "sold" && !isAsking && !isBuyOnly && (soldPrice ?? 0) <= 0 }
    public var place: String { [suburb, state].compactMap { $0 }.joined(separator: " ") }
}

/// A business's store on a listing's card: its name, and its logo's address when it has one.
public struct CardStore: Decodable, Sendable, Hashable {
    public var name: String
    public var logoURL: String?

    enum CodingKeys: String, CodingKey { case name, logoURL = "logo_url" }

    public init(name: String, logoURL: String? = nil) {
        self.name = name; self.logoURL = logoURL
    }
}

/// The home screen's data: GET /api/home.
public struct Home: Decodable, Sendable {
    public var ending: [CardLot]
    public var fresh: [CardLot]
    public var promoted: [CardLot]
    public var cats: [String: Int]
    public var total: Int

    enum CodingKeys: String, CodingKey { case ending, fresh, promoted, cats, total }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ending = try c.decodeIfPresent([CardLot].self, forKey: .ending) ?? []
        fresh = try c.decodeIfPresent([CardLot].self, forKey: .fresh) ?? []
        promoted = try c.decodeIfPresent([CardLot].self, forKey: .promoted) ?? []
        cats = try c.decodeIfPresent([String: Int].self, forKey: .cats) ?? [:]
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? 0
    }
}

/// One page of search results: GET /api/lots/search.
public struct SearchPage: Decodable, Sendable {
    public var lots: [CardLot]
    public var hasMore: Bool
    public var page: Int
    /// The search as the API read it (cleaned), the counts beside every filter, its heading ("Toyota HiLux") and the
    /// filters chosen as chips ([key, words]), the way the website shows them.
    public var filters: [String: String] = [:]
    public var facets: Facets?
    public var heading: String?
    public var chips: [FilterOption] = []

    enum CodingKeys: String, CodingKey { case lots, hasMore, page, filters, facets, heading, chips }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lots = try c.decodeIfPresent([CardLot].self, forKey: .lots) ?? []
        hasMore = try c.decodeIfPresent(Bool.self, forKey: .hasMore) ?? false
        page = try c.decodeIfPresent(Int.self, forKey: .page) ?? 1
        let raw: [String: JSON] = c.or(.filters, [:])
        filters = raw.compactMapValues { v in v.isNull ? nil : v.jsString }.filter { !$0.value.isEmpty }
        facets = c.maybe(.facets)
        heading = c.maybe(.heading)
        let pairs: [[String]] = c.or(.chips, [])
        chips = pairs.compactMap { $0.count == 2 ? FilterOption(value: $0[0], label: $0[1]) : nil }
    }
}

public struct Photo: Decodable, Sendable, Hashable {
    public var id: String
    public var url: String?
    public var credit: String?
}

public struct FeedbackSummary: Decodable, Sendable, Hashable {
    public var total: Int
    public var positive: Int
    public var neutral: Int
    public var negative: Int
    public var percent: Double?

    public init(total: Int = 0, positive: Int = 0, neutral: Int = 0, negative: Int = 0, percent: Double? = nil) {
        self.total = total; self.positive = positive; self.neutral = neutral; self.negative = negative; self.percent = percent
    }

    enum CodingKeys: String, CodingKey { case total, positive, neutral, negative, percent }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        total = try c.decodeIfPresent(Int.self, forKey: .total) ?? 0
        positive = try c.decodeIfPresent(Int.self, forKey: .positive) ?? 0
        neutral = try c.decodeIfPresent(Int.self, forKey: .neutral) ?? 0
        negative = try c.decodeIfPresent(Int.self, forKey: .negative) ?? 0
        percent = try c.decodeIfPresent(Double.self, forKey: .percent)
    }
}

/// About the seller: their member name and feedback (never who or where they are).
public struct SellerCard: Decodable, Sendable, Hashable {
    public var name: String?
    public var since: String?
    public var business: Bool
    public var idVerified: Bool
    public var summary: FeedbackSummary
    /// The seller's store, when they sell through one (its page is on the website).
    public var store: SellerStore?

    enum CodingKeys: String, CodingKey { case name, since, business, summary, store, idVerified = "id_verified" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        since = try c.decodeIfPresent(String.self, forKey: .since)
        business = try c.decodeIfPresent(Bool.self, forKey: .business) ?? false
        idVerified = try c.decodeIfPresent(Bool.self, forKey: .idVerified) ?? false
        summary = try c.decodeIfPresent(FeedbackSummary.self, forKey: .summary) ?? FeedbackSummary()
        store = c.maybe(.store)
    }
}

/// A store as a listing names its seller's: its name and page, its colour and logo, a dealer's licence, and its enquiry forms
/// on an asking-price listing (migration 79). With an Enhanced, Premium or Ultimate dealer package its listings carry its
/// branding (migration 85, the reference site's branded listing page): its store page's tagline, words (450 characters at most),
/// banner, website, place and opening hours, its own banners in place of the website's ad spot, and how many it has live.
public struct SellerStore: Decodable, Sendable, Hashable {
    public var slug: String
    public var name: String
    public var colour: String?
    public var licence: String?
    public var forms: EnquiryForms?
    public var logoURL: String?
    public var branded: Bool
    public var tagline: String?
    public var about: String?
    public var bannerURL: String?
    public var website: String?
    public var suburb: String?
    public var state: String?
    /// Each open day's opening and closing ("mon": ["08:30", "17:30"]), on its own state's clock; a day not there is closed.
    public var hours: [String: [String]]
    public var promos: [StorePage.Promo]
    /// How many listings it has live.
    public var listings: Int
    /// Its standard text, at the end of every one of its listings' descriptions (migration 86).
    public var standardText: String?
    /// What else it offers, while it's branded (migration 107; the reference site's Dealer Services), as it keeps them.
    public var services: [DealerService]
    /// Live chat on a live listing while it's on (migration 137): its greeting, and whether anyone on its team is answering now.
    public var chat: StoreChat?
    /// Where it is on the map (migration 166), once the business has put its pin there: the pin with the address it's for,
    /// and the pictures. Any store on show, whatever its package.
    public var pin: StorePin?
    public var map: StoreMap?

    enum CodingKeys: String, CodingKey {
        case slug, name, colour, licence, forms, branded, tagline, about, website, suburb, state, hours, promos, listings, services, chat, pin, map
        case logoURL = "logo_url", bannerURL = "banner_url", standardText = "standard_text"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = c.or(.slug, "")
        name = c.or(.name, "")
        colour = c.maybe(.colour)
        licence = c.maybe(.licence)
        forms = c.maybe(.forms)
        logoURL = c.maybe(.logoURL)
        branded = c.or(.branded, false)
        tagline = c.maybe(.tagline)
        about = c.maybe(.about)
        bannerURL = c.maybe(.bannerURL)
        website = c.maybe(.website)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
        hours = ((try? c.decodeIfPresent([String: [String]?].self, forKey: .hours)) ?? nil)?.compactMapValues { $0 }.filter { $0.value.count == 2 } ?? [:]
        promos = c.or(.promos, [])
        listings = c.or(.listings, 0)
        standardText = c.maybe(.standardText)
        services = c.or(.services, [])
        chat = c.maybe(.chat)
        pin = c.maybe(.pin)
        map = c.maybe(.map)
    }

    /// Where it is: "Wacol, QLD".
    public var place: String { [suburb, state].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ") }
}

/// A business's enquiry forms beside its listing (lot_seller_card()'s store.forms, migration 79): whether it takes viewing
/// requests and what its form says, whether it takes trade-ins, its clock's state, and the days and times it offers.
public struct EnquiryForms: Decodable, Sendable, Hashable {
    public var viewing: Bool
    public var note: String?
    public var tradeIn: Bool
    public var state: String?
    public var days: [EnquiryDay]

    enum CodingKeys: String, CodingKey { case viewing, note, state, days, tradeIn = "trade_in" }

    public init(viewing: Bool = false, note: String? = nil, tradeIn: Bool = false, state: String? = nil, days: [EnquiryDay] = []) {
        self.viewing = viewing; self.note = note; self.tradeIn = tradeIn; self.state = state; self.days = days
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        viewing = c.or(.viewing, false)
        note = c.maybe(.note)
        tradeIn = c.or(.tradeIn, false)
        state = c.maybe(.state)
        days = c.or(.days, [])
    }
}

/// A day a business offers viewings ("2027-01-02") and its times ("09:30").
public struct EnquiryDay: Decodable, Sendable, Hashable {
    public var day: String
    public var times: [String]

    public init(day: String, times: [String]) { self.day = day; self.times = times }
}

/// The facts a listing page shows beyond its card.
public struct ListingFacts: Decodable, Sendable, Hashable {
    public var take: String?
    public var colour: String?
    public var body: String?
    public var engine: String?
    /// A vehicle's variant, or the size of motorbike gear (migration 155).
    public var variant: String?
    public var pickup: String?
    public var payMethods: [String]
    public var payNote: String?
    /// How many people have looked at it (one a visitor a day), for "Seller located in … · 40 views".
    public var views: Int
    /// A registered vehicle's number plate, its state and until when, as its seller gave them; and its VIN.
    public var regoPlate: String?
    public var regoState: String?
    public var regoExpiry: String?
    public var vin: String?

    enum CodingKeys: String, CodingKey {
        case take, colour, body, engine, variant, pickup, payMethods = "pay_methods", payNote = "pay_note", views, vin
        case regoPlate = "rego_plate", regoState = "rego_state", regoExpiry = "rego_expiry"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        take = try c.decodeIfPresent(String.self, forKey: .take)
        colour = try c.decodeIfPresent(String.self, forKey: .colour)
        body = try c.decodeIfPresent(String.self, forKey: .body)
        engine = try c.decodeIfPresent(String.self, forKey: .engine)
        variant = try c.decodeIfPresent(String.self, forKey: .variant)
        pickup = try c.decodeIfPresent(String.self, forKey: .pickup)
        payMethods = try c.decodeIfPresent([String].self, forKey: .payMethods) ?? []
        payNote = try c.decodeIfPresent(String.self, forKey: .payNote)
        views = (try? c.decodeIfPresent(Int.self, forKey: .views)) ?? 0
        regoPlate = c.maybe(.regoPlate)
        regoState = c.maybe(.regoState)
        regoExpiry = c.maybe(.regoExpiry)
        vin = c.maybe(.vin)
    }
}

/// A listing: GET /api/lots/{id}. The listing object carries the card's fields and the page's facts.
public struct Listing: Sendable {
    public var lot: CardLot
    public var facts: ListingFacts
    public var photos: [Photo]
    public var seller: SellerCard?
    public var similar: [CardLot]
    public var watchers: Int
    /// The seller's other live listings while they have a store on show (migration 85: the reference site's dealer's other listings).
    public var more: [CardLot] = []
    /// What bidding and buying need beyond the card (who leads, the seller's kind, delivery and payment).
    public var trade = ListingTrade()
    /// The latest bids, made-up names only.
    public var history: [BidRow] = []
    /// The questions the seller has answered.
    public var questions: [AnsweredQuestion] = []
    /// The listing that replaced this one, once the seller listed it again.
    public var relist: Int64?
    /// While it's for sale: what it'd cost a week on finance at the lowest advertised rate (none when no lender fits).
    public var finance: FinanceEstimate?
    /// Its 360° spin, while it shows one (migration 88): second in its photos.
    public var spin: ListingSpin?
    /// The ways a buyer can get it, in the listing's order (migration 90: lot_delivery_choices()).
    public var delivery: [DeliveryChoice] = []
    /// Its YouTube video's id (migration 124): after the spin in its photos, opened on YouTube.
    public var video: String?
    /// A vehicle's background check (migration 157: lot_background()); nil while there's nothing to say.
    public var background: Background?
    /// A car's safety and fuel ratings (migration 158: lot_ratings()); nil for anything else.
    public var ratings: CarRatings?
    /// Before you buy (migration 160): what its vehicle history report costs, while one can be bought (lot_report()), and
    /// whether there's a company that would look it over where it is.
    public var report: Double?
    public var inspect = false
    /// Its business's special offer and finance offer (migration 163); nil while it shows neither.
    public var offers: DealerOffers?
}
