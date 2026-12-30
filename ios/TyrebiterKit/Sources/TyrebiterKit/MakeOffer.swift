import Foundation

// Make an offer, with counter-offers, the reference site's way (migration 150): a private seller lets buyers offer less than the
// price on a listing that's still open. The seller accepts it, declines it or sends one counter-offer back; each runs 24
// hours, or until the listing closes. Accepting is a sale, and what it sold for stays between the two of them. The words
// are shared.json's ("buy" → "makeOffer" and "mine" → "offers"), their blanks filled as src/lib/makeOffer.ts fills them,
// held by app.json's cases. The rules are the database's.

/// An offer, as the database gives it to its buyer or its seller (`price_offer_doc()`).
public struct PriceOffer: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int
    /// Which of theirs on this listing it is (they can make seven).
    public var n: Int
    /// How much, for each.
    public var amount: Double
    public var quantity: Int
    /// How they'd get it, chosen as they offered, and its shipping.
    public var delivery: DeliveryChoice?
    public var shipping: Double?
    public var sentAt: String
    public var endsAt: String
    /// open, countered, accepted, declined, withdrawn, ended or closed (with why).
    public var status: String
    public var why: String?
    /// The seller's counter-offer, for each, and until when it can be answered.
    public var counter: Double?
    public var counterEndsAt: String?
    /// The purchase it became.
    public var invoiceId: String?
    /// For its seller: who it's from by their member name (nil without one) and their feedback, no more.
    public var from: String?
    public var feedback: FeedbackSummary?

    enum CodingKeys: String, CodingKey {
        case id, n, amount, quantity, delivery, shipping, status, why, counter, from, feedback
        case sentAt = "sent_at", endsAt = "ends_at", counterEndsAt = "counter_ends_at", invoiceId = "invoice_id"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int(c.amount(.id) ?? 0)
        n = Int(c.amount(.n) ?? 1)
        amount = c.amount(.amount) ?? 0
        quantity = Int(c.amount(.quantity) ?? 1)
        delivery = c.maybe(.delivery)
        shipping = c.amount(.shipping)
        sentAt = c.or(.sentAt, "")
        endsAt = c.or(.endsAt, "")
        status = c.or(.status, "open")
        why = c.maybe(.why)
        counter = c.amount(.counter)
        counterEndsAt = c.maybe(.counterEndsAt)
        invoiceId = c.maybe(.invoiceId)
        from = c.maybe(.from)
        feedback = c.maybe(.feedback)
    }

    /// It's still with one of them: the seller has it, or a counter-offer is with the buyer.
    public var waiting: Bool { status == "open" || status == "countered" }
}

/// The member's side of a listing that takes offers (`price_offer_mine()`, on /api/lots/{id}/me as `price_offer`):
/// whether they can make one now, what it has to be between, how many they've left, and their latest.
public struct MyPriceOffer: Decodable, Sendable, Hashable {
    public var can: Bool
    /// Why it can't take one now, in the database's words (nil: it can).
    public var problem: String?
    public var min: Double
    public var max: Double?
    /// How many can be offered for (what's left of a Buy Now only listing; one for anything else).
    public var stock: Int
    public var used: Int
    public var left: Int
    public var offer: PriceOffer?
    /// The purchase a counter-offer just accepted became.
    public var invoiceId: String?

    enum CodingKeys: String, CodingKey { case can, problem, min, max, stock, used, left, offer, invoiceId = "invoice_id" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        can = c.or(.can, false)
        problem = c.maybe(.problem)
        min = c.amount(.min) ?? 1
        max = c.amount(.max)
        stock = Int(c.amount(.stock) ?? 1)
        used = Int(c.amount(.used) ?? 0)
        left = Int(c.amount(.left) ?? 0)
        offer = c.maybe(.offer)
        invoiceId = c.maybe(.invoiceId)
    }
}

/// The seller's side of a listing (`price_offers_for()`, on GET /api/seller/listings as `price_offers`): whether it takes
/// offers, the ones waiting (the soonest to run out first) and the earlier ones.
public struct ListingOffers: Decodable, Sendable, Hashable {
    public var on: Bool
    /// It's open, so it can be turned on or off.
    public var can: Bool
    public var problem: String?
    /// The most a counter-offer can be (nil: any amount).
    public var max: Double?
    public var open: [PriceOffer]
    public var earlier: [PriceOffer]

    enum CodingKeys: String, CodingKey { case on, can, problem, max, open, earlier }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, false)
        can = c.or(.can, false)
        problem = c.maybe(.problem)
        max = c.amount(.max)
        open = c.or(.open, [])
        earlier = c.or(.earlier, [])
    }
}

/// Where the member's latest offer is up to, in lines (`myOfferLines()`).
public struct MyOfferLines: Sendable, Hashable {
    public enum Act: String, Sendable { case takeBack, answer }
    public var title: String
    public var line: String
    public var until: String?
    /// What they can do about it: take it back, or answer a counter-offer.
    public var act: Act?
    public var again: String?

    public init(title: String, line: String, until: String? = nil, act: Act? = nil, again: String? = nil) {
        self.title = title; self.line = line; self.until = until; self.act = act; self.again = again
    }
}

/// An offer in its seller's list, in lines (`sellerOfferLines()`).
public struct SellerOfferLines: Sendable, Hashable {
    public var who: String
    public var feedback: String
    public var price: String
    public var how: String
    public var until: String

    public init(who: String, feedback: String, price: String, how: String, until: String) {
        self.who = who; self.feedback = feedback; self.price = price; self.how = how; self.until = until
    }
}

/// One of a seller's offers still to answer, for My listings' box (`offersToAnswer()`).
public struct OfferToAnswer: Sendable, Hashable, Identifiable {
    public var lot: Int64
    public var title: String
    public var line: String
    public var offer: PriceOffer
    public var id: Int { offer.id }
}

public enum MakeOffer {
    /// price_offer_limits(): how long each runs, how many a buyer can make on a listing, and the highest.
    public static let hours = 24
    public static let most = 7
    public static let priceMax = 10_000_000.0

    /// "$250", or for several "$60 for 2 ($30 each)" (offerMoney()).
    public static func money(_ amount: Double, _ quantity: Int = 1) -> String {
        quantity > 1 ? "\(Words.money(amount * Double(quantity))) for \(quantity) (\(Words.money(amount)) each)" : Words.money(amount)
    }

    /// What an offer on a listing has to be between (offerRange()): a dollar more than the bidding, up to the asking price,
    /// or under the Buy Now price while it can be bought at it. No most: any amount.
    public static func range(_ l: CardLot) -> (min: Double, max: Double?) {
        let bid = l.currentBid ?? 0, buy = l.buyNowPrice ?? 0
        let min = l.method == "auction" && l.bidCount > 0 ? bid + 1 : 1
        let max: Double? = l.method == "classified" ? l.askingPrice ?? 0 : l.method == "buynow" ? buy - 1 : buy > 0 && bid < buy ? buy - 1 : nil
        return (min, max)
    }

    /// Whether a listing takes offers now, from what anyone can see of it (takesOffers()).
    public static func takes(_ l: CardLot, now: Date) -> Bool {
        guard l.takesOffers, l.sellerType == "private", l.status == "live" else { return false }
        guard let ends = Words.instant(l.endsAt), ends > now else { return false }
        if let starts = Words.instant(l.startsAt), starts > now { return false }
        if l.method == "auction" && l.hasReserve && l.reserveMet { return false }
        if l.method == "buynow" && Swift.max(l.quantity, 1) - l.quantitySold < 1 { return false }
        let r = range(l)
        return r.max.map { $0 >= r.min } ?? true
    }

    /// What an offer can be, under the amount (`words`: BuyWords.makeOffer).
    public static func hint(min: Double, max: Double?, words w: WordSet) -> String {
        if min > 1 {
            guard let max else { return Words.fill(w["wholeMin"], ["min": Words.money(min)]) }
            return Words.fill(w["wholeBoth"], ["min": Words.money(min), "max": Words.money(max)])
        }
        return max.map { Words.fill(w["wholeMax"], ["max": Words.money($0)]) } ?? w["whole"]
    }

    /// An amount as it's typed ("$1,250"), or nil when it isn't one in whole dollars (offerAmount()).
    public static func amount(_ text: String) -> Double? {
        let t = text.filter { !($0 == "$" || $0 == "," || $0.isWhitespace) }
        guard !t.isEmpty, let n = Double(t), n.isFinite, n == n.rounded(), n >= 1, n <= priceMax else { return nil }
        return n
    }

    /// What's wrong with an offer before it's sent (the database checks it again), or nil.
    public static func problem(_ text: String, min: Double, max: Double?, words w: WordSet) -> String? {
        guard let n = amount(text) else { return w["notWhole"] }
        if n < min { return Words.fill(w["tooLow"], ["bid": Words.money(min - 1), "min": Words.money(min)]) }
        if let max, n > max { return Words.fill(w["tooHigh"], ["max": Words.money(max)]) }
        return nil
    }

    /// What's wrong with a counter-offer before it's sent, or nil: more than the offer, up to the listing's price
    /// (`words`: MineWords.offers).
    public static func counterProblem(_ text: String, amount theirs: Double, max: Double?, words w: WordSet) -> String? {
        guard let n = amount(text) else { return w["notWhole"] }
        if n <= theirs { return Words.fill(w["tooLow"], ["price": Words.money(theirs)]) }
        if let max, n > max { return Words.fill(w["tooHigh"], ["max": Words.money(max)]) }
        return nil
    }

    /// What a counter-offer can be, under the amount.
    public static func counterHint(_ amount: Double, max: Double?, words w: WordSet) -> String {
        max.map { Words.fill(w["counterHintMax"], ["price": Words.money(amount), "max": Words.money($0)]) } ?? Words.fill(w["counterHint"], ["price": Words.money(amount)])
    }

    private static func filled(_ text: String, _ o: PriceOffer, zone: Zone) -> String {
        Words.fill(text, ["price": money(o.amount, o.quantity), "counter": o.counter.map { money($0, o.quantity) } ?? "", "most": "\(most)",
                          "when": FixedOffers.when(o.status == "countered" ? o.counterEndsAt ?? o.endsAt : o.endsAt, zone: zone)])
    }

    /// Where the member's latest offer is up to: its heading and lines, what they can do about it, and whether another can
    /// be made (`words`: BuyWords.makeOffer).
    public static func mine(_ m: MyPriceOffer, zone: Zone, words w: WordSet) -> MyOfferLines? {
        guard let o = m.offer else { return nil }
        let countered = (o.counter ?? 0) > 0
        if o.status == "open" {
            return MyOfferLines(title: w["yours"], line: filled(w["sent"], o, zone: zone), until: filled(w["sentUntil"], o, zone: zone), act: .takeBack)
        }
        let again = m.can ? Words.fill(w["left"], ["left": "\(m.left)"])
            : m.problem == nil && m.left <= 0 && o.status != "accepted" ? Words.fill(w["most"], ["most": "\(most)"]) : nil
        if o.status == "countered" {
            return MyOfferLines(title: w["forYou"], line: filled(w["counter"], o, zone: zone), until: filled(w["counterUntil"], o, zone: zone), act: .answer, again: again)
        }
        let line = filled(w[o.status + (countered ? "Counter" : "")], o, zone: zone)
        let why = o.status == "closed" ? w.map("why")[o.why ?? ""] : nil
        return MyOfferLines(title: w["yours"], line: why.map { "\(line) \($0)" } ?? line, again: again)
    }

    /// The watchlist's line for an offer still going, or nil.
    public static func watchLine(_ o: PriceOffer?, zone: Zone, words w: WordSet) -> String? {
        guard let o else { return nil }
        return o.status == "open" ? filled(w["watchSent"], o, zone: zone) : o.status == "countered" ? filled(w["watchCounter"], o, zone: zone) : nil
    }

    /// How the buyer would get it, in the seller's list (offerDeliveryLine()).
    public static func deliveryLine(_ d: DeliveryChoice?, shipping: Double?) -> String {
        let ship = shipping ?? 0
        switch d?.kind {
        case "free": return "They'd have it sent, with your free shipping."
        case "ship": return "They'd have it sent: \(d?.label ?? ""), \(ship > 0 ? "\(Words.moneyAuto(ship)) on top." : "free.")"
        case "combine": return "They'd have it sent with their other purchase from you\(ship > 0 ? ", \(Words.moneyAuto(ship)) on top." : ".")"
        case "later": return "They'd like it sent, with the shipping cost arranged after the sale."
        default: return "They'd pick it up."
        }
    }

    /// An offer in the seller's list: who, how much, how they'd get it, and until when it can be answered (or that a
    /// counter-offer is with them) (`words`: MineWords.offers).
    public static func seller(_ o: PriceOffer, zone: Zone, words w: WordSet) -> SellerOfferLines {
        SellerOfferLines(who: name(o, words: w), feedback: Words.feedbackLine(o.feedback), price: money(o.amount, o.quantity),
                         how: deliveryLine(o.delivery, shipping: o.shipping), until: filled(o.status == "countered" ? w["countered"] : w["answerBy"], o, zone: zone))
    }

    private static func name(_ o: PriceOffer, words w: WordSet) -> String { (o.from ?? "").isEmpty ? w["someone"] : o.from! }

    /// Whether the listing takes offers now, for its seller: on, off, or why it can't take one now (offersNowLine()).
    public static func nowLine(on: Bool, problem: String?, words w: WordSet) -> String {
        if !on { return w["off"] }
        guard let p = problem, let first = p.first else { return w["on"] }
        return "\(first.uppercased())\(p.dropFirst())."
    }

    /// Accepting one, asked first: the listing closes, or (some of a Buy Now only listing's) the rest stay listed.
    public static func acceptAsk(_ o: PriceOffer, left: Int, words w: WordSet) -> String {
        Words.fill(left > o.quantity ? w["acceptAskSome"] : w["acceptAsk"], ["price": money(o.amount, o.quantity)])
    }

    /// An earlier offer in the seller's list: "Ava150 offered $250: you declined it".
    public static func earlierLine(_ o: PriceOffer, zone: Zone, words w: WordSet) -> String {
        let how = w.map("how")
        let text = o.status == "closed" ? how[o.why ?? ""] ?? how["listing"] : how[o.status + ((o.counter ?? 0) > 0 ? "Counter" : "")] ?? how["ended"]
        return Words.fill(w["offered"], ["name": name(o, words: w), "price": money(o.amount, o.quantity), "how": filled(text ?? "", o, zone: zone)])
    }

    /// Every offer waiting on the seller, from their listings: the one that runs out soonest first (offersToAnswer()).
    public static func toAnswer(_ rows: [(id: Int64, title: String, state: String?, offers: ListingOffers?)], zone: (String?) -> Zone, words w: WordSet) -> [OfferToAnswer] {
        rows.flatMap { l in
            (l.offers?.open ?? []).filter { $0.status == "open" }.map { o in
                OfferToAnswer(lot: l.id, title: l.title, line: Words.fill(w["toAnswerLine"], [
                    "price": money(o.amount, o.quantity), "name": name(o, words: w), "when": FixedOffers.when(o.endsAt, zone: zone(l.state)),
                ]), offer: o)
            }
        }.sorted { ($0.offer.endsAt, $0.offer.id) < ($1.offer.endsAt, $1.offer.id) }
    }
}

extension CardLot {
    /// The listing with its price, bids and what's left as they are now (news of it: LivePrices), unless this copy's newer.
    public func now(_ live: LiveState?) -> CardLot {
        guard let live, live.id == id || live.id == 0, live.rev >= rev else { return self }
        var l = self
        l.status = live.status
        l.currentBid = live.currentBid
        l.bidCount = live.bidCount
        l.endsAt = live.endsAt ?? endsAt
        l.hasReserve = live.hasReserve
        l.reserveMet = live.reserveMet
        l.soldPrice = live.soldPrice
        l.buyNowPrice = live.buyNowPrice
        l.quantity = live.quantity
        l.quantitySold = live.quantitySold
        l.rev = live.rev
        return l
    }
}

extension TyrebiterAPI {
    /// Makes an offer: how much for each, how many, and how they'd get it (DeliveryDraft.body()). Their side of the
    /// listing, with it waiting on the seller.
    @discardableResult
    public func makeOffer(_ lotId: Int64, amount: Double, quantity: Int = 1, delivery: [String: JSON] = [:]) async throws -> MyPriceOffer {
        var o: [String: JSON] = ["lotId": .number(Double(lotId)), "op": "make", "amount": .number(amount), "quantity": .number(Double(quantity))]
        for (k, v) in delivery { o[k] = v }
        return try decode(MyPriceOffer.self, try await call("POST", "/api/price-offer", body: .object(o)))
    }

    /// Takes their offer back ("withdraw"), or answers a counter-offer ("accept", a purchase: its `invoiceId`; "decline").
    @discardableResult
    public func replyToOffer(_ lotId: Int64, op: String) async throws -> MyPriceOffer {
        try decode(MyPriceOffer.self, try await call("POST", "/api/price-offer", body: ["lotId": .number(Double(lotId)), "op": .string(op)]))
    }

    /// The seller answers one: "accept" (a sale: true), "decline", "counter" with an amount, or "take-back" their
    /// counter-offer.
    @discardableResult
    public func answerOffer(_ offerId: Int, op: String, amount: Double? = nil) async throws -> Bool {
        struct Answer: Decodable { var invoice_id: String? }
        var o: [String: JSON] = ["offerId": .number(Double(offerId)), "op": .string(op)]
        if let amount { o["amount"] = .number(amount) }
        let data = try await call("POST", "/api/seller/price-offer", body: .object(o))
        return (try? decode(Answer.self, data))?.invoice_id != nil
    }

    /// Whether the seller's listing takes offers.
    public func takeOffers(_ lotId: Int64, on: Bool) async throws {
        _ = try await call("POST", "/api/seller/price-offer", body: ["lotId": .number(Double(lotId)), "op": "switch", "on": .bool(on)])
    }
}
