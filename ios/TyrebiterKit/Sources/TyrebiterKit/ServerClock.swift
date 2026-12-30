import Foundation

/// What a device knows of our clock (OurClock in src/lib/serverClock.ts): how far ahead of its own steady clock ours is, in
/// thousandths of a second, somewhere from `low` to `high`; and whether we've said it as exactly as that.
public struct OurClock: Sendable, Hashable {
    public var low: Double
    public var high: Double
    public var exact: Bool

    public init(low: Double, high: Double, exact: Bool) {
        self.low = low
        self.high = high
        self.exact = exact
    }

    /// What to add to the device's steady clock for the time by ours.
    public var ahead: Double { (low + high) / 2 }
}

/// The website's rules (src/lib/serverClock.ts), held to its answers by app.json's ourClock.
public enum ClockRules {
    /// clockSaid(): when a question reached us and when its answer left, by our clock; to the second from an ordinary Date.
    static func said(now: String?, date: String?) -> (came: Double, left: Double, exact: Bool)? {
        let two = (now ?? "").split(separator: " ").prefix(2).map { Double($0) ?? .nan }
        if two.count == 2, two[0] > 0, two[1] >= two[0] { return (two[0], two[1], true) }
        guard let at = date.flatMap(day) else { return nil }
        return (at + 999, at, false)
    }

    /// An HTTP date ("Thu, 31 Dec 2026 00:00:01 GMT"), in thousandths of a second.
    private static func day(_ text: String) -> Double? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "GMT")
        f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return f.date(from: text).map { ($0.timeIntervalSince1970 * 1000).rounded() }
    }

    /// clockHeard(): what it knows after an answer to a question sent at `sent` that came at `got`, by its steady clock. Narrowed
    /// down by each one; started again by one that says it's later than we thought it could be; and an old copy, or one the
    /// device is let keep, says nothing about now.
    public static func heard(_ was: OurClock?, sent: Double, got: Double, now: String?, date: String?, cache: String?) -> OurClock? {
        guard let said = said(now: now, date: date), !(was?.exact == true && !said.exact), !kept(cache) else { return was }
        let low = said.left - got, high = said.came + 1 - sent
        guard let before = was, before.exact == said.exact, low <= before.high else { return OurClock(low: low, high: high, exact: said.exact) }
        if high < before.low { return before }
        return OurClock(low: max(low, before.low), high: min(high, before.high), exact: said.exact)
    }

    /// max-age of a second or more: it may be this device's own copy, from a while ago. (s-maxage is only the edge's.)
    private static func kept(_ cache: String?) -> Bool {
        guard let cache else { return false }
        return cache.split(whereSeparator: { $0 == "," || $0 == " " }).contains { $0.hasPrefix("max-age=") && ("1"..."9").contains($0.dropFirst(8).prefix(1)) }
    }
}

/// What time it is by our clock, not the device's (build 25): an auction closes on the second we say, so every countdown goes by
/// it. Each answer from the API says when it was asked for and when it left us (X-Now), and this keeps what they come to.
public final class ServerClock: @unchecked Sendable {
    /// The device's steady clock, in thousandths of a second: one nobody can set, which goes on while it's asleep.
    public let steady: @Sendable () -> Double
    private let device: @Sendable () -> Date
    private let lock = NSLock()
    private var known: OurClock?

    private static let started = ContinuousClock.now
    public static let uptime: @Sendable () -> Double = {
        let gone = started.duration(to: .now).components
        return Double(gone.seconds) * 1000 + Double(gone.attoseconds) / 1e15
    }

    public init(steady: @escaping @Sendable () -> Double = ServerClock.uptime, device: @escaping @Sendable () -> Date = { Date() }) {
        self.steady = steady
        self.device = device
    }

    /// The time by our clock: the device's own until we've said.
    public var now: Date {
        guard let known = lock.withLock({ known }) else { return device() }
        return Date(timeIntervalSince1970: (steady() + known.ahead) / 1000)
    }

    /// Whether that's to a few thousandths of a second.
    public var sure: Bool { lock.withLock { known?.exact == true } }

    /// On the device's own clock, the moment our clock's last second began: where a countdown's ticks start, so they change as
    /// each second does and an auction that closes at nine says so at nine. (A moment after it began, never before.)
    public var second: Date {
        let ours = now.timeIntervalSince1970
        return device().addingTimeInterval(ours.rounded(.down) - ours + 0.01)
    }

    /// An answer came to something that was asked at `sent` (by the steady clock).
    public func heard(_ headers: [String: String], sent: Double) {
        let got = steady()
        lock.withLock { known = ClockRules.heard(known, sent: sent, got: got, now: headers["x-now"], date: headers["date"], cache: headers["cache-control"]) }
    }
}
