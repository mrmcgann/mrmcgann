import Foundation

// What Siri says about a member's bids and listings (register section 128): SIRI in src/lib/glanceWords.ts, its sentences'
// blanks filled here. The iPhone app and the watch app answer with it (Siri.swift), each from the same /api/glance.

/// Siri's words: the Alerts page's part of them, what it asks, and what it answers.
public struct SiriWords: Decodable, Sendable, Hashable {
    public var page: WordSet
    public var asks: WordSet
    public var bids: WordSet
    public var closing: WordSet
    public var listings: WordSet
    public var when: WordSet
    /// A listing by its name and price, or by its name alone; and what's said to someone logged out, or when Tyrebiter can't be reached.
    public var it: String
    public var itOnly: String
    /// Under a listing shown with an answer: "Closes {when}".
    public var closes: String
    public var logIn: String
    public var offline: String

    enum CodingKeys: String, CodingKey { case page, asks, bids, closing, listings, when, it, itOnly, closes, logIn, offline }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        page = c.or(.page, WordSet())
        asks = c.or(.asks, WordSet())
        bids = c.or(.bids, WordSet())
        closing = c.or(.closing, WordSet())
        listings = c.or(.listings, WordSet())
        when = c.or(.when, WordSet())
        it = c.or(.it, "{title}")
        itOnly = c.or(.itOnly, "{title}")
        closes = c.or(.closes, "{when}")
        logIn = c.or(.logIn, "")
        offline = c.or(.offline, "")
    }
}

/// A listing shown with what's said: its name, its price with how they're going on it, and when it closes.
public struct SpokenRow: Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String
    public var line: String
    public var closes: String
}

public struct Spoken: Sendable {
    /// "Closing soon": within a day, as the watchlist's own tab has it.
    static let soon: TimeInterval = 86_400

    public let words: SiriWords
    public let buy: BuyWords?
    public let now: Date

    public init(_ words: SiriWords, buy: BuyWords?, now: Date) { self.words = words; self.buy = buy; self.now = now }

    /// How long till it closes, never longer than it is: "in 3 hours and 10 minutes", "in 45 minutes", "in 2 days".
    public func when(_ iso: String?) -> String {
        let w = words.when
        let s = Int64((Words.instant(iso)?.timeIntervalSince(now) ?? 0).rounded(.down))
        func n(_ v: Int64, _ word: String) -> String { "\(v) \(word)\(v == 1 ? "" : "s")" }
        if s <= 0 { return w["now"] }
        if s < 60 { return w["minute"] }
        let m = (s % 3_600) / 60, h = s / 3_600
        if h == 0 { return Words.fill(w["minutes"], ["m": n(m, "minute")]) }
        // under six hours the minutes matter; past two days only the days do
        if h < 6, m > 0 { return Words.fill(w["both"], ["h": n(h, "hour"), "m": n(m, "minute")]) }
        if h < 48 { return Words.fill(w["hours"], ["h": n(h, "hour")]) }
        return Words.fill(w["days"], ["d": n(h / 24, "day")])
    }

    /// "the 2012 Toyota HiLux SR5, at $12,500"; by its name alone while its price is on application.
    func it(_ lot: CardLot) -> String {
        let asking = lot.askingView(buy)
        if lot.isAsking && asking.onApplication { return Words.fill(words.itOnly, ["title": lot.title]) }
        return Words.fill(words.it, ["title": lot.title, "price": lot.isAsking ? asking.short : Words.money(lot.price)])
    }

    private func bid(_ i: WatchItem) -> [String: String] { ["title": i.lot.title, "price": Words.money(i.lot.price), "when": when(i.lot.endsAt)] }

    /// How their bids are going.
    public func bids(_ g: Glance) -> String {
        let w = words.bids, board = GlanceBoard(g, now: now)
        let all = board.bids, out = board.outbid
        guard let first = out.first ?? all.first else { return w["none"] }
        var blanks = bid(first)
        blanks["n"] = "\(all.count)"
        blanks["o"] = "\(out.count)"
        if out.isEmpty {
            let said = Words.fill(all.count == 1 ? w["winningOne"] : w["winningAll"], blanks)
            // in front, but it won't sell at that yet
            return first.lot.hasReserve && !first.lot.reserveMet ? "\(said) \(w["reserve"])" : said
        }
        if out.count == all.count { return Words.fill(all.count == 1 ? w["outbidOne"] : w["outbidAll"], blanks) }
        return Words.fill(w["mixed"], blanks)
    }

    /// What closes in the next day, of what they watch or have bid on: the first three by name.
    public func closing(_ g: Glance) -> String {
        let w = words.closing
        let open = GlanceBoard(g, now: now).open
        guard let first = open.first else { return w["none"] }
        func say(_ key: String, _ i: WatchItem, _ n: Int = 0) -> String { Words.fill(w[key], ["it": it(i.lot), "when": when(i.lot.endsAt), "n": "\(n)"]) }
        let soon = open.filter { WatchBoard.ends($0) - now.timeIntervalSince1970 < Self.soon }
        guard !soon.isEmpty else { return say("later", first) }
        if soon.count == 1 { return say("one", first) }
        return ([say("some", first, soon.count)] + soon.dropFirst().prefix(2).map { say("then", $0) }).joined(separator: " ")
    }

    /// How their own listings are going, and what's waiting for their answer.
    public func listings(_ g: Glance) -> String {
        let w = words.listings, s = g.selling
        var said: [String] = []
        if s.live == 0 || s.next == nil { said.append(w["none"]) } else if let next = s.next {
            let key = s.live == 1 ? "one" : s.bidOn == 0 ? "someNone" : s.bidOn == 1 ? "someOne" : "some"
            said.append(Words.fill(w[key], ["it": it(next), "when": when(next.endsAt), "n": "\(s.live)", "b": "\(s.bidOn)"]))
        }
        // each kind of thing on its own: "One question is waiting for your answer."
        for (n, one, some) in [(g.questions.count, "question", "questions"), (g.offers.count, "offer", "offers")] where n > 0 {
            said.append(Words.fill(w["answer"], ["what": n == 1 ? w[one] : Words.fill(w[some], ["n": "\(n)"])]))
        }
        return said.joined(separator: " ")
    }

    // ---- the listings shown with each answer: three at most

    private func row(_ lot: CardLot, _ tag: String? = nil) -> SpokenRow {
        let asking = lot.askingView(buy), price = lot.isAsking ? (asking.onApplication ? nil : asking.short) : Words.money(lot.price)
        return SpokenRow(id: lot.id, title: lot.title, line: [tag, price].compactMap(\.self).joined(separator: " · "), closes: Words.fill(words.closes, ["when": when(lot.endsAt)]))
    }

    /// The ones they've been outbid on, then the ones they're winning.
    public func bidRows(_ g: Glance) -> [SpokenRow] {
        let board = GlanceBoard(g, now: now), out = board.outbid
        return (out + board.bids.filter { !out.contains($0) }).prefix(3).map { row($0.lot, buy?.bidding[board.state($0)]) }
    }

    /// What closes in the next day, else what closes next.
    public func closingRows(_ g: Glance) -> [SpokenRow] {
        let open = GlanceBoard(g, now: now).open, soon = open.filter { WatchBoard.ends($0) - now.timeIntervalSince1970 < Self.soon }
        return (soon.isEmpty ? open.prefix(1) : soon.prefix(3)).map { row($0.lot) }
    }

    public func listingRows(_ g: Glance) -> [SpokenRow] { g.selling.live == 0 ? [] : g.selling.next.map { [row($0)] } ?? [] }

    /// Why it couldn't say: logged out, or Tyrebiter couldn't be reached; anything else the API said, in its words.
    public func why(_ error: Error) -> String {
        guard let f = error as? APIFailure else { return words.offline }
        return f.isSignedOut ? words.logIn : f.isOffline ? words.offline : f.message
    }
}
