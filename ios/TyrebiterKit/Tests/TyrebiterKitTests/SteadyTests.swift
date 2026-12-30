import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Testing
@testable import TyrebiterKit

/// Keeping on when an answer doesn't come (build 24): the rules held to the website's (app.json's noAnswer, waitBefore,
/// pressSaid, oldBy and steadyFrom cases), and the transport asking again, giving the last good copy, and sending a press
/// again under the same name, with the network pretended.
struct SteadyTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func words() throws -> SteadyWords { try #require(try Fixture.shared().words.steady) }

    // ---------- the rules ----------

    @Test func theRulesAreTheWebsites() throws {
        let words = try Self.words()
        #expect(Self.list("noAnswer").count >= 25)
        for c in Self.list("noAnswer") {
            let status = Int(c["status"]?.number ?? -1), said = c["said"]
            #expect(SteadyRules.noAnswer(status, said) == c["out"]?["noAnswer"]?.bool, "\(c)")
            #expect(SteadyRules.saysNothing(status, said) == c["out"]?["saysNothing"]?.bool, "\(c)")
            #expect(SteadyRules.pressAgain(status, said) == c["out"]?["pressAgain"]?.bool, "\(c)")
        }
        #expect(Self.list("waitBefore").count == 80)
        for c in Self.list("waitBefore") {
            let list = c["kind"]?.string == "app" ? words.reads : words.presses
            let got = SteadyRules.wait(list, tries: Int(c["tries"]?.number ?? 0), random: c["random"]?.number ?? 0, retryAfter: c["retryAfter"]?.string)
            #expect(got == c["out"]?.number, "\(c)")
        }
        #expect(Self.list("pressSaid").count == 12)
        for c in Self.list("pressSaid") {
            guard case let .array(heard)? = c["heard"] else { Issue.record("no list: \(c)"); continue }
            let got = SteadyRules.pressSaid(heard.map { (status: Int($0["status"]?.number ?? -1), said: $0["said"]) }, unsure: words.unsure)
            #expect(got == c["out"]?.string, "\(c)")
        }
        for c in Self.list("oldBy") {
            #expect(SteadyRules.oldBy(oldCopy: c["oldCopy"]?.string, age: c["age"]?.string) == Int(c["out"]?.number ?? -1), "\(c)")
        }
        let from = try ReachTests.words().from
        #expect(Self.list("steadyFrom").count == 6)
        for c in Self.list("steadyFrom") {
            let at = c["at"]?.number.map { Date(timeIntervalSince1970: $0 / 1000) }
            let got = SteadyRules.fromLine(at, now: Date(timeIntervalSince1970: (c["now"]?.number ?? 0) / 1000), old: words.old, words: from) { _ in c["said"]?.string ?? "" }
            #expect(got == c["out"]?.string, "\(c)")
        }
    }

    @Test func theNamesHeaderIsTheOneSent() throws { #expect(try Self.words().header == APIRequest.nameHeader) }

    // ---------- the network, pretended ----------

    /// What comes back, one after another (the last over and over), each with how long it took; what was asked; and the copies kept.
    final class Net: Transport, @unchecked Sendable {
        enum Back { case answer(Int, String, [String: String] = [:]), nothing, stuck(Double), noNetwork }

        private let lock = NSLock()
        private var backs: [Back]
        private var asked: [APIRequest] = []
        private var copies: [String: (data: Data, at: Date)] = [:]
        private var waited: [Double] = []
        private(set) var now = ReachTests.at

        init(_ backs: Back...) { self.backs = backs }

        var requests: [APIRequest] { lock.withLock { asked } }
        var pauses: [Double] { lock.withLock { waited } }
        var clock: Date { lock.withLock { now } }
        func then(_ next: Back...) { lock.withLock { backs = next } }
        func pass(_ seconds: Double) { lock.withLock { now += seconds } }
        func pause(_ seconds: Double) { lock.withLock { waited.append(seconds); now += seconds } }
        func holds(_ path: String, _ body: String, at: Date) { lock.withLock { copies["https://tyrebiter.com.au" + path] = (Data(body.utf8), at) } }

        func send(_ request: APIRequest) async throws -> (Data, Int) {
            let a = try await answer(request)
            return (a.data, a.status)
        }

        func answer(_ request: APIRequest) async throws -> APIAnswer {
            let back = lock.withLock { () -> Back in
                asked.append(request)
                return backs.count > 1 ? backs.removeFirst() : backs[0]
            }
            switch back {
            // (as the API marks what anyone can see)
            case let .answer(status, body, headers): return APIAnswer(data: Data(body.utf8), status: status, headers: ["cache-control": "public, max-age=0"].merging(headers) { $1 })
            case .nothing: throw Offline()
            case .noNetwork: throw URLError(.notConnectedToInternet)
            case let .stuck(after):
                pass(min(after, request.seconds ?? 20))
                throw Offline()
            }
        }

        func kept(_ request: APIRequest) -> (data: Data, at: Date)? { lock.withLock { copies[request.url.absoluteString] } }
        func keep(_ request: APIRequest, _ data: Data, at: Date) { lock.withLock { copies[request.url.absoluteString] = (data, at) } }
    }

    static let site = URL(string: "https://tyrebiter.com.au")!

    /// The transport with the waits taken off the clock, half way between the least and the most.
    func steady(_ net: Net, away: Bool = false) throws -> (SteadyTransport, Steady) {
        let steady = Steady(words: try Self.words(), clock: { net.clock }, random: { 0.5 }, pause: { net.pause($0) })
        return (SteadyTransport(net, steady: steady, away: { away }), steady)
    }

    func get(_ path: String, token: String? = nil, once: Bool = false) -> APIRequest {
        APIRequest(method: "GET", url: URL(string: path, relativeTo: Self.site)!.absoluteURL, token: token, once: once)
    }

    func press(_ path: String, _ body: String = #"{"a":1}"#) -> APIRequest {
        APIRequest(method: "POST", url: URL(string: path, relativeTo: Self.site)!.absoluteURL, token: "t", body: Data(body.utf8))
    }

    static let busy = #"{"error":"Tyrebiter is very busy right now. Try again in a moment.","code":"busy"}"#

    // ---------- what a screen shows ----------

    @Test func whatAScreenShowsIsAskedForAgainAndThenItSays() async throws {
        // one that didn't come, one that was too busy, then it's there
        let net = Net(.nothing, .answer(503, Self.busy, ["retry-after": "2"]), .answer(200, "{}"))
        let (t, _) = try steady(net)
        let (_, status) = try await t.send(get("/api/me", token: "t"))
        #expect(status == 200 && net.requests.count == 3 && net.pauses == [1, 2])
        #expect(net.requests.map(\.name) == [nil, nil, nil] && net.requests.map(\.seconds) == [nil, nil, nil])
        // never: three tries, then what happened is the screen's to say
        let gone = Net(.nothing)
        let (g, _) = try steady(gone)
        await #expect(throws: (any Error).self) { _ = try await g.send(self.get("/api/me", token: "t")) }
        #expect(gone.requests.count == 3)
        // our own words when there are some
        let busy = Net(.answer(503, Self.busy))
        let (b, _) = try steady(busy)
        let (data, said) = try await b.send(get("/api/home"))
        #expect(said == 503 && String(decoding: data, as: UTF8.self) == Self.busy && busy.requests.count == 3)
        // stuck: no third 20 seconds
        let stuck = Net(.stuck(60))
        let (s, _) = try steady(stuck)
        await #expect(throws: (any Error).self) { _ = try await s.send(self.get("/api/me", token: "t")) }
        #expect(stuck.requests.count == 1)
    }

    @Test func aRefusalIsNeverAskedForAgain() async throws {
        for status in [400, 401, 403, 404, 409, 410, 422] {
            let net = Net(.answer(status, #"{"error":"No."}"#))
            let (t, _) = try steady(net)
            #expect(try await t.send(get("/api/lots/9")).1 == status)
            #expect(net.requests.count == 1)
        }
        // nor is a live price: the next look at it is a moment away
        let net = Net(.nothing)
        let (t, _) = try steady(net)
        await #expect(throws: (any Error).self) { _ = try await t.send(self.get("/api/lots/9/live", once: true)) }
        #expect(net.requests.count == 1)
    }

    @Test func theLastGoodCopyIsGivenWithWhenItsFrom() async throws {
        let net = Net(.answer(200, #"{"n":1}"#), .nothing)
        let (t, steady) = try steady(net)
        // it came, so it's kept
        _ = try await t.send(get("/api/home"))
        #expect(net.kept(get("/api/home"))?.data == Data(#"{"n":1}"#.utf8))
        // an hour later nothing comes: the copy, and the screen says it isn't new
        net.pass(3600)
        let (data, status) = try await t.send(get("/api/home"))
        #expect(status == 200 && String(decoding: data, as: UTF8.self) == #"{"n":1}"#)
        #expect(net.requests.count == 4) // three more tries, all inside six seconds
        #expect(await first(steady) == ReachTests.at)
        // a new one comes: nothing on the screen is old any more
        net.then(.answer(200, #"{"n":2}"#))
        _ = try await t.send(get("/api/home"))
        #expect(await first(steady) == .some(nil))
        // another screen starts with nothing of the last one's, and going back to that one says it again
        net.then(.nothing)
        net.pass(600)
        _ = try await t.send(get("/api/home"))
        let was = try #require(await first(steady))
        #expect(was != nil)
        steady.turned(to: "listing 9")
        #expect(await first(steady) == .some(nil))
        steady.turned(to: "")
        #expect(await first(steady) == .some(was))
    }

    /// The newest of what it told the app.
    func first(_ steady: Steady) async -> Date?? {
        for await at in steady.oldest { return .some(at) }
        return nil
    }

    @Test func aCopyIsGivenInSixSecondsAndStraightAwayOnceWeKnow() async throws {
        // stuck: six seconds, never the usual twenty
        let net = Net(.stuck(60))
        net.holds("/api/home", "{}", at: ReachTests.at.addingTimeInterval(-600))
        let (t, _) = try steady(net)
        #expect(try await t.send(get("/api/home")).1 == 200)
        #expect(net.requests.map(\.seconds) == [6] && net.clock == ReachTests.at.addingTimeInterval(6))
        // we know that nothing's answering: one try, for two
        let known = Net(.stuck(60))
        known.holds("/api/home", "{}", at: ReachTests.at)
        let (k, _) = try steady(known, away: true)
        #expect(try await k.send(get("/api/home")).1 == 200)
        #expect(known.requests.map(\.seconds) == [2] && known.pauses.isEmpty)
        // over a day old: it isn't given
        let old = Net(.nothing)
        old.holds("/api/home", "{}", at: ReachTests.at.addingTimeInterval(-90_000))
        let (o, _) = try steady(old)
        await #expect(throws: (any Error).self) { _ = try await o.send(self.get("/api/home")) }
    }

    @Test func aMembersOwnIsNeverKept() async throws {
        let net = Net(.answer(200, #"{"mine":true}"#))
        let (t, _) = try steady(net)
        _ = try await t.send(get("/api/me", token: "t"))
        #expect(net.kept(get("/api/me")) == nil)
        // nor is anything the API doesn't say is anyone's, asked for by nobody we know
        net.then(.answer(200, "{}", ["cache-control": "private, no-store"]))
        _ = try await t.send(get("/api/me"))
        #expect(net.kept(get("/api/me")) == nil)
        // and one that's kept from being asked for by anyone isn't given to a member's call either
        net.holds("/api/me", "{}", at: ReachTests.at)
        net.then(.nothing)
        await #expect(throws: (any Error).self) { _ = try await t.send(self.get("/api/me", token: "t")) }
    }

    @Test func tyrebitersOwnOldCopySaysHowOldItIs() async throws {
        // the edge's last good copy: nine minutes old
        let net = Net(.answer(200, "{}", ["x-old-copy": "1", "age": "540"]))
        let (t, steady) = try steady(net)
        _ = try await t.send(get("/api/home"))
        #expect(await first(steady) == ReachTests.at.addingTimeInterval(-541))
        // it isn't kept over a newer one of ours
        #expect(net.kept(get("/api/home")) == nil)
        // a minute old isn't worth saying
        let new = Net(.answer(200, "{}", ["x-old-copy": "60"]))
        let (n, quiet) = try self.steady(new)
        _ = try await n.send(get("/api/home"))
        // nor is what isn't on the screen (the app's settings, the ads)
        new.then(.answer(200, "{}", ["x-old-copy": "6000"]))
        _ = try await n.send(APIRequest(method: "GET", url: Self.site.appendingPathComponent("api/ads"), beside: true))
        quiet.turned(to: "listing 9")
        let told = Task { await self.first(quiet) }
        try await Task.sleep(nanoseconds: 50_000_000)
        told.cancel()
        #expect(await told.value == nil)
    }

    // ---------- something pressed ----------

    @Test func aPressIsSentAgainUnderTheSameName() async throws {
        let net = Net(.nothing, .answer(502, "<html>Bad gateway</html>"), .answer(409, #"{"error":"We're still working on that.","code":"running"}"#), .answer(200, #"{"ok":true}"#))
        let (t, _) = try steady(net)
        let (data, status) = try await t.send(press("/api/bid"))
        #expect(status == 200 && String(decoding: data, as: UTF8.self) == #"{"ok":true}"#)
        #expect(net.requests.count == 4 && net.pauses == [0.5, 1, 2])
        let names = Set(net.requests.map { $0.name ?? "none" })
        #expect(names.count == 1 && names.first?.count == 36)
        #expect(net.requests.map(\.seconds) == [35, 35, 35, 35])
        // the next press is another one
        _ = try await t.send(press("/api/bid"))
        #expect(net.requests.last?.name != net.requests.first?.name)
    }

    @Test func aPressNobodyAnsweredKeepsItsName() async throws {
        let net = Net(.nothing)
        let (t, _) = try steady(net)
        let (data, status) = try await t.send(press("/api/bid"))
        let failure = APIFailure.from(data, status: status), words = try Self.words()
        #expect(status == 0 && failure.unanswered && failure.message == words.unsure && failure.code == "unsure")
        #expect(net.requests.count == 5) // sent, then four more times
        let name = net.requests[0].name
        // pressed again a few minutes on: the same one
        net.pass(300)
        net.then(.answer(200, "{}"))
        _ = try await t.send(press("/api/bid"))
        #expect(net.requests.last?.name == name)
        // answered now, so the next is new
        _ = try await t.send(press("/api/bid"))
        #expect(net.requests.last?.name != name)
        // and what was never heard about isn't remembered for good, nor is anything else pressed called the same
        net.then(.nothing)
        _ = try await t.send(press("/api/bid"))
        let second = net.requests.last?.name
        _ = try await t.send(press("/api/bid", #"{"a":2}"#))
        #expect(net.requests.last?.name != second)
        net.pass(601)
        net.then(.answer(200, "{}"))
        _ = try await t.send(press("/api/bid"))
        #expect(net.requests.last?.name != second)
    }

    @Test func aPressWeSaidWasntDoneSaysSo() async throws {
        let net = Net(.answer(503, Self.busy, ["retry-after": "2"]))
        let (t, _) = try steady(net)
        let (data, status) = try await t.send(press("/api/bid"))
        let failure = APIFailure.from(data, status: status)
        #expect(status == 503 && failure.code == "busy" && !failure.unanswered && failure.message.hasPrefix("Tyrebiter is very busy"))
        #expect(net.pauses == [2, 2, 2, 4])
        // the device never got as far as us, so nothing can have been done; once one try might have, we can't say
        let off = Net(.noNetwork)
        let (o, _) = try steady(off)
        let none = try await o.send(press("/api/bid"))
        let said = APIFailure.from(none.0, status: none.1)
        #expect(said.isOffline && !said.unanswered && said.message == APIFailure.offline.message && off.requests.count == 5)
        let once = Net(.noNetwork, .nothing, .noNetwork)
        let (p, _) = try steady(once)
        let some = try await p.send(press("/api/bid"))
        #expect(APIFailure.from(some.0, status: some.1).unanswered)
        // stuck for good: no try begins once twenty seconds have gone
        let stuck = Net(.stuck(100))
        let (s, _) = try steady(stuck)
        _ = try await s.send(press("/api/bid"))
        #expect(stuck.requests.count == 1 && stuck.clock == ReachTests.at.addingTimeInterval(35))
    }

    /// What's typed in an alert has half a minute at most, however often it's sent.
    @Test func aPressWithOnlySoLongStopsInTime() async throws {
        let stuck = Net(.stuck(100))
        let (s, _) = try steady(stuck)
        var typed = press("/api/chats/7")
        typed.within = 25
        _ = try await s.send(typed)
        #expect(stuck.requests.map(\.seconds) == [25] && stuck.clock == ReachTests.at.addingTimeInterval(25))
        // each of these takes five seconds: the second has what's left, and there's no time for a third
        let slow = Net(.stuck(5))
        let (t, _) = try steady(slow)
        typed.within = 14
        _ = try await t.send(typed)
        #expect(slow.requests.map(\.seconds) == [14, 8.5] && slow.pauses == [0.5])
    }

    @Test func whatIsntAPressIsSentOnce() async throws {
        let net = Net(.nothing)
        let (t, _) = try steady(net)
        // a password never goes with a name, nor does a file, nor what the app sends by itself
        await #expect(throws: (any Error).self) { _ = try await t.send(self.press("/api/auth/signin")) }
        let file = APIRequest(method: "POST", url: Self.site.appendingPathComponent("api/listings/photos"), token: "t", body: Data("x".utf8), contentType: "multipart/form-data; boundary=x")
        await #expect(throws: (any Error).self) { _ = try await t.send(file) }
        let seen = APIRequest(method: "POST", url: Self.site.appendingPathComponent("api/ads/seen"), body: Data("{}".utf8), once: true)
        await #expect(throws: (any Error).self) { _ = try await t.send(seen) }
        #expect(net.requests.map(\.name) == [nil, nil, nil])
    }

    /// A copy on the device comes back with when it was kept, by its address alone.
    @Test func copiesAreKeptWithWhenTheyCame() throws {
        let t = URLSessionTransport(copies: URLCache(memoryCapacity: 1_000_000, diskCapacity: 0, diskPath: nil))
        #expect(t.kept(get("/api/home")) == nil)
        t.keep(get("/api/home"), Data("{}".utf8), at: ReachTests.at)
        let kept = try #require(t.kept(get("/api/home")))
        #expect(kept.data == Data("{}".utf8) && kept.at == ReachTests.at)
        #expect(t.kept(get("/api/home?x=1")) == nil)
        // none kept without somewhere to keep them
        let none = URLSessionTransport()
        none.keep(get("/api/home"), Data("{}".utf8), at: ReachTests.at)
        #expect(none.kept(get("/api/home")) == nil)
    }

    /// The same thing pressed twice is the same to the byte, so it's called the same.
    @Test func whatsSentIsWrittenTheSameEachTime() throws {
        let a = try TyrebiterAPI.written(["lotId": 9, "max": 500, "auto": false, "delivery": "pickup"])
        #expect(String(decoding: a, as: UTF8.self) == #"{"auto":false,"delivery":"pickup","lotId":9,"max":500}"#)
    }

    /// Only a 409 about nothing else is the Terms.
    @Test func onlyA409WithoutACodeIsTheTerms() {
        #expect(APIFailure.from(Data(#"{"error":"The Terms have changed."}"#.utf8), status: 409).isTerms)
        #expect(!APIFailure.from(Data(#"{"error":"We're still working on that.","code":"running"}"#.utf8), status: 409).isTerms)
        #expect(!APIFailure.from(Data(#"{"error":"No."}"#.utf8), status: 400).isTerms)
    }

    /// A call through the whole of it: the API, keeping on, and what it tells Reach.
    @Test func theAPIAsksAgainThroughReach() async throws {
        let net = Net(.answer(200, "[]"), .nothing, .nothing, .answer(200, #"{"stores":[]}"#))
        let steady = Steady(words: try Self.words(), clock: { net.clock }, random: { 0.5 }, pause: { net.pause($0) })
        let looked = ReachTests.Net()
        let reach = Reach(site: Self.site, statusPage: ReachTests.page, words: try ReachTests.words(), fetch: { try await looked.fetch($0, $1) }, clock: { net.clock }, lookAgain: false)
        let api = TyrebiterAPI(site: Self.site, transport: SteadyTransport(WatchedTransport(net, reach: reach), steady: steady, away: { await reach.state != .fine }))
        #expect(try await api.history(9).isEmpty)
        #expect(net.requests.count == 1)
        // the first that doesn't come has Reach look; the calls carry on by themselves
        _ = try? await api.stores()
        #expect(net.requests.count == 4)
        for _ in 0..<200 where looked.count < 3 { try await Task.sleep(nanoseconds: 10_000_000) }
        #expect(looked.count >= 3)
    }
}
