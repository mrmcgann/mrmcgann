import Foundation
import Testing
@testable import TyrebiterKit

/// When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner held to the website's rules
/// (app.json's appBanner, statusPageFor, serverNow, readHealth, appReach and troubled cases), its words, and Reach
/// finding out, with the network pretended.
struct ReachTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func words() throws -> ReachWords { try #require(try Fixture.shared().words.status) }

    @Test func theBannerIsTheWebsites() throws {
        let words = try Self.words()
        #expect(Self.list("appBanner").count >= 40)
        for c in Self.list("appBanner") {
            let now = Date(timeIntervalSince1970: (c["now"]?.number ?? 0) / 1000)
            let got = ReachLines.banner(status: c["status"], notice: c["notice"], now: now, words: words)
            #expect(got.title == c["out"]?["title"]?.string && got.line == c["out"]?["line"]?.string, "\(c)")
        }
    }

    @Test func theRestOfTheRulesAreTheWebsites() {
        for c in Self.list("statusPageFor") {
            #expect(ReachLines.statusPage(for: c["url"]?.string ?? "")?.absoluteString == c["out"]?.string, "\(c)")
        }
        for c in Self.list("serverNow") {
            let fallback = Date(timeIntervalSince1970: (c["fallback"]?.number ?? 0) / 1000)
            let got = ReachLines.serverNow(date: c["date"]?.string, age: c["age"]?.string, fallback: fallback)
            #expect(abs(got.timeIntervalSince1970 * 1000 - (c["out"]?.number ?? -1)) < 0.5, "\(c)")
        }
        #expect(Self.list("readHealth").count >= 10)
        for c in Self.list("readHealth") {
            #expect(ReachLines.health(status: Int(c["status"]?.number ?? -1), body: Data((c["body"]?.string ?? "").utf8)).rawValue == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("appReach").count == 10)
        for c in Self.list("appReach") {
            let saw = ApiSaw(rawValue: c["health"]?.string ?? "")!
            #expect(ReachLines.reach(saw, pageAnswered: c["answered"] == .bool(true)).rawValue == c["out"]?.string, "\(c)")
        }
        for c in Self.list("troubled") {
            #expect(ReachLines.troubled(Int(c["status"]?.number ?? -1)) == (c["out"] == .bool(true)), "\(c)")
        }
    }

    /// What's across the top: what's wrong, how old what's on the screen is, and what can be pressed.
    @Test func whatsAcrossTheTopIsTheWebsites() throws {
        let words = try Self.words(), old = try #require(try Fixture.shared().words.steady).old
        #expect(Self.list("appTop").count == 12)
        for c in Self.list("appTop") {
            let banner = c["banner"]?["title"]?.string.map { ReachBanner(title: $0, line: c["banner"]?["line"]?.string) }
            let state: Reach.State = c["found"]?.string == "down" ? .down(try #require(banner)) : c["found"]?.string == "offline" ? .offline : .fine
            let got = ReachLines.top(state, from: c["from"]?.number.map { Date(timeIntervalSince1970: $0 / 1000) }, now: Date(timeIntervalSince1970: (c["now"]?.number ?? 0) / 1000),
                                     minutes: old, words: words) { _ in c["said"]?.string ?? "" }
            let out: JSON? = c["out"]?.isNull == false ? c["out"] : nil
            #expect((got == nil) == (out == nil), "\(c)")
            #expect(got?.title == out?["title"]?.string && got?.line == out?["line"]?.string && got?.old == out?["old"]?.string && got?.press?.rawValue == out?["press"]?.string, "\(c)")
        }
    }

    @Test func theWordsAreTheWebsites() throws {
        let w = try Self.words()
        #expect(w.unreachable == "We can't reach Tyrebiter right now" && w.tryAgain == "Try again in a few minutes." && w.link == "See what's happening ›")
        #expect(w.staleState == "Tyrebiter may not be working properly" && w.staleMinutes == 15 && w.pageStates["major"] == "Tyrebiter isn't working properly")
        #expect(w.postStatuses["incident"]?.first?.label == "Looking into it" && w.times == ReachWords.Times(gap: 10, again: [1, 2, 4, 8, 15, 30], timeout: 10))
        #expect(w.offline == "You're offline" && w.offlineLine == "We'll carry on once you're connected again." && w.reload == "Load it again" && w.from.contains("{time}"))
    }

    @Test func theConfigSaysWhereTheStatusPageIs() throws {
        let c = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.0.0"},"status":"https://status.tyrebiter.com.au"}"#.utf8))
        #expect(c.status?.absoluteString == "https://status.tyrebiter.com.au")
        // none yet, and never anything but a web page of our own
        #expect(try JSONDecoder().decode(AppConfig.self, from: Data(#"{"status":null}"#.utf8)).status == nil)
        #expect(try JSONDecoder().decode(AppConfig.self, from: Data(#"{"status":"javascript:alert(1)"}"#.utf8)).status == nil)
    }

    /// The network, pretended: /api/health, the status page's two files, and each address asked for.
    final class Net: @unchecked Sendable {
        let lock = NSLock()
        var health: (Int, String)? = (503, "<html>Service Unavailable</html>")
        var status: (Int, String, [String: String])?
        var notice: (Int, String)?
        var asked: [String] = []
        /// Something the API answered while it looked (a call that went through in the meantime).
        var during: (@Sendable () async -> Void)?

        func fetch(_ url: URL, _ timeout: TimeInterval) async throws -> (Data, Int, [String: String]) {
            let (health, status, notice, during) = lock.withLock { () -> ((Int, String)?, (Int, String, [String: String])?, (Int, String)?, (@Sendable () async -> Void)?) in
                asked.append(url.absoluteString)
                return (self.health, self.status, self.notice, self.during)
            }
            if url.path.hasSuffix("/api/health") {
                await during?()
                guard let health else { throw URLError(.notConnectedToInternet) }
                return (Data(health.1.utf8), health.0, [:])
            }
            if url.path.hasSuffix("/status.json") {
                guard let status else { throw URLError(.cannotFindHost) }
                return (Data(status.1.utf8), status.0, status.2)
            }
            guard let notice else { throw URLError(.cannotFindHost) }
            return (Data(notice.1.utf8), notice.0, [:])
        }

        var count: Int { lock.withLock { asked.count } }
    }

    static let site = URL(string: "https://tyrebiter.com.au")!
    static let page = URL(string: "https://status.tyrebiter.com.au")!
    static let at = Date(timeIntervalSince1970: 1_797_951_600) // 2026-12-22T15:00:00Z
    static let incident = #"{"at":"2026-12-22T14:59:00+00:00","state":"major","parts":[],"past":[],"current":[{"id":7,"kind":"incident","title":"Bidding isn't working","status":"investigating"}]}"#

    func reach(_ net: Net, clock: @escaping @Sendable () -> Date = { ReachTests.at }) throws -> Reach {
        Reach(site: Self.site, statusPage: Self.page, words: try Self.words(), fetch: { try await net.fetch($0, $1) }, clock: clock, lookAgain: false)
    }

    @Test func tyrebiterDownWhileTheStatusPageAnswersIsTheBannerUntilItsBack() async throws {
        let net = Net()
        net.status = (200, Self.incident, ["date": "Tue, 22 Dec 2026 15:00:00 GMT"])
        net.notice = (200, "null")
        let r = try reach(net)
        let seen = Seen()
        await r.listen { seen.add($0) }
        await r.check()
        #expect(await r.state == .down(ReachBanner(title: "Bidding isn't working", line: "Looking into it.")))
        #expect(net.asked.sorted() == ["https://status.tyrebiter.com.au/notice.json", "https://status.tyrebiter.com.au/status.json", "https://tyrebiter.com.au/api/health"])
        // more trouble while it's up looks no more; an answer from the API takes it away
        await r.saw(status: 503)
        await r.saw(status: 0)
        try await Task.sleep(nanoseconds: 50_000_000)
        #expect(net.count == 3)
        await r.saw(status: 404)
        #expect(await r.state == .fine)
        #expect(seen.all == [.fine, .down(ReachBanner(title: "Bidding isn't working", line: "Looking into it.")), .fine])
        // the app hears the newest change
        var heard: Reach.State?
        for await state in r.changes {
            heard = state
            break
        }
        #expect(heard == .fine)
    }

    @Test func staffsNoticeAndTheServersOwnTime() async throws {
        let net = Net()
        // the page last written a minute ago by its server's clock, though the phone's is a year out
        net.status = (200, #"{"at":"2026-12-22T14:59:00+00:00","state":"ok","current":[]}"#, ["date": "Tue, 22 Dec 2026 15:00:00 GMT", "age": "12"])
        let r = try reach(net, clock: { Date(timeIntervalSince1970: 1_830_000_000) })
        await r.check()
        #expect(await r.state == .down(ReachBanner(title: "We can't reach Tyrebiter right now", line: "Try again in a few minutes.")))
        // without the server's time, the phone's: a year since it was written
        net.status = (200, #"{"at":"2026-12-22T14:59:00+00:00","state":"ok","current":[]}"#, [:])
        await r.check()
        #expect(await r.state == .down(ReachBanner(title: "Tyrebiter may not be working properly", line: "Try again in a few minutes.")))
        // staff's notice first
        net.notice = (200, #"{"title":"Tyrebiter is down for maintenance","body":"Back at 2 pm.","at":null}"#)
        await r.check()
        #expect(await r.state == .down(ReachBanner(title: "Tyrebiter is down for maintenance", line: nil)))
    }

    @Test func theAPIAnsweringIsFineAndNothingAnsweringIsOffline() async throws {
        let net = Net()
        net.status = (200, Self.incident, [:])
        // a check failing, or the clock stopped: the API still answers, so the app works
        for body in [#"{"ok":true}"#, #"{"ok":false,"reason":"check"}"#, #"{"ok":false,"reason":"clock"}"#] {
            net.health = (body.contains("true") ? 200 : 503, body)
            let r = try reach(net)
            await r.check()
            #expect(await r.state == .fine)
        }
        // the database down is as bad as no answer
        net.health = (503, #"{"ok":false,"reason":"database"}"#)
        let r = try reach(net)
        await r.check()
        #expect(await r.state.banner?.title == "Bidding isn't working")
        // nothing answering: the device is offline
        net.health = nil
        net.status = nil
        let off = try reach(net)
        await off.check()
        #expect(await off.state == .offline)
        // the status page not set up (it answers, but not with the page): offline too
        net.status = (404, "Not found", [:])
        await off.check()
        #expect(await off.state == .offline)
        // no status page known at all
        let none = Reach(site: Self.site, statusPage: nil, words: try Self.words(), fetch: { try await net.fetch($0, $1) }, lookAgain: false)
        await none.check()
        #expect(await none.state == .offline)
    }

    @Test func anAnswerWhileItLooksMeansItsBack() async throws {
        let net = Net()
        net.status = (200, Self.incident, [:])
        let r = try reach(net)
        net.during = { await r.saw(status: 200) }
        await r.check()
        #expect(await r.state == .fine)
    }

    @Test func callsThatFailStartACheckNoMoreThanOnceInAWhile() async throws {
        let net = Net()
        net.health = (200, #"{"ok":true}"#)
        let clock = Clock()
        let r = try reach(net, clock: { clock.now })
        let api = TyrebiterAPI(site: Self.site, transport: WatchedTransport(FakeAPI { _ in (503, "") }, reach: r))
        _ = try? await api.home()
        try await until { net.count == 3 }
        #expect(await r.state == .fine)
        // within 10 seconds: no look
        clock.now = Self.at.addingTimeInterval(9)
        _ = try? await api.home()
        try await Task.sleep(nanoseconds: 100_000_000)
        #expect(net.count == 3)
        // after them, a call that couldn't connect looks again
        clock.now = Self.at.addingTimeInterval(11)
        let offline = TyrebiterAPI(site: Self.site, transport: WatchedTransport(FakeAPI { _ in (-1, "") }, reach: r))
        _ = try? await offline.home()
        try await until { net.count == 6 }
        // and answers never look
        let fine = TyrebiterAPI(site: Self.site, transport: WatchedTransport(FakeAPI { _ in (404, "") }, reach: r))
        clock.now = Self.at.addingTimeInterval(120)
        _ = try? await fine.home()
        try await Task.sleep(nanoseconds: 100_000_000)
        #expect(net.count == 6)
    }

    /// While it can't be reached it's looked at again, a little later each time, until it answers.
    @Test func itLooksAgainUntilItsBack() async throws {
        let net = Net()
        net.health = nil
        var words = try Self.words()
        words.times.again = [0.02, 0.04]
        let r = Reach(site: Self.site, statusPage: Self.page, words: words, fetch: { try await net.fetch($0, $1) }, clock: { Self.at }, random: { 0.5 })
        await r.check()
        #expect(await r.state == .offline)
        try await until { net.count >= 12 } // four looks, three questions each
        net.lock.withLock { net.health = (200, #"{"ok":true}"#) }
        for _ in 0..<200 where await r.state != .fine { try await Task.sleep(nanoseconds: 10_000_000) }
        #expect(await r.state == .fine)
        // and then it stops
        let asked = net.count
        try await Task.sleep(nanoseconds: 200_000_000)
        #expect(net.count == asked)
    }

    /// Tyrebiter's own database away: what it has by heart still comes, so an answer isn't taken for everything being back
    /// until it says so; and a last good copy never is.
    @Test func whatItHasByHeartDoesntMeanItsBack() async throws {
        let net = Net()
        net.health = (503, #"{"ok":false,"reason":"database"}"#)
        net.status = (200, Self.incident, [:])
        let r = try reach(net)
        await r.check()
        #expect(await r.state.banner != nil)
        await r.saw(status: 200)
        try await until { net.count == 6 }
        try await Task.sleep(nanoseconds: 50_000_000)
        #expect(await r.state.banner != nil)
        // (a copy, or what the edge kept, says nothing new)
        await r.saw(status: 200, old: true)
        try await Task.sleep(nanoseconds: 50_000_000)
        #expect(net.count == 6)
        net.lock.withLock { net.health = (200, #"{"ok":true}"#) }
        await r.saw(status: 200)
        try await until { net.count == 9 }
        for _ in 0..<200 where await r.state != .fine { try await Task.sleep(nanoseconds: 10_000_000) }
        #expect(await r.state == .fine)
        // all's well, and an old copy comes: it's asked how things are (once in a while)
        let later = try reach(net, clock: { Self.at.addingTimeInterval(60) })
        await later.saw(status: 200, old: true)
        try await until { net.count == 12 }
    }

    /// Waits up to two seconds for something that happens in the background.
    func until(_ done: @Sendable () -> Bool) async throws {
        for _ in 0..<200 where !done() { try await Task.sleep(nanoseconds: 10_000_000) }
        #expect(done())
    }

    final class Seen: @unchecked Sendable {
        private let lock = NSLock()
        private var states: [Reach.State] = []
        func add(_ s: Reach.State) { lock.withLock { states.append(s) } }
        var all: [Reach.State] { lock.withLock { states } }
    }

    final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var at = ReachTests.at
        var now: Date {
            get { lock.withLock { at } }
            set { lock.withLock { at = newValue } }
        }
    }
}
