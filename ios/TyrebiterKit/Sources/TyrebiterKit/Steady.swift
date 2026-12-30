import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Keeping on when an answer doesn't come (build 24): how often something's asked for again, what a press is called so it's
/// only ever done once, and what's said when we never heard. The website's own (shared.json's words.steady, from
/// src/lib/steady.ts).
public struct SteadyWords: Decodable, Sendable, Hashable {
    /// The header a press's name goes in.
    public var header: String
    /// Seconds before each time a press is sent again, and never begun again once this long has gone by.
    public var presses: [Double]
    public var enough: Double
    /// Minutes a press that was never answered keeps its name, so pressing it again can't do it twice.
    public var same: Double
    /// Minutes after which what's on the screen says when it's from.
    public var old: Double
    /// Seconds one try at a press gets.
    public var press: Double
    /// Seconds before each time what a screen shows is asked for again.
    public var reads: [Double]
    /// With a copy on the device from last time: how many seconds a new one gets, how many once it's known that nothing's
    /// answering, and how many hours a copy is kept.
    public var copy: Double
    public var known: Double
    public var keep: Double
    /// A press nobody answered; and a bid that turned out to be in, or not.
    public var unsure: String
    public var bidIn: String
    public var bidOut: String
    /// Beside paying by card while cards can't be taken: the way to pay without one.
    public var topUp: String
}

/// The website's rules (src/lib/steady.ts), held to its answers by app.json.
public enum SteadyRules {
    /// What our own "not now" says when it's worth asking again.
    private static let notYet: Set<String> = ["busy", "stripe_waiting", "unreached"]

    /// noAnswer(): nothing got through (0), or whoever answered is only passing on that we didn't, or can't just yet.
    public static func noAnswer(_ status: Int, _ said: JSON?) -> Bool {
        if status == 0 { return true }
        guard [502, 503, 504].contains(status) else { return false }
        return (said?["error"]?.string ?? "").isEmpty || notYet.contains(said?["code"]?.string ?? "")
    }

    /// saysNothing(): no answer, something of ours went wrong, or we've been asked too often.
    public static func saysNothing(_ status: Int, _ said: JSON?) -> Bool { noAnswer(status, said) || [500, 429, 408].contains(status) }

    /// pressAgain(): no answer, or the first one's still going.
    public static func pressAgain(_ status: Int, _ said: JSON?) -> Bool { noAnswer(status, said) || (status == 409 && said?["code"]?.string == "running") }

    /// waitBefore(): about as long as the list says, no sooner than we asked for (half a minute at most); nil once there
    /// have been enough.
    public static func wait(_ list: [Double], tries: Int, random: Double, retryAfter: String?) -> Double? {
        guard tries >= 1, tries <= list.count else { return nil }
        let said = (retryAfter ?? "").trimmingCharacters(in: .whitespaces)
        let asked = (1...4).contains(said.count) && said.allSatisfy({ ("0"..."9").contains($0) }) ? min(Double(said) ?? 0, 30) : 0
        return (max(list[tries - 1], asked) * (0.75 + 0.5 * random) * 1000).rounded() / 1000
    }

    /// pressSaid(): our own words only when every answer was us saying it hadn't been done; else that we can't say.
    public static func pressSaid(_ heard: [(status: Int, said: JSON?)], unsure: String) -> String {
        maybeDone(heard) ? unsure : heard.last?.said?["error"]?.string ?? unsure
    }

    /// Whether something that was sent may have been done, from what came back each time.
    public static func maybeDone(_ heard: [(status: Int, said: JSON?)]) -> Bool {
        heard.contains { h in
            h.status != 409 && ((h.said?["error"]?.string ?? "").isEmpty || h.said?["code"]?.string == "unreached" || h.said?["unsure"] == .bool(true))
        }
    }

    /// The device says it never got as far as us (it's offline, or couldn't connect): nothing can have been done.
    public static func neverSent(_ error: any Error) -> Bool {
        guard let code = (error as? URLError)?.code else { return false }
        return [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .callIsActive, .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost,
                .secureConnectionFailed].contains(code)
    }

    /// What anyone can see, by what the API says about keeping it (its Cache-Control): never a member's own.
    public static func anyones(_ cacheControl: String?) -> Bool { cacheControl?.contains("public") == true }

    /// oldBy(): how many seconds old an answer is when it's a last good copy (X-Old-Copy, then the edge's Age); 0 for a new one.
    public static func oldBy(oldCopy: String?, age: String?) -> Int {
        func seconds(_ v: String?) -> Int {
            let s = (v ?? "").trimmingCharacters(in: .whitespaces)
            return (1...9).contains(s.count) && s.allSatisfy({ ("0"..."9").contains($0) }) ? Int(s) ?? 0 : 0
        }
        let was = seconds(oldCopy)
        return was > 0 ? was + seconds(age) : 0
    }

    /// fromLine(): "What you can see is from 9:41 pm…", or nil while it's new.
    public static func fromLine(_ at: Date?, now: Date, old minutes: Double, words: String, said: (Date) -> String) -> String? {
        guard let at, ((now.timeIntervalSince1970 - at.timeIntervalSince1970) * 1000).rounded() >= minutes * 60_000 else { return nil }
        return words.replacingOccurrences(of: "{time}", with: said(at))
    }
}

/// What this app remembers while answers don't come: what each press nobody answered was called, and what isn't new on each
/// screen. (A lock, not an actor: a screen is turned to at once, before anything on it is asked for.)
public final class Steady: @unchecked Sendable {
    public let words: SteadyWords
    let clock: @Sendable () -> Date
    let random: @Sendable () -> Double
    let pause: @Sendable (Double) async throws -> Void
    private let lock = NSLock()
    private var unheard: [String: (name: String, at: Date)] = [:]
    /// What isn't new on each screen: the address it came from, and when it's from.
    private var copies: [String: [String: Date]] = [:]
    private var screen = ""
    private var told: Date?
    /// When the oldest thing on the screen is from, each time that changes; nil while it's all new.
    public let oldest: AsyncStream<Date?>
    private let tell: AsyncStream<Date?>.Continuation

    public init(words: SteadyWords, clock: @escaping @Sendable () -> Date = { Date() }, random: @escaping @Sendable () -> Double = { Double.random(in: 0...1) },
                pause: @escaping @Sendable (Double) async throws -> Void = { try await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }) {
        self.words = words
        self.clock = clock
        self.random = random
        self.pause = pause
        (oldest, tell) = AsyncStream.makeStream(of: Date?.self, bufferingPolicy: .bufferingNewest(1))
    }

    /// What to call this press: the name it had last time when we never heard back about that, else a new one.
    func name(_ press: String) -> String {
        let now = clock()
        return lock.withLock {
            unheard = unheard.filter { now.timeIntervalSince($0.value.at) <= words.same * 60 }
            return unheard[press]?.name ?? UUID().uuidString.lowercased()
        }
    }

    func unsure(_ press: String, _ name: String) {
        let now = clock()
        lock.withLock { unheard[press] = (name, now) }
    }

    func settled(_ press: String) { lock.withLock { unheard[press] = nil } }

    /// The screen that's showing.
    var showing: String { lock.withLock { screen } }

    /// What this screen has from this address is from then (nil: it's new). The screen is the one it was asked for on: they may
    /// have gone on to another since.
    func given(_ address: String, from: Date?, on: String) {
        let now = clock()
        lock.withLock {
            copies[on, default: [:]][address] = from.flatMap { now.timeIntervalSince($0) >= words.old * 60 ? $0 : nil }
            say()
        }
    }

    /// Another screen's showing: what isn't new on it is its own (what was, when it's one that's been gone back to).
    public func turned(to next: String) {
        lock.withLock {
            screen = next
            if copies.count > 40 { copies = copies.filter { $0.key == next } }
            say()
        }
    }

    private func say() {
        let now = copies[screen]?.values.min()
        guard now != told else { return }
        told = now
        tell.yield(now)
    }
}

/// The network, kept on with (src/lib/steady.ts): what a screen shows is asked for again before it's given up on, then the last
/// good copy on this device is given (anyone's: what's for sale, never a member's own); and a press is sent again under the
/// same name until we answer, so it's done once however often it's sent.
public struct SteadyTransport: Transport {
    let inner: any Transport
    let steady: Steady
    /// Whether we already know that nothing's answering: a copy's given straight away then.
    let away: @Sendable () async -> Bool

    public init(_ inner: any Transport, steady: Steady, away: @escaping @Sendable () async -> Bool = { false }) {
        self.inner = inner
        self.steady = steady
        self.away = away
    }

    public func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int) { try await inner.send(request, gone: gone) }

    public func send(_ request: APIRequest) async throws -> (Data, Int) {
        if request.method == "GET" { return try await read(request) }
        // a file, a password, or something the app sends by itself: sent once
        if request.once || request.contentType != nil || request.url.path.hasPrefix("/api/auth/") { return try await inner.send(request) }
        return try await press(request)
    }

    private static func said(_ data: Data) -> JSON? { try? JSONDecoder().decode(JSON.self, from: data) }

    private func read(_ request: APIRequest) async throws -> (Data, Int) {
        if request.once { return try await inner.send(request) }
        let words = steady.words, address = request.url.absoluteString, began = steady.clock(), on = steady.showing
        let open = request.token == nil
        let last = (open ? inner.kept(request) : nil).flatMap { began.timeIntervalSince($0.at) <= words.keep * 3600 ? $0 : nil }
        // with a copy to give, a new one gets a few seconds, and hardly any once it's known that nothing's answering
        let known = last == nil ? false : await away()
        let room = last == nil ? words.enough / 2 : known ? words.known : words.copy
        var tries = 0
        while true {
            var ask = request
            if last != nil { ask.seconds = max(1, room - steady.clock().timeIntervalSince(began)) }
            var failed: Error?
            var answer: APIAnswer?
            do { answer = try await inner.answer(ask) } catch { failed = error }
            if let a = answer, !SteadyRules.saysNothing(a.status, a.status < 400 ? nil : Self.said(a.data)) {
                if (200..<300).contains(a.status) {
                    let behind = SteadyRules.oldBy(oldCopy: a.headers["x-old-copy"], age: a.headers["age"]), now = steady.clock()
                    if !request.beside { steady.given(address, from: behind > 0 ? now.addingTimeInterval(-Double(behind)) : nil, on: on) }
                    if open && behind == 0 && SteadyRules.anyones(a.headers["cache-control"]) { inner.keep(request, a.data, at: now) }
                }
                return (a.data, a.status)
            }
            tries += 1
            if !known, let wait = SteadyRules.wait(words.reads, tries: tries, random: steady.random(), retryAfter: answer?.headers["retry-after"]),
               steady.clock().timeIntervalSince(began) + wait < room, (try? await steady.pause(wait)) != nil { continue }
            if let last {
                if !request.beside { steady.given(address, from: last.at, on: on) }
                return (last.data, 200)
            }
            if let a = answer { return (a.data, a.status) }
            throw failed ?? APIFailure.offline
        }
    }

    private func press(_ request: APIRequest) async throws -> (Data, Int) {
        let words = steady.words, began = steady.clock()
        let what = "\(request.method) \(request.url.absoluteString) \(request.body.map { String(decoding: $0, as: UTF8.self) } ?? "")"
        let name = steady.name(what)
        var send = request
        send.name = name
        var heard: [(status: Int, said: JSON?)] = []
        while true {
            send.seconds = min(words.press, max(1, (request.within ?? .infinity) - steady.clock().timeIntervalSince(began)))
            var answer: APIAnswer?
            var said: JSON?
            do {
                let a = try await inner.answer(send)
                answer = a
                said = a.status < 400 ? nil : Self.said(a.data)
            } catch {
                if SteadyRules.neverSent(error) { said = .object(["error": .string(APIFailure.offline.message), "code": "unsent"]) }
            }
            if let a = answer, !SteadyRules.pressAgain(a.status, said) {
                steady.settled(what)
                return (a.data, a.status)
            }
            heard.append((answer?.status ?? 0, said))
            let gone = steady.clock().timeIntervalSince(began)
            if gone < words.enough, let wait = SteadyRules.wait(words.presses, tries: heard.count, random: steady.random(), retryAfter: answer?.headers["retry-after"]),
               gone + wait + 3 < request.within ?? .infinity, (try? await steady.pause(wait)) != nil { continue }
            // enough: it's safe to press again, and called the same if they do
            steady.unsure(what, name)
            let maybe = SteadyRules.maybeDone(heard)
            let body: JSON = .object(["error": .string(SteadyRules.pressSaid(heard, unsure: words.unsure)), "code": .string(maybe ? "unsure" : said?["code"]?.string ?? "unsure"),
                                      "unanswered": .bool(maybe)])
            return ((try? JSONEncoder().encode(body)) ?? Data(), answer?.status ?? 0)
        }
    }

    public func answer(_ request: APIRequest) async throws -> APIAnswer {
        let (data, status) = try await send(request)
        return APIAnswer(data: data, status: status)
    }
}
