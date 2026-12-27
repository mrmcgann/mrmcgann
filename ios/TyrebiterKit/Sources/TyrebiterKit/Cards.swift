import Foundation

/// Saved cards (migration 132; src/lib/savedCards.ts), the way the reference site keeps a member's Payment methods: a credit or
/// debit card saved in Stripe's own card sheet, then Tyrebiter's own fees paid with it in a tap (a top-up), Face ID,
/// Touch ID or the phone's own lock asked first, as the reference site's app asks. Stripe keeps the card: the API gives only its
/// brand, last four digits and expiry, never Stripe's ids or its code for the card.
public struct SavedCard: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    /// Stripe's word for it ("visa", "mastercard", "amex", "eftpos_au").
    public var brand: String
    public var last4: String
    /// "Visa ending 4242" (saved_card_name()).
    public var name: String
    public var expMonth: Int
    public var expYear: Int
    /// "credit", "debit", "prepaid", or nil when Stripe didn't say.
    public var funding: String?
    public var addedAt: String?
    public var usedAt: String?
    /// "ok", "expiring" (within 30 days of the day it stops working) or "expired", on Brisbane's day (saved_card_state()).
    public var state: String

    enum CodingKeys: String, CodingKey {
        case id, brand, last4, name, funding, state
        case expMonth = "exp_month", expYear = "exp_year", addedAt = "added_at", usedAt = "used_at"
    }

    public init(id: Int64, brand: String, last4: String, name: String, expMonth: Int, expYear: Int, funding: String? = nil,
                addedAt: String? = nil, usedAt: String? = nil, state: String = "ok") {
        self.id = id
        self.brand = brand
        self.last4 = last4
        self.name = name
        self.expMonth = expMonth
        self.expYear = expYear
        self.funding = funding
        self.addedAt = addedAt
        self.usedAt = usedAt
        self.state = state
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int64.self, forKey: .id)
        brand = c.or(.brand, "")
        last4 = c.or(.last4, "")
        expMonth = c.or(.expMonth, 1)
        expYear = c.or(.expYear, 2000)
        name = c.maybe(.name) ?? CardLines.name(brand: brand, last4: last4, brands: [:])
        funding = c.maybe(.funding)
        addedAt = c.maybe(.addedAt)
        usedAt = c.maybe(.usedAt)
        state = c.or(.state, "ok")
    }

    /// Expired: it can't pay anything now.
    public var expired: Bool { state == "expired" }
}

/// GET /api/cards: the member's saved cards (the one used last first), how many they can save, and whether one can be
/// added now (cards set up with Stripe, or test mode).
public struct SavedCards: Decodable, Sendable, Equatable {
    public var max: Int
    public var adding: Bool
    public var cards: [SavedCard]
    /// The card Autobiller charges, while it's on (migration 133): removing it turns Autobiller off.
    public var autobiller: Int64?

    enum CodingKeys: String, CodingKey { case max, adding, cards, autobiller }

    public init(max: Int = 5, adding: Bool = true, cards: [SavedCard] = [], autobiller: Int64? = nil) {
        self.max = max
        self.adding = adding
        self.cards = cards
        self.autobiller = autobiller
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        max = c.or(.max, 5)
        adding = c.or(.adding, false)
        cards = c.or(.cards, [])
        autobiller = c.maybe(.autobiller)
    }

    /// The cards something can be paid with: those in date, the one used last first (payableCards()).
    public var payable: [SavedCard] { CardLines.payable(cards) }
    /// They've saved as many as they can.
    public var full: Bool { cards.count >= max }
}

/// Saving a card in the app: Stripe's card sheet with this setup's secret, then `cardAdded(setupIntent:)`; or, in test
/// mode without Stripe, a test card saved at once (`added`, `card`).
public struct CardSetup: Decodable, Sendable {
    public var clientSecret: String?
    public var setupIntent: String?
    public var added: Bool
    public var card: SavedCard?

    enum CodingKeys: String, CodingKey { case clientSecret, setupIntent, added, card }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        clientSecret = c.maybe(.clientSecret)
        setupIntent = c.maybe(.setupIntent)
        added = c.or(.added, false)
        card = c.maybe(.card)
    }
}

/// A top-up paid with a saved card: paid at once; or the bank wants to check it's them (3D Secure), done in Stripe's
/// own screen with the payment's secret, then `confirmCardTopUp(intentId)`; or the bank's still processing it.
public struct SavedCardTopup: Decodable, Sendable {
    public var topup: Topup?
    public var paid: Bool
    public var clientSecret: String?
    public var intentId: String?
    /// The bank wants to check it's them first.
    public var authenticate: Bool
    public var processing: Bool
    /// What to tell them while it's processing.
    public var said: String?

    enum CodingKeys: String, CodingKey { case topup, paid, clientSecret, intentId, authenticate, processing, said }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        topup = c.maybe(.topup)
        paid = c.or(.paid, false)
        clientSecret = c.maybe(.clientSecret)
        intentId = c.maybe(.intentId)
        authenticate = c.or(.authenticate, false)
        processing = c.or(.processing, false)
        said = c.maybe(.said)
    }
}

/// Saved cards' words (shared.json's words.cards = SAVED_CARD_LIMITS, CARD_BRANDS, SAVED_CARDS_PAGE and PAY_CARD).
public struct CardsWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// Each brand's name ("amex": "American Express").
    public var brands: [String: String]
    /// The Saved cards screen's words, by key ("removeAsk").
    public var page: [String: String]
    /// Paying with one: the choice of card, the phone's own check, the bank's.
    public var pay: [String: String]

    /// How many can be saved, and how many days before it stops working a card is "expiring".
    public struct Limits: Decodable, Sendable, Hashable {
        public var max: Int
        public var soonDays: Int
    }

    /// One of the screen's words, its blanks filled ("{card}").
    public func word(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(page[key] ?? "", blanks) }
    /// One of paying's words, its blanks filled ("{amount}", "{card}").
    public func payWord(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(pay[key] ?? "", blanks) }
    /// "Expires 12/2027", "Expires soon (01/2027)", "Expired 01/2026" (cardLine()).
    public func line(_ c: SavedCard) -> String { CardLines.line(month: c.expMonth, year: c.expYear, state: c.state, page: page) }
    /// "Credit", "Debit", "Prepaid", or "" (cardFunding()).
    public func funding(_ c: SavedCard) -> String { CardLines.fundingLabel(c.funding, page: page) }
}

/// Saved cards' sums and sentences, word for word with src/lib/savedCards.ts (tests/fixtures/words/app.json's "cards").
public enum CardLines {
    /// "Visa ending 4242" (cardName()): "Card" for a brand Stripe names that we don't.
    public static func name(brand: String?, last4: String?, brands: [String: String]) -> String {
        let key = (brand ?? "").lowercased()
        return "\(brands[key] ?? Self.knownBrands[key] ?? "Card") ending \(last4 ?? "")"
    }

    /// The brands' names when the shared words aren't to hand (saved_card_name()).
    static let knownBrands = ["visa": "Visa", "mastercard": "Mastercard", "amex": "American Express", "diners": "Diners Club",
                              "discover": "Discover", "jcb": "JCB", "unionpay": "UnionPay", "eftpos_au": "eftpos"]

    /// "12/2027" (cardExpiry()).
    public static func expiry(month: Int, year: Int) -> String { String(format: "%02d/%d", month, year) }

    /// The day it stops working, "YYYY-MM-DD": the first day after its expiry month (cardEnds()).
    public static func ends(month: Int, year: Int) -> String {
        let y = month == 12 ? year + 1 : year, m = month == 12 ? 1 : month + 1
        return String(format: "%d-%02d-01", y, m)
    }

    /// On a day ("YYYY-MM-DD"): expired from the day after its month, "expiring" within `soonDays` of then (cardState()).
    public static func state(month: Int, year: Int, today: String, soonDays: Int = 30) -> String {
        guard let end = day(ends(month: month, year: year)), let now = day(String(today.prefix(10))) else { return "ok" }
        let days = Int((end - now) / 86_400)
        if days <= 0 { return "expired" }
        return days <= soonDays ? "expiring" : "ok"
    }

    private static func day(_ s: String) -> TimeInterval? {
        let p = s.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        var c = DateComponents()
        (c.year, c.month, c.day) = (p[0], p[1], p[2])
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        return cal.date(from: c)?.timeIntervalSince1970
    }

    /// "Expires 12/2027", "Expires soon (01/2027)" or "Expired 01/2026" (cardLine()).
    public static func line(month: Int, year: Int, state: String, page: [String: String]) -> String {
        let key = state == "expired" ? "expired" : state == "expiring" ? "soon" : "expires"
        return Words.fill(page[key] ?? "", ["exp": expiry(month: month, year: year)])
    }

    /// "Credit", "Debit", "Prepaid", or "" (cardFunding()).
    public static func fundingLabel(_ funding: String?, page: [String: String]) -> String {
        guard let f = funding, ["credit", "debit", "prepaid"].contains(f) else { return "" }
        return page[f] ?? ""
    }

    /// The cards something can be paid with: those in date, in the API's order (payableCards()).
    public static func payable(_ cards: [SavedCard]) -> [SavedCard] { cards.filter { !$0.expired } }
}

extension TyrebiterAPI {
    /// The member's saved cards, the one used last first.
    public func savedCards() async throws -> SavedCards {
        try decode(SavedCards.self, try await call("GET", "/api/cards"))
    }

    /// Start saving a card in Stripe's card sheet (or, in test mode without Stripe, a test card saved at once).
    public func addCardSheet() async throws -> CardSetup {
        try decode(CardSetup.self, try await call("POST", "/api/cards", body: ["op": "add", "app": true]))
    }

    /// Stripe's card sheet saved it: kept now (Stripe's message keeps it too, once). The card as it's kept.
    public func cardAdded(setupIntent: String) async throws -> SavedCard? {
        struct Answer: Decodable { var card: SavedCard? }
        return try decode(Answer.self, try await call("POST", "/api/cards", body: ["op": "added", "setupIntent": .string(setupIntent)])).card
    }

    /// One of their cards taken off Stripe, then off their account.
    public func removeCard(id: Int64) async throws {
        _ = try await call("POST", "/api/cards", body: ["op": "remove", "id": .number(Double(id))])
    }

    /// A top-up paid with a saved card, once the phone's own check has passed.
    public func savedCardTopUp(amount: Double, card: Int64) async throws -> SavedCardTopup {
        try decode(SavedCardTopup.self, try await call("POST", "/api/balance",
                                                         body: ["op": "topup", "amount": .number(amount), "method": "card", "card": .number(Double(card)), "app": true]))
    }
}
