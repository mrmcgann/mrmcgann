import Foundation

// The watch app's own parts that aren't drawing (register section 128): what the iPhone lends it to talk to the API, the
// amount turned with the crown, and what a watch face shows. Everything else it says and works out is what the iPhone app
// does (Glance, Bidding, FixedOffers, MakeOffer, DeliveryDraft).

// ---- the pass ----

/// What the watch is lent to act for the member: the short-lived access token the iPhone app has itself, and when it runs
/// out (a quarter of an hour at most). Never the refresh token: only the iPhone can get another, and logging out there ends it here.
public struct WristPass: Codable, Sendable, Hashable {
    public var access: String
    /// Seconds since 1970.
    public var until: Int64

    public init(access: String, until: Int64) { self.access = access; self.until = until }

    /// Good for a minute yet.
    public func good(at now: Date) -> Bool { TimeInterval(until) - 60 > now.timeIntervalSince1970 }

    /// As the watch's own session keeps it: nothing to refresh it with.
    public var tokens: Tokens { Tokens(access: access, refresh: "", expiresAt: until) }
}

/// The iPhone's answer when the watch asks for one, as a message between the two (property list values only).
public enum WristReply: Sendable, Hashable {
    case pass(WristPass)
    /// Nobody's logged in on the iPhone.
    case loggedOut
    /// The iPhone couldn't get a new one just now.
    case offline

    /// The watch asking (`refused`: the end of the one the API wouldn't take, so the iPhone knows to get another).
    public static func ask(refused: String? = nil) -> [String: Any] { refused.map { ["ask": "pass", "refused": String($0.suffix(16))] } ?? ["ask": "pass"] }
    public static func isAsk(_ message: [String: Any]) -> Bool { message["ask"] as? String == "pass" }
    public static func refused(_ message: [String: Any]) -> String? { message["refused"] as? String }

    /// Who's logged in on the iPhone, as it tells the watch whenever that changes: their account number, or empty for nobody.
    public static func tell(who: String) -> [String: Any] { ["who": who] }
    /// What the watch was told; nil when it hasn't been yet.
    public static func told(_ context: [String: Any]) -> String? { context["who"] as? String }

    public var message: [String: Any] {
        switch self {
        case let .pass(p): ["access": p.access, "until": NSNumber(value: p.until)]
        case .loggedOut: ["out": true]
        case .offline: ["offline": true]
        }
    }

    /// Anything else (an older app's answer) is one it couldn't give.
    public init(message: [String: Any]) {
        if let access = message["access"] as? String, !access.isEmpty, let until = message["until"] as? NSNumber {
            self = .pass(WristPass(access: access, until: until.int64Value))
        } else {
            self = message["out"] as? Bool == true ? .loggedOut : .offline
        }
    }
}

extension TyrebiterAPI {
    /// What the iPhone lends the watch: the access token it has, or a new one when that's about to run out or was refused.
    public func lend(refused: String? = nil, now: Date = Date()) async -> WristReply {
        guard let t = await auth.current else { return .loggedOut }
        // (the API always says when; without it, ten minutes, then it asks again)
        func pass(_ t: Tokens) -> WristReply { .pass(WristPass(access: t.access, until: t.expiresAt ?? Int64(now.timeIntervalSince1970) + 600)) }
        let fresh = t.expiresAt.map { TimeInterval($0) - 300 > now.timeIntervalSince1970 } ?? true
        if fresh, refused == nil || !t.access.hasSuffix(refused!) { return pass(t) }
        switch await auth.refresh(failed: t.access, using: { refresh in await self.refreshed(refresh) }) {
        case let .fresh(new): return pass(new)
        case .signedOut: return .loggedOut
        case .offline: return .offline
        }
    }
}

// ---- a bid ----

/// A bid being made on a watch: the amount goes up and down a step at a time, by the crown or the two buttons, from the
/// least it can be to the most, and follows the next bid until they've turned it. The same rules as the bid box (BidSide,
/// Bidding), which says what's wrong with it and what it'd do.
public struct WristBid: Sendable, Hashable {
    /// Bids go up by the listing's own steps this many times, then five at once, so a big auto-bid isn't a hundred turns.
    static let fine = 40, most = 240

    public private(set) var side: BidSide
    public private(set) var auto: Bool
    /// Every amount it can be set to, and which it's at.
    public private(set) var amounts: [Double]
    public private(set) var index: Int
    private var turned = false
    /// While it's being confirmed it stays as they read it, whatever anyone else bids.
    public private(set) var held = false

    public init(_ side: BidSide) {
        self.side = side
        auto = side.isAuto(picked: nil)
        (amounts, index) = Self.steps(side, auto: auto)
    }

    public var amount: Double { amounts[index] }

    public mutating func turn(to i: Int) {
        guard !held else { return }
        let to = min(max(i, 0), amounts.count - 1)
        if to != index { index = to; turned = true }
    }

    public mutating func step(_ by: Int) { turn(to: index + by) }

    /// The auto-bid switch: the amount they've turned it to is kept where it can be.
    public mutating func pick(auto on: Bool) {
        guard !held, side.either, on != auto else { return }
        auto = on
        again()
    }

    public mutating func hold() { held = true }

    public mutating func back(_ now: BidSide) {
        held = false
        set(now)
    }

    /// The listing as it is now. While it's held nothing moves; an amount bids have passed gives way to the next one.
    public mutating func set(_ now: BidSide) {
        guard !held, now != side else { return }
        side = now
        // (in front, there's only an auto-bid to set)
        if !now.either { auto = true }
        again()
    }

    private mutating func again() {
        let was = amount
        (amounts, index) = Self.steps(side, auto: auto)
        guard turned else { return }
        // the first at or over what they'd chosen; one that can't be bid any more goes back to the next bid
        if was < side.least(auto: auto) { turned = false } else { index = amounts.firstIndex { $0 >= was } ?? amounts.count - 1 }
    }

    private static func steps(_ s: BidSide, auto: Bool) -> ([Double], Int) {
        let from = s.starts(auto: auto), least = s.least(auto: auto)
        // an auto-bid that's in front can come down too, to their bid at the least
        var down: [Double] = []
        var a = from
        while auto, s.leading, down.count < most {
            a -= Words.bidIncrement(max(a - 1, 0))
            if a < least { break }
            down.append(a)
        }
        var up: [Double] = []
        a = from
        while up.count < most {
            let step = Words.bidIncrement(a) * (up.count < fine ? 1 : 5)
            // on the round amounts once it's going up five steps at a time
            a = up.count < fine ? a + step : ((a / step).rounded(.down) + 1) * step
            if !auto, a > s.most || (s.buyNow.map { $0 > 0 && a >= $0 } ?? false) { break }
            up.append(a)
        }
        return (down.reversed() + [from] + up, down.count)
    }
}

/// A counter-offer to a buyer, turned the same way: from a step over what they've offered to the most it can be.
public struct WristCounter: Sendable, Hashable {
    public let amounts: [Double]
    public private(set) var index = 0

    public init(over offer: Double, max most: Double?) {
        var out: [Double] = [], a = offer
        while out.count < WristBid.most {
            let step = Words.bidIncrement(a) * (out.count < WristBid.fine ? 1 : 5)
            a = out.count < WristBid.fine ? a + step : ((a / step).rounded(.down) + 1) * step
            if let most, a >= most { break }
            out.append(a)
        }
        // the listing's own price is the most it can be, and one they may well want
        if let most, most > offer { out.append(most) }
        amounts = out
    }

    /// Nil when there's no whole dollar between their offer and the listing's price.
    public var amount: Double? { amounts.indices.contains(index) ? amounts[index] : nil }
    public mutating func turn(to i: Int) { index = min(max(i, 0), Swift.max(amounts.count - 1, 0)) }
}

// ---- where things lead ----

/// A screen of the watch app: where one of its rows leads, an alert that's tapped or answered, or a link.
public enum WristPlace: Hashable, Sendable {
    /// A listing (`step`: what an alert's button asked for).
    case listing(id: Int64, step: AlertStep? = nil)
    /// One of their own to answer: an offer on their listing, by its number, or a buyer's question.
    case offer(id: Int64, step: AlertStep? = nil)
    case question(id: String)
    case chat(id: Int64)
    /// An alert that's about something only the iPhone has: what it says.
    case alert(Notice)

    /// What an alert's about, or the step its button is for.
    public init?(_ act: AlertAct, press: AlertPress? = nil) {
        let step = press.map { AlertStep($0, offer: act.offer) }
        switch act.does {
        case .again, .bid, .offer, .counter:
            guard let lot = act.lot else { return nil }
            self = .listing(id: lot, step: step)
        case .offers:
            guard let offer = act.offer else { return nil }
            self = .offer(id: offer, step: step)
        case .answer:
            guard let question = act.question else { return nil }
            self = .question(id: question)
        case .reply:
            guard let chat = act.chat else { return nil }
            self = .chat(id: chat)
        }
    }

    /// The website's own pages the watch has: a listing, and a chat.
    public init?(link: String?) {
        switch link.flatMap(Route.fromLink) {
        case let .listing(id, _)?: self = .listing(id: id)
        case let .chat(id)?: self = .chat(id: Int64(id))
        default: return nil
        }
    }

    public init(_ notice: Notice) { self = notice.act.flatMap { WristPlace($0) } ?? WristPlace(link: notice.link) ?? .alert(notice) }

    public init(_ row: ToAnswer) {
        switch row {
        case let .fixed(i), let .counter(i): self = .listing(id: i.id)
        case let .offer(o): self = .offer(id: Int64(o.id))
        case let .question(q): self = .question(id: q.id)
        }
    }

    /// The step asked for the `n`th time (AlertStep.time): asked for again, it's asked again.
    public func pressed(_ n: Int) -> WristPlace {
        func at(_ step: AlertStep) -> AlertStep { var s = step; s.time = n; return s }
        switch self {
        case let .listing(id, step?): return .listing(id: id, step: at(step))
        case let .offer(id, step?): return .offer(id: id, step: at(step))
        default: return self
        }
    }

    /// The screen itself, whichever step it's opened at.
    public var page: WristPlace {
        switch self {
        case let .listing(id, _): .listing(id: id)
        case let .offer(id, _): .offer(id: id)
        default: self
        }
    }
}

// ---- a watch face ----

/// What a watch face shows, kept by the watch app where its face can read it: what they've bid on or are watching that
/// closes next, the first to close first. Made from the same glance as the app's first page, and good until the last of
/// them closes.
public struct WristFace: Codable, Sendable, Hashable {
    public struct Item: Codable, Sendable, Hashable, Identifiable {
        public var id: Int64
        public var title: String
        /// The price as it was, or nothing while it's on application.
        public var price: String
        public var ends: Date
        /// "outbid", "winning", or "watch" for one they've only watched.
        public var state: String

        public init(id: Int64, title: String, price: String, ends: Date, state: String) {
            self.id = id; self.title = title; self.price = price; self.ends = ends; self.state = state
        }
    }

    /// How many it keeps: enough for a day without hearing from the API.
    static let most = 12

    public var loggedIn: Bool
    public var items: [Item]
    public var at: Date

    public init(loggedIn: Bool, items: [Item] = [], at: Date) { self.loggedIn = loggedIn; self.items = items; self.at = at }

    public init(_ glance: Glance, buy: BuyWords?, now: Date) {
        let board = GlanceBoard(glance, now: now)
        items = board.open.prefix(Self.most).compactMap { i in
            guard let ends = Words.instant(i.lot.endsAt) else { return nil }
            let asking = i.lot.askingView(buy)
            let price = i.lot.isAsking ? (asking.onApplication ? "" : asking.short) : Words.money(i.lot.price)
            let state = board.state(i)
            return Item(id: i.id, title: i.lot.title, price: price, ends: ends, state: state == "outbid" || state == "winning" ? state : "watch")
        }
        loggedIn = true
        at = now
    }

    /// The one it shows at a moment: the first that's still open.
    public func shown(at date: Date) -> Item? { items.filter { $0.ends > date }.min { ($0.ends, $0.id) < ($1.ends, $1.id) } }

    /// The moments what it shows changes, from now: straight away, and as each one closes.
    public func moments(from now: Date) -> [Date] {
        var out = [now]
        for ends in items.map(\.ends).sorted() where ends > now && ends != out.last { out.append(ends) }
        return out
    }
}
