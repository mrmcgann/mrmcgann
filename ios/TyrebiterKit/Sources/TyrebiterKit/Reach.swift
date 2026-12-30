import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner's words and the status page's own
/// (shared.json's words.status, from src/lib/appStatus.ts), and how often the app looks.
public struct ReachWords: Decodable, Sendable, Hashable {
    /// Nothing on the status page says what's wrong: "We can't reach Tyrebiter right now".
    public var unreachable: String
    /// "Try again in a few minutes."
    public var tryAgain: String
    /// The link to the status page: "See what's happening ›".
    public var link: String
    /// Nothing can be reached: "You're offline", and that we'll carry on.
    public var offline: String
    public var offlineLine: String
    /// What's on the screen isn't new ({time}), and the way to load it again once it can be.
    public var from: String
    public var reload: String
    /// The status page once the API has stopped updating it: "Tyrebiter may not be working properly".
    public var staleState: String
    /// How the status page says Tyrebiter's going, by its state (ok, minor, major, maintenance).
    public var pageStates: [String: String]
    /// Where a post is up to, by its kind (incident, maintenance): its statuses in order, each in members' words.
    public var postStatuses: [String: [Label]]
    public var times: Times
    /// After how many minutes without an update the status page says Tyrebiter may not be working.
    public var staleMinutes: Int

    public struct Label: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
    }

    /// In seconds: the fewest between checks while all's well, how long before each look again while Tyrebiter can't be
    /// reached (the last of them over and over), and how long each check waits.
    public struct Times: Decodable, Sendable, Hashable {
        public var gap: Int
        public var again: [Double]
        public var timeout: Int
    }
}

/// What the banner says: a title, a line under it (or none), then the link to the status page.
public struct ReachBanner: Equatable, Sendable, Hashable {
    public var title: String
    public var line: String?

    public init(title: String, line: String?) {
        self.title = title
        self.line = line
    }
}

/// Across the top of every screen (appTop() in src/lib/appStatus.ts): what's wrong, how old what's on the screen is when it
/// isn't new, and what can be pressed.
public struct ReachTop: Equatable, Sendable, Hashable {
    public enum Press: String, Sendable { case status, reload }

    public var title: String?
    public var line: String?
    public var old: String?
    public var press: Press?

    public init(title: String? = nil, line: String? = nil, old: String? = nil, press: Press? = nil) {
        self.title = title
        self.line = line
        self.old = old
        self.press = press
    }
}

/// /api/health's answer as the outside watcher reads it (readHealth() in src/lib/watchWords.ts).
public enum ApiSaw: String, Sendable, CaseIterable {
    case ok, check, clock, database, unreachable
}

/// The website's rules for the banner (src/lib/appStatus.ts), held to its answers by app.json.
public enum ReachLines {
    /// troubled(): a call that couldn't connect (0), or an answer of 500 or more, starts a check.
    public static func troubled(_ status: Int) -> Bool { status == 0 || status >= 500 }

    /// readHealth(): 200 {"ok":true}, or 503 {"ok":false,"reason":…}; anything else means the API can't be reached.
    public static func health(status: Int, body: Data) -> ApiSaw {
        guard let j = try? JSONDecoder().decode(JSON.self, from: body) else { return .unreachable }
        if status == 200 && j["ok"] == .bool(true) { return .ok }
        if status == 503, j["ok"] == .bool(false), let reason = j["reason"]?.string, let saw = ApiSaw(rawValue: reason), saw != .ok, saw != .unreachable {
            return saw
        }
        return .unreachable
    }

    /// appReach(): fine while the API answers (all's well, a check failing or its clock stopped: the app still works),
    /// down when it doesn't but the status page does, else offline.
    public static func reach(_ health: ApiSaw, pageAnswered: Bool) -> Reach.Found {
        switch health {
        case .ok, .check, .clock: .fine
        case .database, .unreachable: pageAnswered ? .down : .offline
        }
    }

    /// statusPageFor(): status.<the site's domain> (the www. left off), for a site on a domain; else none.
    public static func statusPage(for site: String) -> URL? {
        guard !site.isEmpty, let url = URL(string: site), url.scheme != nil, var host = url.host?.lowercased(), !host.isEmpty else { return nil }
        if host.hasPrefix("www.") { host = String(host.dropFirst(4)) }
        if !host.contains(".") || host.hasPrefix("[") || host.contains(":") || host.allSatisfy({ ("0"..."9").contains($0) || $0 == "." }) { return nil }
        return URL(string: "https://status.\(host)")
    }

    /// serverNow() in src/lib/statusSite.ts: the time by the server that answered (its Date, plus the Age of a copy the CDN
    /// kept), so a phone's clock being out never makes the banner say Tyrebiter may not be working; else the phone's.
    public static func serverNow(date: String?, age: String?, fallback: Date) -> Date {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "GMT")
        f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        guard let date, let at = f.date(from: date) else { return fallback }
        let seconds = Double((age ?? "0").trimmingCharacters(in: .whitespaces)) ?? .nan
        return seconds.isFinite && seconds > 0 ? at.addingTimeInterval(seconds) : at
    }

    private static func text(_ v: JSON?) -> String { v?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }

    /// appBanner(): staff's notice first (its title: the page has the rest); else the problem posted (or maintenance under
    /// way) and where it's up to; else, once the API has stopped updating the page, that Tyrebiter may not be working;
    /// else how the page says Tyrebiter's going when it isn't all working; else that we can't reach it.
    public static func banner(status: JSON?, notice: JSON?, now: Date, words: ReachWords) -> ReachBanner {
        let tryAgain = words.tryAgain
        if case .object = notice, !text(notice?["title"]).isEmpty, !text(notice?["body"]).isEmpty {
            return ReachBanner(title: text(notice?["title"]), line: nil)
        }
        guard case let .object(page)? = status, let at = Words.instant(page["at"]?.string) else {
            return ReachBanner(title: words.unreachable, line: tryAgain)
        }
        var current: [(kind: String, title: String, status: String)] = []
        if case let .array(list)? = page["current"] {
            for p in list {
                guard case .object = p, let kind = p["kind"]?.string, kind == "incident" || kind == "maintenance", !text(p["title"]).isEmpty else { continue }
                current.append((kind, text(p["title"]), text(p["status"])))
            }
        }
        if let post = current.first(where: { $0.kind == "incident" }) ?? current.first(where: { $0.kind == "maintenance" && $0.status == "in_progress" }) {
            let said = words.postStatuses[post.kind]?.first(where: { $0.key == post.status })?.label ?? post.status
            return ReachBanner(title: post.title, line: said.isEmpty ? tryAgain : "\(said).")
        }
        // stale once more than staleMinutes old, in whole milliseconds as the website counts them
        let age = (now.timeIntervalSince1970 * 1000).rounded(.down) - (at.timeIntervalSince1970 * 1000).rounded(.down)
        if !(age <= Double(words.staleMinutes) * 60_000) { return ReachBanner(title: words.staleState, line: tryAgain) }
        let state = page["state"]?.string ?? "ok"
        if state != "ok", let said = words.pageStates[state] { return ReachBanner(title: said, line: tryAgain) }
        return ReachBanner(title: words.unreachable, line: tryAgain)
    }

    /// appTop(): the banner while Tyrebiter can't be reached, that they're offline when nothing can, and with either, or on its
    /// own, when what's on the screen is from (nil while it's all new), once that's `minutes` ago. Nil: nothing to say.
    public static func top(_ state: Reach.State, from: Date?, now: Date, minutes: Double, words: ReachWords, said: (Date) -> String) -> ReachTop? {
        let old = SteadyRules.fromLine(from, now: now, old: minutes, words: words.from, said: said)
        switch state {
        case let .down(b): return ReachTop(title: b.title, line: b.line, old: old, press: .status)
        case .offline: return ReachTop(title: words.offline, line: words.offlineLine, old: old)
        case .fine: return old.map { ReachTop(old: $0, press: .reload) }
        }
    }

    /// The same, saying when as anything that happened is said ("9:41 pm", "Yesterday, 9:41 pm"), on this device's clock.
    public static func top(_ state: Reach.State, from: Date?, now: Date, minutes: Double, words: ReachWords, zone: TimeZone) -> ReachTop? {
        top(state, from: from, now: now, minutes: minutes, words: words) { Words.whenOn($0, zone: zone, now: now) }
    }
}

/// Whether Tyrebiter can be reached, as the app finds out. Each call to the API tells it how it went (WatchedTransport):
/// one that couldn't connect, or got an answer of 500 or more, starts a check (no more than one every `gap` seconds):
/// /api/health (never kept at the edge) and the status page kept apart from the site, side by side. The API answering
/// (even with a check failing) is all's well; not answering while the status page does is the banner, with what the
/// status page says; neither answering, the device is offline, and the banner says that. Either way it's looked at again, a
/// little later each time, until it's back, and any new answer from the API means it is (but while its own database is away,
/// what it has by heart still comes: then it's asked first). Nothing about the member goes to the status page.
public actor Reach {
    public enum Found: String, Sendable { case fine, down, offline }

    public enum State: Equatable, Sendable {
        case fine
        case down(ReachBanner)
        case offline

        /// The banner, while there is one.
        public var banner: ReachBanner? {
            if case let .down(b) = self { return b }
            return nil
        }
    }

    /// One request, as the network answers it: the body, the status (0: no answer) and the headers (lower case names).
    public typealias Fetch = @Sendable (URL, TimeInterval) async throws -> (Data, Int, [String: String])

    public private(set) var state: State = .fine
    /// Where the status page is: what the API last said (/api/app/config's status), else status.<the site's domain>.
    public private(set) var statusPage: URL?
    let site: URL
    let words: ReachWords
    let fetch: Fetch
    let clock: @Sendable () -> Date
    /// Looks again while the banner's up (off in the tests, which look when they choose).
    let lookAgain: Bool
    private var lastCheck: Date?
    private var checking = false
    /// Answers from the API so far: one during a check means it's back, whatever the check found.
    private var answers = 0
    private var again: Task<Void, Never>?
    /// The API said its own database is away.
    private var apart = false
    /// When the API last gave something new.
    public private(set) var heardAt: Date?
    private let random: @Sendable () -> Double
    private var listener: (@Sendable (State) -> Void)?
    /// Each change, for the app's banner (one listener: the newest is all that matters).
    public nonisolated let changes: AsyncStream<State>
    private let tell: AsyncStream<State>.Continuation

    public init(site: URL, statusPage: URL?, words: ReachWords, fetch: @escaping Fetch = Reach.network, clock: @escaping @Sendable () -> Date = { Date() },
                lookAgain: Bool = true, random: @escaping @Sendable () -> Double = { Double.random(in: 0...1) }) {
        self.random = random
        self.site = site
        self.statusPage = statusPage
        self.words = words
        self.fetch = fetch
        self.clock = clock
        self.lookAgain = lookAgain
        let (changes, tell) = AsyncStream.makeStream(of: State.self, bufferingPolicy: .bufferingNewest(1))
        self.changes = changes
        self.tell = tell
    }

    /// Told each change (and how it is now).
    public func listen(_ f: @escaping @Sendable (State) -> Void) {
        listener = f
        f(state)
    }

    public func setStatusPage(_ url: URL?) { statusPage = url }

    /// How a call to the API went: its status, or 0 when it couldn't connect; and whether it was only a last good copy
    /// (X-Old-Copy), which says nothing's new.
    public func saw(status: Int, old: Bool = false) {
        guard ReachLines.troubled(status) || old else {
            heardAt = clock()
            if apart {
                if !checking {
                    checking = true
                    Task { await self.check() }
                }
                return
            }
            answers += 1
            set(.fine)
            return
        }
        guard state == .fine, !checking else { return }
        if let last = lastCheck, clock().timeIntervalSince(last) < Double(words.times.gap) { return }
        checking = true
        Task { await self.check() }
    }

    /// The device says its network has come back, or gone: it's looked at straight away when that matters.
    public func network(there: Bool) {
        guard !checking, there == (state != .fine) else { return }
        checking = true
        Task { await self.check() }
    }

    /// Looks now: /api/health and the status page side by side, then the banner, or none.
    public func check() async {
        checking = true
        lastCheck = clock()
        let before = answers
        let timeout = TimeInterval(words.times.timeout)
        let health = site.appendingPathComponent("api/health"), kept = statusPage, fetch = fetch
        async let api = Self.health(health, timeout, fetch)
        async let status = Self.file(kept?.appendingPathComponent("status.json"), timeout, fetch)
        async let notice = Self.file(kept?.appendingPathComponent("notice.json"), timeout, fetch)
        let (saw, page, told) = await (api, status, notice)
        checking = false
        apart = saw == .database
        let found = ReachLines.reach(saw, pageAnswered: page != nil)
        // an answer from the API while it looked: it's back
        if answers != before && found != .fine { return }
        switch found {
        case .fine: set(.fine)
        case .offline: set(.offline)
        case .down:
            let now = ReachLines.serverNow(date: page?.headers["date"], age: page?.headers["age"], fallback: clock())
            set(.down(ReachLines.banner(status: page?.json, notice: told?.json, now: now, words: words)))
        }
    }

    /// /api/health, read as the outside watcher reads it.
    private static func health(_ url: URL, _ timeout: TimeInterval, _ fetch: Fetch) async -> ApiSaw {
        guard let (data, status, _) = try? await fetch(url, timeout) else { return .unreachable }
        return ReachLines.health(status: status, body: data)
    }

    /// One of the status page's files, when it answered 200: as JSON (nil when it isn't), with the headers.
    private static func file(_ url: URL?, _ timeout: TimeInterval, _ fetch: Fetch) async -> (json: JSON?, headers: [String: String])? {
        guard let url, let (data, status, headers) = try? await fetch(url, timeout), status == 200 else { return nil }
        return (try? JSONDecoder().decode(JSON.self, from: data), headers)
    }

    private func set(_ next: State) {
        let changed = next != state
        state = next
        if next == .fine {
            again?.cancel()
            again = nil
        } else if again == nil, lookAgain {
            let waits = words.times.again, random = random
            again = Task {
                var tries = 0
                while !Task.isCancelled {
                    // (never everyone's app at the same moment)
                    let wait = (waits.isEmpty ? 30 : waits[min(tries, waits.count - 1)]) * (0.75 + 0.5 * random())
                    try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                    if Task.isCancelled { return }
                    tries += 1
                    await self.check()
                }
            }
        }
        if changed {
            listener?(next)
            tell.yield(next)
        }
    }

    /// The network, read afresh (never a copy this phone kept), as an app with nothing of the member's.
    public static let network: Fetch = { url, timeout in
        var r = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        let ready = r
        return try await withCheckedThrowingContinuation { done in
            URLSession.shared.dataTask(with: ready) { data, response, error in
                if let error { done.resume(throwing: error); return }
                let http = response as? HTTPURLResponse
                var headers: [String: String] = [:]
                for (k, v) in http?.allHeaderFields ?? [:] {
                    if let k = k as? String, let v = v as? String { headers[k.lowercased()] = v }
                }
                done.resume(returning: (data ?? Data(), http?.statusCode ?? 0, headers))
            }.resume()
        }
    }
}

/// The network, telling Reach how each call to the API went (so the app notices when Tyrebiter can't be reached). A call
/// the app gave up on itself (a screen closed) tells it nothing.
public struct WatchedTransport: Transport {
    let inner: any Transport
    let reach: Reach

    public init(_ inner: any Transport = URLSessionTransport(), reach: Reach) {
        self.inner = inner
        self.reach = reach
    }

    public func send(_ request: APIRequest) async throws -> (Data, Int) {
        let a = try await answer(request)
        return (a.data, a.status)
    }

    public func answer(_ request: APIRequest) async throws -> APIAnswer {
        // (one that's kept waiting on purpose says nothing when it doesn't come)
        if request.held { return try await inner.answer(request) }
        return try await watched { try await inner.answer(request) }
    }

    public func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int) {
        let a = try await watched {
            let (data, status) = try await inner.send(request, gone: gone)
            return APIAnswer(data: data, status: status)
        }
        return (a.data, a.status)
    }

    public func kept(_ request: APIRequest) -> (data: Data, at: Date)? { inner.kept(request) }
    public func keep(_ request: APIRequest, _ data: Data, at: Date) { inner.keep(request, data, at: at) }

    private func watched(_ send: () async throws -> APIAnswer) async throws -> APIAnswer {
        do {
            let answer = try await send()
            await reach.saw(status: answer.status, old: SteadyRules.oldBy(oldCopy: answer.headers["x-old-copy"], age: nil) > 0)
            return answer
        } catch {
            if !(error is CancellationError) && (error as? URLError)?.code != .cancelled { await reach.saw(status: 0) }
            throw error
        }
    }
}
