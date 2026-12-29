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

    /// In seconds: the fewest between checks while all's well, how often to look again while the banner's up, and how
    /// long each check waits.
    public struct Times: Decodable, Sendable, Hashable {
        public var gap: Int
        public var again: Int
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
}

/// Whether Tyrebiter can be reached, as the app finds out. Each call to the API tells it how it went (WatchedTransport):
/// one that couldn't connect, or got an answer of 500 or more, starts a check (no more than one every `gap` seconds):
/// /api/health (never kept at the edge) and the status page kept apart from the site, side by side. The API answering
/// (even with a check failing) is all's well; not answering while the status page does is the banner, with what the
/// status page says, looked at again every `again` seconds until it's back; neither answering, the phone's offline (no
/// banner: each screen says it couldn't connect). Any answer from the API takes the banner away. Nothing about the
/// member goes to the status page.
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
    private var listener: (@Sendable (State) -> Void)?
    /// Each change, for the app's banner (one listener: the newest is all that matters).
    public nonisolated let changes: AsyncStream<State>
    private let tell: AsyncStream<State>.Continuation

    public init(site: URL, statusPage: URL?, words: ReachWords, fetch: @escaping Fetch = Reach.network, clock: @escaping @Sendable () -> Date = { Date() },
                lookAgain: Bool = true) {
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

    /// How a call to the API went: its status, or 0 when it couldn't connect.
    public func saw(status: Int) {
        guard ReachLines.troubled(status) else {
            answers += 1
            set(.fine)
            return
        }
        guard state.banner == nil, !checking else { return }
        if let last = lastCheck, clock().timeIntervalSince(last) < Double(words.times.gap) { return }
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
        if next.banner == nil {
            again?.cancel()
            again = nil
        } else if again == nil, lookAgain {
            let wait = UInt64(max(1, words.times.again)) * 1_000_000_000
            again = Task {
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: wait)
                    if Task.isCancelled { return }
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

    public func send(_ request: APIRequest) async throws -> (Data, Int) { try await watched { try await inner.send(request) } }

    public func send(_ request: APIRequest, gone: @escaping @Sendable (Double) -> Void) async throws -> (Data, Int) {
        try await watched { try await inner.send(request, gone: gone) }
    }

    private func watched(_ send: () async throws -> (Data, Int)) async throws -> (Data, Int) {
        do {
            let answer = try await send()
            await reach.saw(status: answer.1)
            return answer
        } catch {
            if !(error is CancellationError) && (error as? URLError)?.code != .cancelled { await reach.saw(status: 0) }
            throw error
        }
    }
}
