import Foundation
import Observation

/// Live prices (build 25): a screen that's showing a listing asks what's newer than what it has, and is kept waiting until
/// there's something, so a bid is on it as soon as it's made (GET /api/live). When it can't be told it looks for itself every few
/// seconds. The numbers are shared.json's words.live and the rules the website's (src/lib/livePrices.ts), held to its answers by
/// app.json's toFollow, liveAddress, askAgainIn, lookAgainIn, lookAsWell, bidsNow and inFront.
public struct LiveRules: Decodable, Sendable, Hashable {
    /// The most listings followed in one go.
    public var most: Int
    /// An answer that hasn't come in this long (seconds) isn't coming.
    public var wait: Double
    /// At least this long from one answer to asking again.
    public var gap: Double
    /// Looking for itself: every `close` seconds for one that closes within `near`, else every `otherwise`.
    public var near: Double
    public var close: Double
    public var otherwise: Double
    /// And it asks to be told again after so many seconds, the last of these over and over.
    public var again: [Double]
    /// In a list, a listing's followed once it closes within this many minutes.
    public var soon: Double

    enum CodingKeys: String, CodingKey {
        case most, wait, gap, near, close, again, soon
        case otherwise = "else"
    }

    /// toFollow(): all of a screen's listings that can move (a member's own lists), or in a list anybody has, the ones closing
    /// within the hour; the soonest first when there are more than can be asked about at once, always in the order of their numbers.
    public func toFollow(_ list: [Followed], now: Date, own: Bool) -> [Followed] {
        var seen: Set<Int64> = []
        let ends = { (l: Followed) -> Double in l.endsAt?.timeIntervalSince1970 ?? .infinity }
        return Array(list.filter { $0.canMove && (own || ends($0) - now.timeIntervalSince1970 < soon * 60) && seen.insert($0.id).inserted }
            .sorted { ends($0) == ends($1) ? $0.id < $1.id : ends($0) < ends($1) }
            .prefix(most))
            .sorted { $0.id < $1.id }
    }

    /// liveAddress(): each listing's number and the copy the screen has. `bids`: with its last ten; `extra`: something the screen
    /// can do without, the first to go when we're full.
    public static func address(_ list: [Followed], bids: Bool = false, extra: Bool = false) -> String {
        "/api/live?l=\(list.sorted { $0.id < $1.id }.map { "\($0.id).\(max(0, $0.rev))" }.joined(separator: ","))\(bids ? "&h=1" : "")\(extra ? "&x=1" : "")"
    }

    /// lookAddress(): the same question answered at once, by the API itself.
    public static func look(_ list: [Followed], bids: Bool = false) -> String {
        address(list, bids: bids).replacingOccurrences(of: "/api/live", with: "/api/lots/live")
    }

    /// askAgainIn(): how long until it asks to be told again, after `tries` that didn't get anywhere (`random`, 0 to 1).
    public func askAgain(after tries: Int, random: Double) -> Double {
        again.isEmpty ? otherwise : again[min(max(1, tries), again.count) - 1] * (0.75 + random / 2)
    }

    /// lookAgainIn(): and how long until it next looks for itself meanwhile, by what's closing soonest.
    public func lookAgain(_ list: [Followed], now: Date) -> Double {
        list.contains { l in l.endsAt.map { $0.timeIntervalSince(now) < near } ?? false } ? close : otherwise
    }

    /// lookAsWell(): whether it looks for itself as well while it waits to be told: in an auction's last two minutes, and once it
    /// couldn't be told (`tries`), until it has been again.
    public func looksAsWell(_ list: [Followed], now: Date, tries: Int) -> Bool { tries > 0 || lookAgain(list, now: now) <= close }

    /// bidsNow(): a listing's bids as they are now: the last ten, as we're told them, then the older ones the screen has.
    public static func bidsNow(_ last: [BidRow], had: [BidRow]) -> [BidRow] {
        guard last.count >= 10, let oldest = Words.instant(last.last?.createdAt) else { return last }
        return last + had.filter { Words.instant($0.createdAt).map { $0 < oldest } ?? false }
    }

    /// The most of the member's own among a listing's last bids: past what they'd bid as far as this screen knows, they've bid from
    /// somewhere else (their watch, with this open on their iPad).
    public static func theirs(_ last: [BidRow]?, mask: String?) -> Double {
        guard let mask else { return 0 }
        return (last ?? []).filter { $0.bidderMask == mask }.map(\.amount).max() ?? 0
    }

    /// isLeading(): whether the member's the one in front, by the name their own bids go by on it (`mask`).
    public static func leading(leader: String?, mask: String?) -> Bool { mask != nil && leader == mask }

    /// isWinner(): whether it went to them, by that or by their purchase.
    public static func won(winner: String?, mask: String?, invoiceId: String?) -> Bool { invoiceId != nil || (mask != nil && winner == mask) }
}

/// What following needs to know of a listing.
public struct Followed: Sendable, Hashable {
    public var id: Int64
    /// The number of the copy the screen has.
    public var rev: Int64
    public var status: String
    public var method: String?
    public var endsAt: Date?

    public init(id: Int64, rev: Int64, status: String, method: String?, endsAt: Date?) {
        self.id = id
        self.rev = rev
        self.status = status
        self.method = method
        self.endsAt = endsAt
    }

    /// canMove(): its price can still change by itself. (An asking price doesn't.) Followed until its result's in, not just until
    /// its time's up.
    public var canMove: Bool { status == "live" && method != "classified" }
}

extension CardLot {
    /// The copy this screen has, for following it.
    public var followed: Followed { Followed(id: id, rev: rev, status: status, method: method, endsAt: Words.instant(endsAt)) }
}

/// What's newer than what a screen has: each listing as it is now.
struct LiveNews: Decodable {
    var lots: [LiveState]

    enum CodingKeys: String, CodingKey { case lots }

    init(from decoder: Decoder) throws {
        lots = try decoder.container(keyedBy: CodingKeys.self).decode([LiveState].self, forKey: .lots)
    }
}

extension TyrebiterAPI {
    /// Asked, and kept waiting until something's changed (GET /api/live): none when nothing has for twenty seconds.
    func hear(_ path: String, within seconds: Double) async throws -> [LiveState] {
        var ask = APIRequest(method: "GET", url: try url(path), once: true)
        ask.held = true
        ask.seconds = seconds
        let (data, status) = try await transport.send(ask)
        guard status == 200 else { throw APIError.http(status) }
        return try JSONDecoder().decode(LiveNews.self, from: data).lots
    }

    /// The same question, answered at once (GET /api/lots/live).
    func look(_ path: String) async throws -> [LiveState] {
        try JSONDecoder().decode(LiveNews.self, from: try await get(path, once: true)).lots
    }
}

/// Follows what a screen shows, as the website does (web/src/app/core/live.ts): one question at a time, kept waiting until
/// something's changed, then asked again. When it can't be told it looks for itself every few seconds, and tries again to be told in
/// a while, looking as well until it has been; in an auction's last two minutes it always does both, since a live service that's stuck
/// can't say that it is.
@MainActor
public final class LivePrices {
    private let api: TyrebiterAPI
    public let rules: LiveRules
    private let random: () -> Double
    /// After it couldn't be told: how many times, and when to ask again (by the steady clock). What a screen can do without is
    /// turned away sooner, so that's kept apart.
    private var away: [Bool: (tries: Int, until: Double)] = [:]

    public init(api: TyrebiterAPI, rules: LiveRules, random: @escaping () -> Double = { Double.random(in: 0...1) }) {
        self.api = api
        self.rules = rules
        self.random = random
    }

    /// Until the task it's in is cancelled (a screen that's gone, or that nobody's looking at). `lots`: what's on the screen, each
    /// with the copy it has, as it is each time it's asked.
    public func follow(own: Bool = false, bids: Bool = false, extra: Bool = false, lots: @MainActor () -> [Followed], news: @MainActor ([LiveState]) -> Void) async {
        let clock = api.clock
        var looked = false
        while !Task.isCancelled {
            let list = rules.toFollow(lots(), now: clock.now, own: own)
            if list.isEmpty {
                await rest(60)
                continue
            }
            // (while it isn't sure what time it is, it asks what's so now, once, before it waits to be told what's next)
            let began = clock.steady(), sure = clock.sure
            let may = away[extra].map { began >= $0.until } ?? true
            let hear = may && (sure || looked)
            looked = !sure
            do {
                let (docs, told) = hear ? try await heard(list, bids: bids, extra: extra) : (try await api.look(LiveRules.look(list, bids: bids)), false)
                if Task.isCancelled { return }
                if !docs.isEmpty { news(docs) }
                let took = (clock.steady() - began) / 1000
                if !hear {
                    await rest(may ? rules.gap : rules.lookAgain(rules.toFollow(lots(), now: clock.now, own: own), now: clock.now))
                } else if !told || !docs.isEmpty || took >= rules.gap {
                    // told (or found by looking while it waited): not more often than anyone could read
                    if told { away[extra] = nil }
                    await rest(rules.gap - took)
                } else {
                    // "nothing new" at once isn't being kept waiting for news: whoever's saying it isn't who should be
                    putOff(extra)
                }
            } catch {
                if Task.isCancelled { return }
                if hear { putOff(extra) } else { await rest(rules.lookAgain(list, now: clock.now)) }
            }
        }
    }

    /// What it follows of these now, by their numbers: when that changes, what's following is started again.
    public func following(_ list: [Followed], own: Bool) -> [Int64] { rules.toFollow(list, now: api.clock.now, own: own).map(\.id) }

    private func putOff(_ extra: Bool) {
        let tries = (away[extra]?.tries ?? 0) + 1
        away[extra] = (tries, api.clock.steady() + rules.askAgain(after: tries, random: random()) * 1000)
    }

    private func rest(_ seconds: Double) async { try? await Task.sleep(for: .seconds(max(0, seconds))) }

    /// Told what's changed; or, when it looks as well (lookAsWell()), found by looking while it waits.
    private func heard(_ list: [Followed], bids: Bool, extra: Bool) async throws -> (docs: [LiveState], told: Bool) {
        let api = api, rules = rules, tries = away[extra]?.tries ?? 0
        return try await withThrowingTaskGroup(of: (docs: [LiveState], told: Bool).self) { either in
            either.addTask { (try await api.hear(LiveRules.address(list, bids: bids, extra: extra), within: rules.wait), true) }
            either.addTask {
                while true {
                    try await Task.sleep(for: .seconds(rules.otherwise))
                    if !rules.looksAsWell(list, now: api.clock.now, tries: tries) { continue }
                    if let found = try? await api.look(LiveRules.look(list, bids: bids)), !found.isEmpty { return (found, false) }
                }
            }
            defer { either.cancelAll() }
            return try await either.next() ?? ([], true)
        }
    }
}

/// What a card's listing has come to since the screen was given it: nil until something has.
@MainActor
@Observable
public final class CardNews {
    public fileprivate(set) var live: LiveState?
    @ObservationIgnored fileprivate var lot: CardLot
    @ObservationIgnored fileprivate var shown = 0

    fileprivate init(_ lot: CardLot) { self.lot = lot }
}

/// The cards in lists anybody has (search, the home screen, a store): an auction that's closing within the hour changes on its card
/// as people bid. All that are on the screen are asked about in one question, and it's one a list can do without: the first to go
/// when there are too many of us.
@MainActor
public final class CardPrices {
    private let prices: LivePrices?
    private var cards: [Int64: CardNews] = [:]
    private var going: Task<Void, Never>?
    private var settling: Task<Void, Never>?
    private var asked: [Int64] = []
    /// Whether anybody's looking at the app.
    public var active = true { didSet { if active != oldValue { settle() } } }

    public init(_ prices: LivePrices?) { self.prices = prices }

    /// A card's on the screen; `hide` once it isn't. `again`: what it was given last time it was, so it's back as it was left.
    public func show(_ lot: CardLot, again: CardNews? = nil) -> CardNews {
        let one = cards[lot.id] ?? again ?? CardNews(lot)
        if lot.rev >= one.lot.rev { one.lot = lot }
        one.shown += 1
        cards[lot.id] = one
        settle()
        return one
    }

    public func hide(_ id: Int64) {
        guard let one = cards[id] else { return }
        one.shown -= 1
        if one.shown == 0 { cards[id] = nil }
        settle()
    }

    private var followed: [Followed] { cards.values.map { $0.lot.now($0.live).followed } }

    /// Cards come and go a row at a time: looked at once they have.
    private func settle() {
        guard prices != nil, settling == nil else { return }
        settling = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(50))
            self?.settled()
        }
    }

    private func settled() {
        settling = nil
        guard let prices, active, !cards.isEmpty else {
            going?.cancel()
            going = nil
            return
        }
        let now = prices.following(followed, own: false)
        if going != nil && now == asked { return }
        going?.cancel()
        asked = now
        going = Task { [weak self] in
            await prices.follow(extra: true, lots: { self?.followed ?? [] }, news: { docs in
                for d in docs { self?.cards[d.id]?.live = d }
            })
        }
    }
}
