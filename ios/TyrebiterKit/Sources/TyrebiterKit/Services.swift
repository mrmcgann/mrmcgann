import Foundation

// What a member buys on its own (migration 159; register section 113; src/lib/services.ts): another background check for
// one of their listings, a courier (migration 162: Couriers.swift), or a vehicle history report (bought on the website:
// BeforeYouBuy.swift). Paid from their Tyrebiter
// balance, on a business's monthly account, with a saved card, or a new one in Stripe's own sheet, and given back in full
// when what was bought can't be done. The words are shared.json's words.services; the rules are held to the website's by
// tests/fixtures/words/app.json's serviceWays cases.

/// One that's been bought (service_doc()): its reference, what for, what it cost, how it was paid ("balance", "account" or
/// "card"), and whether that's been given back.
public struct ServiceSale: Decodable, Sendable, Hashable {
    public var id: Int64
    public var ref: String
    /// "check", "report", "courier" or "courier_extra".
    public var kind: String
    public var name: String
    public var what: String
    public var lot: Int64?
    public var amount: Double
    public var gst: Double
    public var status: String
    public var at: String?
    public var how: String?

    enum CodingKeys: String, CodingKey { case id, ref, kind, name, what, lot, amount, gst, status, at, how }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        ref = c.or(.ref, "")
        kind = c.or(.kind, "")
        name = c.or(.name, "")
        what = c.or(.what, "")
        lot = c.maybe(.lot)
        amount = c.amount(.amount) ?? 0
        gst = c.amount(.gst) ?? 0
        status = c.or(.status, "")
        at = c.maybe(.at)
        how = c.maybe(.how)
    }

    public var refunded: Bool { status == "refunded" }
}

/// What a member can pay with (GET /api/services): their balance and how far below nothing AutoPay lets a fee take it, their
/// business's monthly account, their saved cards, and whether card payments are on.
public struct ServiceWays: Decodable, Sendable {
    public var balance: Double
    /// How far below nothing the balance can go (0 while AutoPay is off).
    public var room: Double
    public var account: PlanAccount?
    /// The ones in date, the one used last first.
    public var cards: [SavedCard]
    public var ready: Bool

    enum CodingKeys: String, CodingKey { case balance, autopay, account, cards, ready }
    private struct AutoPay: Decodable {
        var on: Bool?
        var room: Double?
    }

    public init(balance: Double = 0, room: Double = 0, account: PlanAccount? = nil, cards: [SavedCard] = [], ready: Bool = false) {
        self.balance = balance; self.room = room; self.account = account; self.cards = CardLines.payable(cards); self.ready = ready
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        balance = c.amount(.balance) ?? 0
        let auto: AutoPay? = c.maybe(.autopay)
        room = auto?.on == true ? max(auto?.room ?? 0, 0) : 0
        account = c.maybe(.account)
        cards = CardLines.payable(c.or(.cards, []))
        ready = c.or(.ready, false)
    }

    /// What the balance can pay.
    public var spendable: Double { balance + room }

    /// Whether a way can pay what it costs (serviceCan()).
    public func can(_ due: Double, _ way: PlanPay) -> Bool {
        switch way {
        case .account: account.map { !$0.hold && $0.room.map { $0 >= due } ?? true } ?? false
        case .balance: spendable >= due
        case .saved, .newCard: ready
        }
    }

    /// The way that's chosen: theirs while it can pay, else a business's account, the balance, then a card: the one they
    /// used last, or a new one (serviceWay()).
    public func way(_ due: Double, picked: PlanPay?) -> PlanPay {
        if let picked, can(due, picked) { return picked }
        if can(due, .account) { return .account }
        if can(due, .balance) { return .balance }
        return cards.first.map { .saved(card: $0.id) } ?? .newCard
    }

    /// Every way there is, in the order they're offered: the account and the balance, then their cards and a new one while
    /// cards can be taken here (`byCard`).
    public func all(byCard: Bool) -> [PlanPay] {
        (account == nil ? [] : [.account]) + [.balance] + (ready && byCard ? cards.map { .saved(card: $0.id) } + [.newCard] : [])
    }
}

/// Paying for one's words (shared.json's words.services).
public struct ServicePayWords: Decodable, Sendable, Hashable {
    private var words: WordSet

    public init(from decoder: Decoder) throws { words = try WordSet(from: decoder) }

    public subscript(_ key: String) -> String { words[key] }

    /// The button: "Pay $6.60", or "Put $6.60 on my account" (serviceGo()).
    public func go(_ due: Double, _ way: PlanPay) -> String { Words.fill(words[way == .account ? "goAccount" : "go"], ["amount": Words.moneyAuto(due)]) }
    public func fromBalance(_ balance: Double) -> String { Words.fill(words["fromBalance"], ["balance": Words.moneyAuto(balance)]) }
    /// Nothing they have can pay it.
    public func short(_ balance: Double) -> String { Words.fill(words["short"], ["balance": Words.moneyAuto(balance)]) }
    /// "Tax invoice VS-00012"
    public func invoice(_ ref: String) -> String { Words.fill(words["invoice"], ["ref": ref]) }
}

/// What buying one did (POST /api/services): paid for, and what came of it (their listing's check as its seller sees it);
/// or, by card, the payment for Stripe's sheet (`clientSecret`), or a saved card's that the bank wants to check first
/// (`authenticate`), each then `confirmService()`; or the bank's still taking it (`processing`, and what to say).
public struct ServiceBought: Decodable, Sendable {
    public var ok: Bool
    public var paid: Bool
    public var sale: ServiceSale?
    public var background: SellerBackground?
    /// The courier it booked (migration 162), being booked or booked by now.
    public var courier: CourierBooking?
    public var clientSecret: String?
    public var intentId: String?
    public var authenticate: Bool
    public var processing: Bool
    public var said: String?

    enum CodingKeys: String, CodingKey { case ok, paid, sale, background, courier, clientSecret, intentId, authenticate, processing, said }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = c.or(.ok, false)
        paid = c.or(.paid, false)
        sale = c.maybe(.sale)
        background = c.maybe(.background)
        courier = c.maybe(.courier)
        clientSecret = c.maybe(.clientSecret)
        intentId = c.maybe(.intentId)
        authenticate = c.or(.authenticate, false)
        processing = c.or(.processing, false)
        said = c.maybe(.said)
    }
}

extension TyrebiterAPI {
    /// What they can pay with now.
    public func serviceWays() async throws -> ServiceWays { try JSONDecoder().decode(ServiceWays.self, from: try await call("GET", "/api/services")) }

    /// Buys another background check for one of their listings, the way they chose.
    public func buyCheck(_ lotId: Int64, how: PlanPay) async throws -> ServiceBought { try await buy(["kind": "check", "lotId": .number(Double(lotId))], how: how) }

    /// Buys one, paid for the way they chose.
    func buy(_ what: [String: JSON], how: PlanPay) async throws -> ServiceBought {
        var body = what
        switch how {
        case .balance: body["method"] = "balance"
        case .account: body["method"] = "account"
        case let .saved(card): (body["method"], body["card"], body["app"]) = ("card", .number(Double(card)), true)
        case .newCard: (body["method"], body["app"]) = ("card", true)
        }
        return try JSONDecoder().decode(ServiceBought.self, from: try await call("POST", "/api/services", body: .object(body)))
    }

    /// A card payment Stripe says is done: recorded (once: its own message records it too), and what it bought. A payment
    /// the API gave straight back is refused with the code "given_back".
    public func confirmService(_ intentId: String) async throws -> ServiceBought {
        try JSONDecoder().decode(ServiceBought.self, from: try await call("POST", "/api/services/confirm", body: ["intentId": .string(intentId)]))
    }
}
