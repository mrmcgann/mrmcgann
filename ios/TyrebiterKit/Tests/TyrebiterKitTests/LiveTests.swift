import Foundation
import Testing
@testable import TyrebiterKit

/// Live prices and our clock (build 25), held to the website's own answers (app.json's toFollow, liveAddress, askAgainIn,
/// lookAgainIn, lookAsWell, bidsNow, inFront, bidSaid and ourClock).
struct LiveRulesTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func rules() throws -> LiveRules { try #require(try Fixture.shared().words.live) }
    static func date(_ j: JSON?) -> Date { Date(timeIntervalSince1970: (j?.number ?? 0) / 1000) }

    static func lots(_ j: JSON?) -> [Followed] {
        list(of: j).map { l in
            Followed(id: Int64(l["id"]?.number ?? 0), rev: l["rev"]?.number.map(Int64.init) ?? 0, status: l["status"]?.string ?? "", method: l["method"]?.string, endsAt: Words.instant(l["ends_at"]?.string))
        }
    }

    static func list(of j: JSON?) -> [JSON] {
        guard case let .array(a)? = j else { return [] }
        return a
    }

    @Test func whatsFollowedAndAskedIsTheWebsites() throws {
        let rules = try Self.rules()
        #expect(rules.most == 60 && rules.wait == 26 && rules.otherwise == 5 && rules.close == 2 && rules.again == [2, 5, 15, 30])
        #expect(Self.list("toFollow").count == 12 && Self.list("liveAddress").count == 12)
        for c in Self.list("toFollow") {
            let got = rules.toFollow(Self.lots(c["list"]), now: Self.date(c["now"]), own: c["own"] == .bool(true))
            #expect(got.map { Double($0.id) } == Self.list(of: c["out"]).compactMap(\.number), "\(c["own"] ?? .null)")
        }
        for c in Self.list("liveAddress") {
            let lots = Self.lots(c["list"]), bids = c["bids"] == .bool(true)
            #expect(LiveRules.address(lots, bids: bids, extra: c["extra"] == .bool(true)) == c["out"]?.string)
            #expect(LiveRules.look(lots, bids: bids) == c["look"]?.string)
        }
        for c in Self.list("askAgainIn") {
            let got = rules.askAgain(after: Int(c["tries"]?.number ?? -1), random: c["random"]?.number ?? -1)
            #expect(abs(got - (c["out"]?.number ?? -1)) < 1e-9, "\(c)")
        }
        for c in Self.list("lookAgainIn") { #expect(rules.lookAgain(Self.lots(c["list"]), now: Self.date(c["now"])) == c["out"]?.number) }
        for c in Self.list("lookAsWell") { #expect(rules.looksAsWell(Self.lots(c["list"]), now: Self.date(c["now"]), tries: Int(c["tries"]?.number ?? 0)) == c["out"]?.bool) }
    }

    @Test func theBidsAndWhosInFrontAreTheWebsites() throws {
        let rows = { (j: JSON?) throws -> [BidRow] in try JSONDecoder().decode([BidRow].self, from: JSONEncoder().encode(j ?? .array([]))) }
        #expect(Self.list("bidsNow").count == 6)
        for c in Self.list("bidsNow") {
            let got = LiveRules.bidsNow(try rows(c["last"]), had: try rows(c["had"])), out = try rows(c["out"])
            #expect(got == out, "\(got.count) and \(out.count)")
        }
        for c in Self.list("inFront") {
            let name = c["name"]?.string, mask = c["mask"]?.string
            #expect(LiveRules.leading(leader: name, mask: mask) == (c["leading"] == .bool(true)), "\(c)")
            #expect(LiveRules.won(winner: name, mask: mask, invoiceId: c["invoice"]?.string) == (c["winner"] == .bool(true)), "\(c)")
        }
        let label = try #require(try Fixture.shared().words.buy).bid["current"]
        for c in Self.list("bidSaid") {
            #expect(Words.bidSaid(label, bid: c["current_bid"]?.number ?? -1, bids: Int(c["bid_count"]?.number ?? -1), tag: c["tag"]?.string) == c["out"]?.string)
        }
    }

    @Test func ourClockIsHeardAsTheWebsiteHearsIt() {
        #expect(Self.list("ourClock").count == 3)
        for heard in Self.list("ourClock") {
            var known: OurClock?
            for a in Self.list(of: heard) {
                known = ClockRules.heard(known, sent: a["sent"]?.number ?? 0, got: a["got"]?.number ?? 0, now: a["now"]?.string, date: a["date"]?.string, cache: a["cache"]?.string)
                let out: JSON? = a["out"]?.isNull == false ? a["out"] : nil
                #expect(known?.low == out?["low"]?.number && known?.high == out?["high"]?.number && known?.ahead == out?["ahead"]?.number, "\(a)")
                #expect(known?.exact == out.map { $0["exact"] == .bool(true) }, "\(a)")
            }
        }
    }

    /// The device's own clock can be minutes out, or put forward: what we say goes, by a clock nobody can set.
    @Test func theTimeIsOursNotTheDevices() {
        let steady = Box(50_000.0), device = Date(timeIntervalSince1970: 1_700_000_000)
        let clock = ServerClock(steady: { steady.value }, device: { device })
        #expect(clock.now == device && !clock.sure)
        // asked at 49.9 s and answered 100 ms later, half-way through the second
        clock.heard(["x-now": "1800000000540 1800000000560"], sent: 49_900)
        #expect(clock.sure && abs(clock.now.timeIntervalSince1970 - 1_800_000_000.6) < 0.06)
        // the second it's in began 600 ms ago, by the device's own clock
        #expect(abs(clock.second.timeIntervalSince(device) + 0.59) < 0.06)
        steady.value += 3_600_000
        #expect(abs(clock.now.timeIntervalSince1970 - 1_800_003_600.6) < 0.06)
    }

    /// Part of a second left is a second left: it never says nothing's left while it's open.
    @Test func theCountdownRoundsUp() {
        let ends = "2027-06-15T09:00:00Z", at = Words.instant(ends)!
        #expect(Words.countdown(ends, now: at.addingTimeInterval(-0.2)) == "0m 01s" && Words.countdown(ends, now: at) == "Ended")
        #expect(Words.countdown(ends, now: at.addingTimeInterval(-60)) == "1m 00s" && Words.timeLeft(seconds: Words.secondsLeft(at, now: at.addingTimeInterval(-61.5))) == "1 minute, 2 seconds")
    }
}

/// Something a test changes from more than one place.
final class Box<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var held: T
    init(_ value: T) { held = value }
    var value: T {
        get { lock.withLock { held } }
        set { lock.withLock { held = newValue } }
    }
}

/// The live service and the API, pretended: `/api/live` answers when there's news (or as it's told to), `/api/lots/live` at once.
private final class LiveAnswers: Transport, @unchecked Sendable {
    enum Mode { case told, away, stuck, empty }
    let mode: Box<Mode>
    /// Each listing's copy as it is now.
    let rev = Box<Int64>(1)
    let asked = Box<[String]>([])
    /// How many questions it's keeping waiting now, and how many were let go of.
    let holding = Box(0)
    let dropped = Box(0)
    /// Looking says nothing's new, whatever is: only being told does.
    let blind = Box(false)

    init(_ mode: Mode) { self.mode = Box(mode) }

    var paths: [String] { asked.value }
    func count(_ start: String) -> Int { paths.filter { $0.hasPrefix(start) }.count }

    private func body(_ url: URL) -> Data {
        // one listing's asked about in these: news when there's a newer copy than theirs
        let theirs = Int64(url.query?.split(separator: ".").dropFirst().first?.prefix(while: \.isNumber) ?? "") ?? 0, now = rev.value
        return Data((theirs < now ? #"{"now":1,"lots":[{"id":7,"rev":\#(now),"status":"live","current_bid":\#(now * 100),"bid_count":\#(now),"leader":"Lusa Tino"}]}"# : #"{"now":1,"lots":[]}"#).utf8)
    }

    private func newer(_ url: URL) -> Bool { !String(decoding: body(url), as: UTF8.self).hasSuffix("[]}") }

    func send(_ request: APIRequest) async throws -> (Data, Int) {
        asked.value.append(request.path)
        if request.url.path == "/api/lots/live" { return (blind.value ? Data(#"{"now":1,"lots":[]}"#.utf8) : body(request.url), 200) }
        holding.value += 1
        defer { holding.value -= 1 }
        do {
            while true {
                switch mode.value {
                case .away: throw Offline()
                case .empty: return (Data(#"{"now":1,"lots":[]}"#.utf8), 200)
                case .stuck: try await Task.sleep(for: .seconds(30))
                case .told: if newer(request.url) { return (body(request.url), 200) }
                }
                try await Task.sleep(for: .milliseconds(5))
            }
        } catch is CancellationError {
            dropped.value += 1
            throw CancellationError()
        }
    }
}

/// Following what's on a screen, with the waits made small. How long things take is by a clock the test moves (`steady`), so a busy
/// machine changes nothing.
@MainActor
@Suite(.serialized)
struct LivePricesTests {
    private static let quick = LiveRules(most: 60, wait: 60, gap: 0.02, near: 120, close: 0.03, otherwise: 0.06, again: [10, 20], soon: 60)
    private let steady = Box(50_000.0)

    private func api(_ service: any Transport, sure: Bool = true) -> TyrebiterAPI {
        let steady = steady, clock = ServerClock(steady: { steady.value }, device: { Date() })
        if sure { clock.heard(["x-now": Self.now], sent: steady.value) }
        return TyrebiterAPI(site: URL(string: "https://tyrebiter.test")!, transport: service, clock: clock)
    }

    /// Follows one listing until `enough`, and says what it was told.
    private func follow(_ service: LiveAnswers, sure: Bool = true, own: Bool = true, extra: Bool = false, endsIn: TimeInterval = 3600, seconds: Double = 60,
                        until enough: @escaping ([LiveState]) -> Bool) async -> [LiveState] {
        let api = api(service, sure: sure)
        let live = LivePrices(api: api, rules: Self.quick, random: { 0.5 })
        let told = Box<[LiveState]>([])
        let ends = api.clock.now.addingTimeInterval(endsIn)
        let going = Task { @MainActor in
            await live.follow(own: own, extra: extra, lots: { [Followed(id: 7, rev: told.value.last?.rev ?? 0, status: "live", method: "auction", endsAt: ends)] },
                              news: { told.value += $0 })
        }
        let began = ContinuousClock.now
        while !enough(told.value), ContinuousClock.now - began < .seconds(seconds) { try? await Task.sleep(for: .milliseconds(5)) }
        going.cancel()
        await going.value
        return told.value
    }

    private static var now: String { let t = Int64(Date().timeIntervalSince1970 * 1000); return "\(t) \(t)" }

    /// Told as soon as there's something new, and asked again from the copy it was told; nothing's looked for meanwhile.
    @Test func itsToldAsItHappens() async {
        let service = LiveAnswers(.told)
        let told = await follow(service) { got in
            if got.count == 1 { service.rev.value = 2 }
            return got.count >= 2
        }
        #expect(told.map(\.rev) == [1, 2] && told.last?.currentBid == 200 && told.last?.leader == "Lusa Tino")
        #expect(service.paths.prefix(2) == ["/api/live?l=7.0", "/api/live?l=7.1"] && service.count("/api/lots/live") == 0)
        // and it's let go of with the screen
        let after = service.paths.count
        try? await Task.sleep(for: .milliseconds(80))
        #expect(service.paths.count == after && service.dropped.value <= 1)
    }

    /// Not sure what time it is yet: it asks what's so now first, once, whatever that says.
    @Test func itLooksFirstWhileItIsntSureOfTheTime() async {
        let service = LiveAnswers(.told)
        let told = await follow(service, sure: false) { _ in service.count("/api/live") >= 1 }
        #expect(told.first?.rev == 1 && service.paths.first == "/api/lots/live?l=7.0" && service.paths.dropFirst().first == "/api/live?l=7.1")
    }

    /// It can't be told: it looks for itself every little while, and asks again to be told in ten seconds, then twenty. Once it's told
    /// again it stops looking.
    @Test func itLooksForItselfWhileItCantBeTold() async {
        let service = LiveAnswers(.away)
        let looks = { service.count("/api/lots/live") }, asks = { service.count("/api/live") }
        var step = 0, before = 0, since = ContinuousClock.now
        let told = await follow(service) { got in
            switch step {
            case 0 where looks() >= 3:
                #expect(asks() == 1 && service.paths.first == "/api/live?l=7.0" && got.map(\.rev) == [1])
                service.rev.value = 2
            case 1 where got.last?.rev == 2:
                #expect(asks() == 1)
                steady.value += 10_000
            // (it's looking again, so when it's next to ask has been settled)
            case 2 where asks() == 2 && service.paths.last?.hasPrefix("/api/lots/live") == true:
                before = looks()
                steady.value += 10_000
            case 3 where looks() >= before + 3:
                #expect(asks() == 2)
                service.mode.value = .told
                steady.value += 10_000
            case 4 where service.holding.value == 1:
                service.blind.value = true
                service.rev.value = 3
            case 5 where got.last?.rev == 3 && asks() == 4:
                before = looks()
                since = .now
            case 6 where ContinuousClock.now - since > .milliseconds(250):
                return true
            default:
                return false
            }
            step += 1
            return false
        }
        #expect(told.map(\.rev) == [1, 2, 3] && asks() == 4 && looks() == before, "step \(step)")
    }

    /// Once it couldn't be told it looks as well while it waits, until it has been again: whoever's keeping it waiting may be stuck.
    @Test func onceItCouldntBeToldItLooksAsWell() async {
        let service = LiveAnswers(.away)
        let asks = { service.count("/api/live") }
        var step = 0
        let told = await follow(service) { got in
            switch step {
            case 0 where got.count == 1:
                service.mode.value = .stuck
                steady.value += 10_000
            // (waiting to be told again, by something that never will: each new price is found all the same)
            case 1 where asks() == 2 && service.holding.value == 1: service.rev.value = 2
            case 2 where got.last?.rev == 2 && asks() == 3 && service.holding.value == 1: service.rev.value = 3
            case 3 where got.last?.rev == 3: return true
            default: return false
            }
            step += 1
            return false
        }
        #expect(told.map(\.rev) == [1, 2, 3], "step \(step)")
    }

    /// "Nothing new" at once isn't being kept waiting for news: whoever's saying so isn't who should be.
    @Test func anAnswerThatDidntWaitIsntBeingTold() async {
        let service = LiveAnswers(.empty)
        _ = await follow(service) { _ in service.count("/api/lots/live") >= 3 }
        #expect(service.count("/api/live") == 1 && service.count("/api/lots/live") >= 3)
    }

    /// In an auction's last two minutes it looks as well as waiting, since a live service that's stuck can't say that it is.
    @Test func inTheLastMinutesItLooksAsWell() async {
        let service = LiveAnswers(.stuck)
        let told = await follow(service, endsIn: 90) { got in
            if got.count == 1 { service.rev.value = 2 }
            return got.count >= 2
        }
        #expect(told.map(\.rev) == [1, 2] && service.count("/api/lots/live") >= 2 && service.dropped.value >= 1)
        // with hours to go it only waits
        let patient = LiveAnswers(.stuck)
        #expect(await follow(patient, endsIn: 7200, seconds: 0.3) { _ in false }.isEmpty)
        #expect(patient.count("/api/lots/live") == 0)
    }

    /// A list anybody has follows only what closes within the hour; a member's own, all of it.
    @Test func aListFollowsWhatsClosing() async {
        let service = LiveAnswers(.told)
        #expect(await follow(service, own: false, endsIn: 7200, seconds: 0.2) { _ in false }.isEmpty && service.paths.isEmpty)
        #expect(await follow(service, own: false, extra: true, endsIn: 1800) { !$0.isEmpty }.count == 1 && service.paths.first == "/api/live?l=7.0&x=1")
    }

    /// The cards on a screen are asked about together, once they've settled; each hears of its own; and none are once they've gone, or
    /// nobody's looking.
    @Test func theCardsOnAScreen() async throws {
        let service = LiveAnswers(.told)
        let cards = CardPrices(LivePrices(api: api(service), rules: Self.quick, random: { 0.5 }))
        let soon = { (id: Int64, minutes: Double) -> CardLot in
            var l = CardLot(id: id, title: "x", status: "live", category: "cars")
            l.method = "auction"
            l.endsAt = Date().addingTimeInterval(minutes * 60).ISO8601Format()
            return l
        }
        let seven = cards.show(soon(7, 20)), later = cards.show(soon(9, 300))
        await until { seven.live != nil }
        #expect(seven.live?.rev == 1 && later.live == nil && service.paths.first == "/api/live?l=7.0&x=1")
        #expect(soon(7, 20).now(seven.live).bidCount == 1)
        // the same one twice on a screen is one card to us, till the last of it's gone
        #expect(cards.show(soon(7, 20)) === seven)
        cards.hide(7)
        service.rev.value = 2
        await until { seven.live?.rev == 2 }
        #expect(seven.live?.rev == 2)
        await until { service.holding.value == 1 }
        cards.active = false
        await until { service.holding.value == 0 }
        let quiet = service.paths.count
        service.rev.value = 3
        try await Task.sleep(for: .milliseconds(120))
        #expect(service.paths.count == quiet && seven.live?.rev == 2)
        cards.active = true
        await until { seven.live?.rev == 3 }
        #expect(seven.live?.rev == 3)
        await until { service.holding.value == 1 }
        cards.hide(7)
        cards.hide(9)
        await until { service.holding.value == 0 }
        let over = service.paths.count
        try await Task.sleep(for: .milliseconds(120))
        #expect(service.paths.count == over)
    }

    private func until(_ so: () -> Bool) async {
        let began = ContinuousClock.now
        while !so(), ContinuousClock.now - began < .seconds(60) { try? await Task.sleep(for: .milliseconds(5)) }
    }

    /// A seller's own listing: its price, bids and close as they change, and when the rest of the page is worth reading again.
    @Test func aSellersOwnListing() throws {
        struct Answer: Decodable { var listings: [MyListing] }
        let all = try JSONDecoder().decode(Answer.self, from: try Fixture.api("seller-listings.json")).listings
        var l = try #require(all.first { $0.id == 10717 })
        #expect(l.status == "live" && l.followed.canMove && l.bidCount == 1)
        let rows = #"[{"amount":22000,"created_at":"2026-12-18T10:00:00Z","is_auto":false,"bidder_mask":"Lusa Tino"}]"#
        var next = LiveState(id: 10717, status: "live", currentBid: 22_000, bidCount: 2, endsAt: l.endsAt)
        next.rev = 5
        next.bids = try JSONDecoder().decode([BidRow].self, from: Data(rows.utf8))
        var more = l.apply(next)
        #expect(!more && l.currentBid == 22_000 && l.bidCount == 2 && l.bids.first?.bidder == "Lusa Tino" && l.rev == 5)
        // an older copy, or another listing's, changes nothing
        next.rev = 4
        next.currentBid = 1
        more = l.apply(next)
        #expect(!more && l.currentBid == 22_000)
        next.rev = 6
        next.id = 1
        more = l.apply(next)
        #expect(!more && l.currentBid == 22_000)
        // sold: who to is read with the rest
        next.id = 10717
        next.status = "sold"
        next.soldPrice = 22_000
        more = l.apply(next)
        #expect(more && l.status == "sold" && l.shownPrice == 22_000)
    }

    /// The news as the live service gives it.
    @Test func theNewsAsItsSent() throws {
        let news = try JSONDecoder().decode(LiveNews.self, from: try Fixture.api("live-news.json")).lots
        #expect(news.map(\.id) == [10599, 10760] && news[0].currentBid == 6250 && news[0].leader == "Bilohi Trkuoduo" && news[0].bids?.count == 5)
        #expect(news[1].left == 9 && news[1].bids == [] && news[1].leader == nil)
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-bid.json"))
        var box = BidBox(live: LiveState(l.lot, l.trade), startPrice: l.lot.startPrice ?? 0)
        #expect(box.leading(mask: "Seelh Nvmtem") && box.apply(news[0]) && !box.leading(mask: "Seelh Nvmtem") && box.minNext == 6300)
        #expect(LiveRules.bidsNow(news[0].bids ?? [], had: l.history).map(\.amount) == [6250, 6000, 5750, 5500, 5000])
        #expect(LiveRules.theirs(news[0].bids, mask: "Seelh Nvmtem") == 6000 && LiveRules.theirs(news[0].bids, mask: nil) == 0 && LiveRules.theirs(nil, mask: "x") == 0)
    }

    /// One that's kept waiting on purpose says nothing about whether we're answering, and is sent once.
    @Test func oneThatsHeldSaysNothingAboutUs() async throws {
        let shared = try Fixture.shared()
        let service = LiveAnswers(.away)
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.test")!, transport: SteadyTransport(service, steady: Steady(words: try #require(shared.words.steady))))
        await #expect(throws: (any Error).self) { try await api.hear("/api/live?l=7.0", within: 1) }
        #expect(service.paths == ["/api/live?l=7.0"])
    }
}
