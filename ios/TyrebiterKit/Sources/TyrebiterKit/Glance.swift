import Foundation

// What a member needs at a glance (GET /api/glance; register section 128): the watch app's first page, the list on a watch
// face, and what Siri says about their bids and listings. Everything's worked out here from the one answer, so the watch and
// Siri say the same as the watchlist does.

/// One of a seller's offers waiting for their answer, with the listing it's on (`price_offers_to_answer()`).
public struct WaitingOffer: Decodable, Sendable, Hashable, Identifiable {
    public var offer: PriceOffer
    public var lot: Int64
    public var title: String
    public var state: String?
    /// How many are left of a Buy Now only listing's, and the most a counter-offer can be (nil: any amount).
    public var left: Int
    public var max: Double?
    public var id: Int { offer.id }

    enum CodingKeys: String, CodingKey { case lot = "lot_id", title, state, left, max }

    public init(from decoder: Decoder) throws {
        offer = try PriceOffer(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lot = Int64(c.amount(.lot) ?? 0)
        title = c.or(.title, "")
        state = c.maybe(.state)
        left = Int(c.amount(.left) ?? 1)
        max = c.amount(.max)
    }
}

/// The answer itself.
public struct Glance: Decodable, Sendable, Hashable {
    /// Who's logged in: their account number, and their member name (or first name).
    public struct Who: Decodable, Sendable, Hashable {
        public var id: String
        public var name: String?

        enum CodingKeys: String, CodingKey { case id, name }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = c.or(.id, "")
            name = c.maybe(.name)
        }
    }

    /// Their own listings: how many are up, how many have bids, and the next to close.
    public struct Selling: Decodable, Sendable, Hashable {
        public var live: Int
        public var bidOn: Int
        public var next: CardLot?

        enum CodingKeys: String, CodingKey { case live, next, bidOn = "bid_on" }

        public init(live: Int = 0, bidOn: Int = 0, next: CardLot? = nil) { self.live = live; self.bidOn = bidOn; self.next = next }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            live = c.or(.live, 0)
            bidOn = c.or(.bidOn, 0)
            next = c.maybe(.next)
        }
    }

    public var member: Who
    /// What stops them bidding or buying: "suspended", "setup" (joining isn't finished) or "terms"; nil when nothing does.
    public var stop: String?
    public var unread: Int
    /// What they watch or have bid on that's still open, closing soonest (30 at most), and what's got an offer for them.
    public var items: [WatchItem]
    public var questions: [SellerQuestion]
    public var offers: [WaitingOffer]
    public var selling: Selling
    /// Their latest alerts (12), newest first.
    public var notices: [Notice]

    enum CodingKeys: String, CodingKey { case member, stop, unread, items, questions, offers, selling, notices }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        member = try c.decode(Who.self, forKey: .member)
        stop = c.maybe(.stop)
        unread = c.or(.unread, 0)
        items = c.or(.items, [])
        questions = c.or(.questions, [])
        offers = c.or(.offers, [])
        selling = c.or(.selling, Selling())
        notices = c.or(.notices, [])
    }
}

/// Something waiting for the member's answer: an offer to them, an offer on their listing, or a buyer's question.
public enum ToAnswer: Sendable, Hashable, Identifiable {
    /// A seller's Fixed Price Offer, and a seller's counter-offer, on a listing of someone else's.
    case fixed(WatchItem), counter(WatchItem)
    case offer(WaitingOffer), question(SellerQuestion)

    public var id: String {
        switch self {
        case let .fixed(i): "fixed-\(i.id)"
        case let .counter(i): "counter-\(i.id)"
        case let .offer(o): "offer-\(o.id)"
        case let .question(q): "question-\(q.id)"
        }
    }
}

extension Glance {
    /// The listings on the first screen, for following them.
    public var followed: [Followed] { (items.map(\.lot) + [selling.next].compactMap { $0 }).map(\.followed) }

    /// News of them. True when one's closed: what's next is read with the rest.
    public mutating func apply(_ docs: [LiveState]) -> Bool {
        var closed = false
        for d in docs {
            if let i = items.firstIndex(where: { $0.id == d.id }) {
                closed = closed || (items[i].lot.status == "live" && d.status != "live")
                items[i].apply(d)
            }
            if let next = selling.next, next.id == d.id {
                closed = closed || (next.status == "live" && d.status != "live")
                selling.next = next.now(d)
            }
        }
        return closed
    }
}

/// The glance laid out, as things are at `now`.
public struct GlanceBoard: Sendable {
    public let glance: Glance
    public let now: Date
    private let board: WatchBoard

    public init(_ glance: Glance, now: Date) {
        self.glance = glance
        self.now = now
        board = WatchBoard(items: glance.items, now: now)
    }

    /// The listing's state for this member, as the watchlist has it: "winning", "outbid", "watch"…
    public func state(_ i: WatchItem) -> String { board.state(i).k }

    /// What's still open that they watch or have bid on, the first to close first. Never their own.
    public var open: [WatchItem] {
        board.visible.filter { board.isLive($0) && !$0.isSeller && ($0.watched || $0.myMax != nil) }.sorted { (WatchBoard.ends($0), $0.id) < (WatchBoard.ends($1), $1.id) }
    }

    /// The auctions they've bid on, of those.
    public var bids: [WatchItem] { open.filter { ["winning", "outbid"].contains(state($0)) } }
    public var outbid: [WatchItem] { open.filter { state($0) == "outbid" } }
    /// The rest of what's open: the ones they're winning and the ones they're only watching.
    public var closing: [WatchItem] { open.filter { state($0) != "outbid" } }

    /// What's waiting for their answer: the offers, the one that runs out first first, then the questions, the longest waiting first.
    public var toAnswer: [ToAnswer] {
        var out: [(Double, ToAnswer)] = []
        func at(_ iso: String?) -> Double { Words.instant(iso)?.timeIntervalSince1970 ?? .infinity }
        for i in glance.items {
            if let o = i.fixedOffer, o.isOpen, at(o.endsAt) > now.timeIntervalSince1970 { out.append((at(o.endsAt), .fixed(i))) }
            if let o = i.priceOffer, o.status == "countered", at(o.counterEndsAt) > now.timeIntervalSince1970 { out.append((at(o.counterEndsAt), .counter(i))) }
        }
        for o in glance.offers where at(o.offer.endsAt) > now.timeIntervalSince1970 { out.append((at(o.offer.endsAt), .offer(o))) }
        let offers = out.sorted { ($0.0, $0.1.id) < ($1.0, $1.1.id) }.map(\.1)
        return offers + glance.questions.sorted { (at($0.at), $0.id) < (at($1.at), $1.id) }.map(ToAnswer.question)
    }

    /// Nothing at all to show but their alerts.
    public var isEmpty: Bool { open.isEmpty && toAnswer.isEmpty && glance.selling.live == 0 }
}

extension TyrebiterAPI {
    /// GET /api/glance, as the member.
    public func glance() async throws -> Glance { try decode(Glance.self, try await call("GET", "/api/glance")) }
}
