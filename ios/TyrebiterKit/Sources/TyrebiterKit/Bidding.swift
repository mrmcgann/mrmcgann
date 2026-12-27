import Foundation

/// A listing, and the member's side of it (BidSide in src/lib/bidding.ts).
public struct BidSide: Sendable, Hashable {
    /// The current bid (0 before anyone bids), how many bids there are, and the starting price.
    public var bid: Double
    public var bids: Int
    public var start: Double
    /// Bidding still has a reserve to meet.
    public var reserve: Bool
    /// The Buy Now price, while they could still have it for that.
    public var buyNow: Double?
    /// Whether they're in front; the most they've bid, or will; and whether that's an auto-bid.
    public var leading: Bool
    public var max: Double?
    public var auto: Bool

    public init(bid: Double, bids: Int, start: Double, reserve: Bool = false, buyNow: Double? = nil, leading: Bool = false, max: Double? = nil, auto: Bool = false) {
        self.bid = bid
        self.bids = bids
        self.start = start
        self.reserve = reserve
        self.buyNow = buyNow
        self.leading = leading
        self.max = max
        self.auto = auto
    }

    /// The least the next bid can be.
    public var next: Double { Words.nextBid(currentBid: bid, bidCount: bids, startPrice: start) }
    /// The most a plain bid can be, at the price now: ten times it, or $1,000 while it's under $100 (bid_limit() in the
    /// database, migration 154), so one zero too many never goes in.
    public var most: Double { Self.limit(bids > 0 ? bid : Swift.max(start, bid)) }
    public static func limit(_ price: Double) -> Double { Swift.max(10 * price, 1000) }

    /// Whether a plain bid could go in: not from the member who's in front, but to meet a reserve.
    public var either: Bool { !leading || reserve }
    /// Buy Now's price once the next bid is that or more, so there's no plain bid to make: they can have it now for that.
    var buyNowOnly: Double? {
        guard let buyNow, buyNow > 0, next >= buyNow else { return nil }
        return buyNow
    }
    /// Whether it's an auto-bid: as they've set the switch, else as their last was; always for one who's in front.
    public func isAuto(picked: Bool?) -> Bool { !either || (picked ?? (max != nil && auto)) }

    /// The auto-bid that's in front with some to go.
    var going: Double? {
        guard leading, auto, let max, max > bid else { return nil }
        return max
    }

    /// What the amount starts at: the next bid, or the auto-bid they have to change.
    public func starts(auto isAuto: Bool) -> Double { isAuto ? going ?? next : next }
    /// The least the amount can be.
    public func least(auto isAuto: Bool) -> Double { isAuto && leading ? bid : next }
}

/// Bidding, both ways (migration 154), word for word as the website's (src/lib/bidding.ts; `BuyWords.bidding` has the
/// sentences, their blanks filled here; held to its answers by tests/fixtures/words/app.json's `bidding` cases). A plain bid
/// goes in in full, up to a limit; an auto-bid is the most they'd pay, and we bid for them only as far as it takes. The
/// database refuses the same, in the same words.
public struct Bidding: Sendable, Hashable {
    public var words: WordSet

    public init(_ words: WordSet) { self.words = words }

    private func say(_ key: String, _ values: [String: String] = [:]) -> String { Words.fill(words[key], values) }

    /// Why that amount can't go in, or nil.
    public func problem(_ s: BidSide, amount: Double, auto: Bool) -> String? {
        let p = words.map("problems")
        func say(_ key: String, _ values: [String: String] = [:]) -> String { Words.fill(p[key] ?? "", values) }
        if auto && s.leading {
            if amount == s.max { return say("same", ["max": Words.money(amount)]) }
            return amount < s.bid ? say("under", ["bid": Words.money(s.bid)]) : nil
        }
        if !auto && !s.either { return say("front") }
        if !auto, let price = s.buyNowOnly { return say("buyNowOnly", ["price": Words.money(price)]) }
        guard amount >= s.next else { return say("low", ["next": Words.money(s.next)]) }
        if auto { return nil }
        if amount > s.most { return say("high", ["most": Words.money(s.most)]) }
        if let bn = s.buyNow, bn > 0, amount >= bn { return say("buyNow", ["price": Words.money(bn)]) }
        return nil
    }

    /// Over the amount, for the member who's in front; else nil.
    public func front(_ s: BidSide) -> String? {
        guard s.leading else { return nil }
        if let max = s.going { return say("frontAuto", ["max": Words.money(max)]) }
        return say(s.reserve ? "frontReserve" : "front")
    }

    /// Under the amount: what it can be and what it does.
    public func hint(_ s: BidSide, auto: Bool) -> String {
        if auto, s.going != nil { return "\(say("hintChange", ["bid": Words.money(s.bid)])) \(words["late"])" }
        if !auto, let price = s.buyNowOnly { return Words.fill(words.map("problems")["buyNowOnly"] ?? "", ["price": Words.money(price)]) }
        var does = auto ? say(s.reserve ? "hintReserve" : "hintAuto") : say("hint", ["most": Words.money(s.most)])
        if !auto, let price = s.buyNow, price > 0, price <= s.most { does = say("hintBuyNow", ["price": Words.money(price)]) }
        // in front, any amount above their own bid will do
        return "\(auto && s.leading ? "" : "\(say("minimum", ["next": Words.money(s.next)])) ")\(does) \(words["late"])"
    }

    public func button(_ s: BidSide, auto: Bool) -> String { words[!auto ? "place" : s.going != nil ? "change" : "set"] }

    /// The member's own bid: "your bid $505", "your auto-bid $1,000".
    public func yours(_ max: Double, auto: Bool) -> String { say(auto ? "yoursAuto" : "yours", ["max": Words.money(max)]) }

    /// Beside the price: "Winning · your auto-bid $1,000"; nil for a member who hasn't bid.
    public func tag(_ s: BidSide) -> String? { s.max.map { "\(words[s.leading ? "winning" : "outbid"]) · \(yours($0, auto: s.auto))" } }

    /// An amount this far above the next bid needs a second tick (a finger that slipped): a plain bid sooner, as all of it goes in.
    public static func big(next: Double, amount: Double, auto: Bool) -> Bool { amount >= 50_000 || (amount > next * 2 && amount - next >= (auto ? 2_000 : 50)) }

    /// The step before anything's placed.
    public struct Check: Sendable, Hashable {
        public var title: String
        public var lead: String
        /// What it could cost, and the button.
        public var pay: String
        public var go: String
        /// A plain bid above the next one: what an auto-bid would do instead.
        public var spare: String?
        /// The second tick's words, when it needs one.
        public var sure: String?
    }

    public func check(_ s: BidSide, name: String, amount: Double, auto: Bool) -> Check {
        let next = s.next
        var of = ["name": name, "amount": Words.money(amount), "next": Words.money(next)]
        var sure: String?
        if Self.big(next: next, amount: amount, auto: auto) {
            of["times"] = String(Words.money((amount / next).rounded(.down)).dropFirst())   // "1,000", without the dollar sign
            sure = say(amount >= next * 2 ? "times" : "big", of)
        }
        of["more"] = Words.money(amount - next)
        return Check(
            title: say(auto ? "checkAuto" : "check", of), lead: say(!auto ? "lead" : s.reserve ? "leadReserve" : "leadAuto", of),
            pay: words[auto ? "payAuto" : "pay"], go: say(auto ? "goAuto" : "go", of),
            // (below a reserve an auto-bid goes in in full too, up to it)
            spare: !auto && !s.reserve && amount > next ? say("spare", of) : nil, sure: sure)
    }

    /// How it went (place_bid()'s answer): in front or not, how far we'll go for them, the reserve, and a close that's moved.
    public func done(_ answer: BidAnswer, max: Double, auto: Bool) -> (ok: Bool, text: String) {
        let at = ["bid": Words.money(answer.currentBid), "max": Words.money(max)]
        guard answer.leading else { return (false, "\(say(answer.currentBid == max ? "tied" : "higher", at)) \(words[auto ? "againAuto" : "again"])") }
        var text = say(!auto ? "leading" : answer.currentBid >= max ? "leadingAll" : "leadingAuto", at)
        if !answer.reserveMet { text += " \(words["reserve"])" }
        if answer.extended { text += " \(words["extended"])" }
        return (true, text)
    }
}

/// What a member's putting in a bid box (BidDraft in web/src/app/shared/bid-amount.ts): the amount, and whether it's an
/// auto-bid. The amount follows the next bid (or the auto-bid they have, to change it) until they type one; while it's being
/// confirmed it stays as they read it, whatever anyone else bids.
public struct BidDraft: Sendable, Hashable {
    private var text: String?
    private var picked: Bool?
    private var held = false

    public init() {}

    public func auto(_ s: BidSide) -> Bool { s.isAuto(picked: picked) }
    public func amount(_ s: BidSide) -> String { text ?? Words.plain(s.starts(auto: auto(s))) }
    public func typed(_ s: BidSide) -> Double { Self.digits(amount(s)) }

    public mutating func type(_ amount: String) { text = amount }
    /// The switch.
    public mutating func pick(_ auto: Bool) { picked = auto }
    /// On to confirming it: held as it is.
    public mutating func hold(_ s: BidSide) {
        text = amount(s)
        held = true
    }
    /// Back from confirming it.
    public mutating func back(_ s: BidSide) {
        held = false
        keep(s)
    }
    /// As bids come in, an amount they've passed gives way to the next one.
    public mutating func keep(_ s: BidSide) {
        if !held, text != nil, typed(s) < s.least(auto: auto(s)) { text = nil }
    }

    /// An amount typed, as the website reads it: only its digits.
    public static func digits(_ s: String) -> Double { Double(s.filter(\.isASCII).filter(\.isNumber)) ?? 0 }
}
