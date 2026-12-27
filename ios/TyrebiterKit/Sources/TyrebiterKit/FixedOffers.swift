import Foundation

// Fixed Price Offers, the reference site's way (migration 131): within 45 days of an auction or a Buy Now listing closing without
// selling, its seller sends one offer, at a price they choose, to the members who bid on it or watched it, for 1, 3 or 7
// days; whoever accepts first buys it, as Buy Now does. The words are shared.json's ("buy" → "fixedOffer" and "mine" →
// "fixedOffer"), their blanks filled once each as src/lib/fixedOffers.ts fills them (held by app.json's cases).

/// A seller's Fixed Price Offer sent to the member, as `fixed_offer_mine()` gives it (on /api/lots/{id}/me as
/// `fixed_offer`, and on the watchlist): never anyone else's.
public struct FixedOfferView: Codable, Sendable, Hashable {
    public var price: Double
    /// How many are left of it, and how many it offered (one, unless it's a Buy Now listing's).
    public var left: Int
    public var quantity: Int
    public var buyOnly: Bool
    public var endsAt: String
    /// open, sold, withdrawn or ended; and theirs: sent, accepted or declined.
    public var status: String
    public var mine: String
    public var bought: Int?
    public var invoiceId: String?
    /// The listing's state (its clock) and the seller's member name.
    public var state: String?
    public var seller: String?

    /// It can still be accepted.
    public var isOpen: Bool { status == "open" && mine == "sent" }

    enum CodingKeys: String, CodingKey {
        case price, left, quantity, status, mine, bought, state, seller
        case buyOnly = "buy_only", endsAt = "ends_at", invoiceId = "invoice_id"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        price = c.amount(.price) ?? 0
        left = c.or(.left, 1)
        quantity = c.or(.quantity, 1)
        buyOnly = c.or(.buyOnly, false)
        endsAt = c.or(.endsAt, "")
        status = c.or(.status, "open")
        mine = c.or(.mine, "sent")
        bought = c.maybe(.bought)
        invoiceId = c.maybe(.invoiceId)
        state = c.maybe(.state)
        seller = c.maybe(.seller)
    }
}

/// Whether the member can ask the seller for one (`fixed_offer_ask_state()`, on /api/lots/{id}/me as `fixed_ask`).
public struct FixedAsk: Codable, Sendable, Hashable {
    public var can: Bool
    public var asked: Bool

    public init(can: Bool, asked: Bool) { self.can = can; self.asked = asked }
}

/// The seller's offer as they see it (`fixed_offer_doc()`): how it's going, never who it went to.
public struct FixedOfferDoc: Codable, Sendable, Hashable {
    public var id: Int
    public var price: Double
    public var quantity: Int
    public var sold: Int
    public var days: Int
    public var sentTo: Int
    public var endsAt: String
    public var status: String
    public var accepted: Int
    public var declined: Int

    enum CodingKeys: String, CodingKey {
        case id, price, quantity, sold, days, status, accepted, declined
        case sentTo = "sent_to", endsAt = "ends_at"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        price = c.amount(.price) ?? 0
        quantity = c.or(.quantity, 1)
        sold = c.or(.sold, 0)
        days = c.or(.days, 3)
        sentTo = c.or(.sentTo, 0)
        endsAt = c.or(.endsAt, "")
        status = c.or(.status, "open")
        accepted = c.or(.accepted, 0)
        declined = c.or(.declined, 0)
    }
}

/// My listings' short of it for a closed listing (`fixed_offer_brief()`).
public struct FixedOfferBrief: Decodable, Sendable, Hashable {
    public var can: Bool
    public var reach: Int?
    public var asks: Int
    public var offer: FixedOfferDoc?

    enum CodingKeys: String, CodingKey { case can, reach, asks, offer }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        can = c.or(.can, false)
        reach = c.maybe(.reach)
        asks = c.or(.asks, 0)
        offer = c.maybe(.offer)
    }

    /// Worth showing: one can go to someone, someone asked, or one's been sent.
    public var shown: Bool { offer != nil || (can && ((reach ?? 0) > 0 || asks > 0)) }
}

/// What sending one needs (GET /api/seller/fixed-offer: `fixed_offer_view()`).
public struct FixedOfferSendView: Decodable, Sendable, Hashable {
    public struct Bidder: Decodable, Sendable, Hashable {
        /// The made-up name the listing's bid history shows them by.
        public var key: String
        public var top: Double
        public var highest: Bool

        enum CodingKeys: String, CodingKey { case key, top, highest }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = c.or(.key, "")
            top = c.amount(.top) ?? 0
            highest = c.or(.highest, false)
        }
    }

    public var can: Bool
    public var problem: String?
    public var until: String
    public var left: Int
    public var state: String?
    public var bidders: [Bidder]
    public var watchers: Int
    public var asks: Int
    /// What the price starts at: the highest bid, else the Buy Now price, else the start.
    public var suggested: Double?

    enum CodingKeys: String, CodingKey { case can, problem, until, left, state, bidders, watchers, asks, prices }
    enum PriceKeys: String, CodingKey { case highestBid = "highest_bid", buyNow = "buy_now", start }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        can = c.or(.can, false)
        problem = c.maybe(.problem)
        until = c.or(.until, "")
        left = c.or(.left, 1)
        state = c.maybe(.state)
        bidders = c.or(.bidders, [])
        watchers = c.or(.watchers, 0)
        asks = c.or(.asks, 0)
        let p = try? c.nestedContainer(keyedBy: PriceKeys.self, forKey: .prices)
        suggested = p?.amount(.highestBid) ?? p?.amount(.buyNow) ?? p?.amount(.start)
    }
}

/// What the members would get, and how many (checking it first).
public struct FixedOfferCheck: Decodable, Sendable, Hashable {
    public var to: Int
    public var title: String
    public var body: String
}

/// The member's offer in lines (`fixedOfferLines()`).
public struct FixedOfferLines: Sendable, Hashable {
    public var line: String
    public var until: String
    public var note: String
    public var done: String?
    public var open: Bool

    public init(line: String, until: String, note: String, done: String?, open: Bool) {
        self.line = line; self.until = until; self.note = note; self.done = done; self.open = open
    }
}

/// The seller's offer in lines (`fixedOfferSentLines()`).
public struct FixedSentLines: Sendable, Hashable {
    public var sent: String
    public var progress: String

    public init(sent: String, progress: String) { self.sent = sent; self.progress = progress }
}

public enum FixedOffers {
    /// How long members have to accept it (fixed_offer_limits()).
    public static let days = [1, 3, 7]

    /// When it ends, as the listing's close is said: "Fri 18th Dec, 7:00pm Brisbane time" (fixedOfferWhen()).
    public static func when(_ iso: String, zone: Zone) -> String {
        let line = Words.closesLine(iso, zone: zone)
        return line.hasPrefix("Closes: ") ? String(line.dropFirst("Closes: ".count)) : line
    }

    /// The member's offer: what it is, until when, how it works, and where it's up to (`words`: BuyWords.fixedOffer).
    public static func lines(_ o: FixedOfferView, zone: Zone, words w: WordSet) -> FixedOfferLines {
        let seller = (o.seller ?? "").isEmpty ? w["theSeller"] : o.seller!
        let line = o.buyOnly ? Words.fill(w["lineEach"], ["seller": seller, "price": Words.money(o.price), "left": "\(o.left)"])
            : Words.fill(w["line"], ["seller": seller, "price": Words.money(o.price)])
        let done: String? = o.mine == "accepted" ? w["accepted"]
            : o.mine == "declined" && o.status == "open" ? w["declined"]
            : o.status == "sold" ? w["sold"] : o.status == "withdrawn" ? w["withdrawn"] : o.status == "ended" ? w["ended"]
            : o.mine == "declined" ? w["declined"] : nil
        return FixedOfferLines(line: line, until: Words.fill(w["until"], ["when": when(o.endsAt, zone: zone)]),
                               note: "\(o.buyOnly && o.quantity > 1 ? w["several"] : w["first"]) \(w["pay"])", done: done, open: o.isOpen)
    }

    /// The watchlist's line for an offer still open to the member, or nothing.
    public static func watchLine(_ o: FixedOfferView?, zone: Zone, words w: WordSet) -> String? {
        guard let o, o.isOpen else { return nil }
        return Words.fill(w["watchLine"], ["price": Words.money(o.price), "when": when(o.endsAt, zone: zone)])
    }

    /// The seller's offer: who it went to, at what and until when; how it's going (`words`: MineWords.fixedOffer).
    public static func sentLines(_ o: FixedOfferDoc, zone: Zone, buyOnly: Bool, words w: WordSet) -> FixedSentLines {
        let v = ["n": "\(o.sentTo)", "price": Words.money(o.price), "quantity": "\(o.quantity)", "when": when(o.endsAt, zone: zone)]
        let sent = Words.fill(buyOnly ? (o.sentTo == 1 ? w["sentEachOne"] : w["sentEachMany"]) : (o.sentTo == 1 ? w["sentOne"] : w["sentMany"]), v)
        let answers = o.accepted > 0 || o.declined > 0
            ? [o.accepted > 0 ? Words.fill(w["accepted"], ["n": "\(o.accepted)"]) : nil, o.declined > 0 ? Words.fill(w["declined"], ["n": "\(o.declined)"]) : nil]
                .compactMap { $0 }.joined(separator: ", ") + "."
            : w["progressNone"]
        let some = Words.fill(w["soldSome"], ["sold": "\(o.sold)", "quantity": "\(o.quantity)"])
        let progress = o.status == "sold" ? (buyOnly && o.quantity > 1 ? some : w["soldOne"])
            : [buyOnly && o.sold > 0 ? some : nil, o.status == "withdrawn" ? w["withdrawn"] : o.status == "ended" ? w["ended"] : nil, answers]
                .compactMap { $0 }.joined(separator: " ")
        return FixedSentLines(sent: sent, progress: progress)
    }

    /// "1 day", "3 days"
    public static func dayLabel(_ n: Int, words w: WordSet) -> String { n == 1 ? w["dayOne"] : Words.fill(w["dayMany"], ["n": "\(n)"]) }

    /// A price as the seller types it: whole dollars, $1 to $10,000,000 (fixedPriceProblem()).
    public static func priceProblem(_ text: String) -> String? {
        let digits = text.filter { !"$, ".contains($0) }
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty, let n = Double(digits), n == n.rounded(), n >= 1, n <= 10_000_000 else {
            return "Give your price in whole dollars, from $1."
        }
        return nil
    }
}

extension TyrebiterAPI {
    /// What sending one needs, for the seller's own closed listing.
    public func fixedOffer(_ lotId: Int64) async throws -> FixedOfferSendView {
        try decode(FixedOfferSendView.self, try await call("GET", "/api/seller/fixed-offer?lotId=\(lotId)"))
    }

    private func fixedBody(_ lotId: Int64, op: String, price: Double, days: Int, quantity: Int, bidders: [String], watchers: Bool) -> JSON {
        .object(["lotId": .number(Double(lotId)), "op": .string(op), "price": .number(price), "days": .number(Double(days)), "quantity": .number(Double(quantity)),
                 "bidders": .array(bidders.map { .string($0) }), "watchers": .bool(watchers)])
    }

    /// Checks it: exactly what the members would get, and how many, changing nothing.
    public func checkFixedOffer(_ lotId: Int64, price: Double, days: Int, quantity: Int, bidders: [String], watchers: Bool) async throws -> FixedOfferCheck {
        try decode(FixedOfferCheck.self, try await call("POST", "/api/seller/fixed-offer",
                                                        body: fixedBody(lotId, op: "check", price: price, days: days, quantity: quantity, bidders: bidders, watchers: watchers)))
    }

    /// Sends it.
    public func sendFixedOffer(_ lotId: Int64, price: Double, days: Int, quantity: Int, bidders: [String], watchers: Bool) async throws {
        _ = try await call("POST", "/api/seller/fixed-offer", body: fixedBody(lotId, op: "send", price: price, days: days, quantity: quantity, bidders: bidders, watchers: watchers))
    }

    /// Withdraws it, until someone accepts it.
    public func withdrawFixedOffer(_ lotId: Int64) async throws {
        _ = try await call("POST", "/api/seller/fixed-offer", body: ["lotId": .number(Double(lotId)), "op": "withdraw"])
    }

    /// Accepts the offer sent to the member: a purchase (how many, and how they'll get it: DeliveryDraft.body()). The
    /// purchase's id.
    public func acceptFixedOffer(_ lotId: Int64, quantity: Int = 1, delivery: [String: JSON] = [:]) async throws -> String? {
        struct Answer: Decodable { var invoice_id: String? }
        var o: [String: JSON] = ["lotId": .number(Double(lotId)), "op": "accept", "quantity": .number(Double(quantity))]
        for (k, v) in delivery { o[k] = v }
        return try decode(Answer.self, try await call("POST", "/api/fixed-offer", body: .object(o))).invoice_id
    }

    /// Says no thanks.
    public func declineFixedOffer(_ lotId: Int64) async throws {
        _ = try await call("POST", "/api/fixed-offer", body: ["lotId": .number(Double(lotId)), "op": "decline"])
    }

    /// Asks the seller for one (they're told someone asked, never who).
    public func askFixedOffer(_ lotId: Int64) async throws {
        _ = try await call("POST", "/api/fixed-offer", body: ["lotId": .number(Double(lotId)), "op": "ask"])
    }
}
