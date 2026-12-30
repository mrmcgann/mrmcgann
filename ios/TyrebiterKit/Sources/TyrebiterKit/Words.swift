import Foundation

/// The same words and numbers as the website: "$20,000", "6d 01h 13m", "Saturday 12 December at 7pm Brisbane time".
public enum Words {
    /// A whole number with commas, the Australian way: 1,234,568.
    public static func grouped(_ n: Int64) -> String {
        let digits = String(n.magnitude)
        var out = ""
        for (i, ch) in digits.enumerated() {
            if i > 0 && (digits.count - i) % 3 == 0 { out.append(",") }
            out.append(ch)
        }
        return n < 0 ? "-" + out : out
    }

    /// Whole dollars: $20,000.
    public static func money(_ n: Double?) -> String { money(n, cents: false) }

    public static func count(_ n: Int) -> String { grouped(Int64(n)) }

    /// The kilometres on the clock: "142,000 km".
    public static func km(_ n: Int64?) -> String? { n.map { "\(grouped($0)) km" } }

    /// A number the way the website's JavaScript writes it in a sentence: 4.2, 5 (never 5.0).
    public static func plain(_ n: Double) -> String {
        n.isFinite && n.rounded() == n && n.magnitude < 1e18 ? String(Int64(n)) : String(n)
    }

    /// Time left, as the website's countdown(): "6d 01h 13m", "3h 05m 09s", "9m 04s", or "Ended".
    public static func countdown(seconds: Int64) -> String {
        if seconds <= 0 { return "Ended" }
        let d = seconds / 86_400, h = (seconds % 86_400) / 3_600, m = (seconds % 3_600) / 60, s = seconds % 60
        func pad(_ v: Int64) -> String { v < 10 ? "0\(v)" : "\(v)" }
        if d > 0 { return "\(d)d \(pad(h))h \(pad(m))m" }
        if h > 0 { return "\(h)h \(pad(m))m \(pad(s))s" }
        return "\(m)m \(pad(s))s"
    }

    /// The seconds left till then: part of one is one, so there's never none while it's open.
    public static func secondsLeft(_ end: Date, now: Date) -> Int64 { Int64(end.timeIntervalSince(now).rounded(.up)) }

    public static func countdown(_ endsAt: String?, now: Date = Date()) -> String {
        guard let end = instant(endsAt) else { return "–" }
        return countdown(seconds: secondsLeft(end, now: now))
    }

    /// The API's timestamps ("2026-12-16T18:00:00+10:00", "…13:29:56.605914+10:00") as a date; nil when unreadable.
    public static func instant(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let pattern = #"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}(?::?\d{2})?)?$"#
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: iso, range: NSRange(iso.startIndex..., in: iso)) else { return nil }
        func part(_ i: Int) -> String? {
            guard let r = Range(m.range(at: i), in: iso) else { return nil }
            return String(iso[r])
        }
        var c = DateComponents()
        c.year = Int(part(1) ?? ""); c.month = Int(part(2) ?? ""); c.day = Int(part(3) ?? "")
        c.hour = Int(part(4) ?? ""); c.minute = Int(part(5) ?? ""); c.second = Int(part(6) ?? "")
        var offset = 0
        if let z = part(8), z != "Z" {
            let sign = z.hasPrefix("-") ? -1 : 1
            let digits = z.dropFirst().replacingOccurrences(of: ":", with: "")
            let hh = Int(digits.prefix(2)) ?? 0, mm = Int(digits.dropFirst(2).prefix(2)) ?? 0
            offset = sign * (hh * 3_600 + mm * 60)
        }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: offset) ?? TimeZone(identifier: "UTC")!
        guard let date = cal.date(from: c) else { return nil }
        let fraction = Double("0" + (part(7) ?? "")) ?? 0
        return date.addingTimeInterval(fraction)
    }

    private static let au = Locale(identifier: "en_AU")

    private static func format(_ date: Date, _ pattern: String, _ tz: TimeZone) -> String {
        let f = DateFormatter()
        f.locale = au
        f.timeZone = tz
        f.dateFormat = pattern
        return f.string(from: date)
    }

    /// When a listing closes, on its own state's clock, as the website's closeLabel(): "Friday 18 December at 7pm Brisbane time".
    public static func closeLabel(_ endsAt: String?, zone: Zone) -> String {
        guard let at = instant(endsAt), let tz = TimeZone(identifier: zone.tz) else { return "–" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let hour = cal.component(.hour, from: at), minute = cal.component(.minute, from: at)
        let h12 = hour % 12 == 0 ? 12 : hour % 12
        let time = "\(h12)\(minute == 0 ? "" : ":" + (minute < 10 ? "0\(minute)" : "\(minute)"))\(hour < 12 ? "am" : "pm")"
        return "\(format(at, "EEEE d MMMM", tz)) at \(time) \(zone.name) time"
    }

    /// When it closes, the way the reference site's listing says it, on the listing's own clock (closesLine() in
    /// src/lib/listingPlans.ts): "Closes: Fri 18th Dec, 7:00pm Brisbane time". Fixed names, never the system's.
    public static func closesLine(_ endsAt: String?, zone: Zone) -> String {
        guard let at = instant(endsAt), let tz = TimeZone(identifier: zone.tz) else { return "–" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let c = cal.dateComponents([.weekday, .day, .month, .hour, .minute], from: at)
        let day = c.day ?? 1, hour = c.hour ?? 0, minute = c.minute ?? 0
        let days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let ord = (11...13).contains(day % 100) ? "th" : [1: "st", 2: "nd", 3: "rd"][day % 10] ?? "th"
        let h12 = hour % 12 == 0 ? 12 : hour % 12
        let time = "\(h12):\(minute < 10 ? "0\(minute)" : "\(minute)")\(hour < 12 ? "am" : "pm")"
        return "Closes: \(days[((c.weekday ?? 1) - 1) % 7]) \(day)\(ord) \(months[((c.month ?? 1) - 1) % 12]), \(time) \(zone.name) time"
    }

    /// Time left in words, the way the reference site's listing counts down (timeLeft() in src/lib/format.ts):
    /// "13 days, 23 hours, 56 minutes"; under a day with the seconds; "Closed" once it's over.
    public static func timeLeft(seconds: Int64) -> String {
        if seconds <= 0 { return "Closed" }
        let d = seconds / 86_400, h = (seconds % 86_400) / 3_600, m = (seconds % 3_600) / 60, s = seconds % 60
        func n(_ v: Int64, _ w: String) -> String { "\(v) \(w)\(v == 1 ? "" : "s")" }
        if d > 0 { return "\(n(d, "day")), \(n(h, "hour")), \(n(m, "minute"))" }
        if h > 0 { return "\(n(h, "hour")), \(n(m, "minute")), \(n(s, "second"))" }
        return "\(n(m, "minute")), \(n(s, "second"))"
    }

    /// The seller's feedback in a line, as the website's summaryLine(): "98% positive feedback (52)", "No feedback yet".
    public static func feedbackLine(_ s: FeedbackSummary?) -> String {
        guard let s, s.total > 0 else { return "No feedback yet" }
        let pct = s.percent.map { "\(plain($0))% positive feedback" } ?? "No positive or negative feedback"
        return "\(pct) (\(s.total))"
    }

    /// "Member since Friday, 1 August 2008" (Brisbane's day), as the website's sinceLine(). Fixed names, never the system's.
    public static func sinceLine(_ iso: String?) -> String {
        guard let at = instant(iso), let tz = TimeZone(identifier: "Australia/Brisbane") else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = tz
        let c = cal.dateComponents([.weekday, .day, .month, .year], from: at)
        let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
        return "Member since \(days[((c.weekday ?? 1) - 1) % 7]), \(c.day ?? 1) \(months[((c.month ?? 1) - 1) % 12]) \(c.year ?? 0)"
    }

    /// What a listing is in a line, as the website's specLine() (src/lib/vehicles.ts): "142,000 km · Automatic · Diesel".
    public static func specLine(_ lot: CardLot, _ shared: Shared) -> String {
        let kind = shared.kindLabel(lot.category, lot.kind)
        let km = lot.odometer.map { "\(grouped($0)) km" }
        let metres = lot.lengthM.flatMap { $0 > 0 ? "\(plain($0)) m" : nil }
        let hrs = lot.hours.map { "\(grouped($0)) hrs" }
        // new or a demonstrator, said first (migration 168; a part's card says its own condition)
        let tag = shared.category(lot.category)?.parts == true ? nil : shared.words.condition?.tag(lot.condition, part: false)
        let parts: [String?]
        switch lot.category {
        case "motorbikes": parts = [km, lot.engineCc.flatMap { $0 > 0 ? "\(grouped(Int64($0))) cc" : nil }, lot.lams == true ? "LAMS" : nil]
        case "caravans": parts = [kind, lot.berths.flatMap { $0 > 0 ? "Sleeps \($0)" : nil }, metres]
        case "boats": parts = [kind, metres, hrs]
        case "machinery": parts = [kind, hrs, lot.fuel]
        case "trailers": parts = [kind, lot.gvmKg.flatMap { $0 > 0 ? "ATM \(grouped(Int64($0))) kg" : nil }, metres]
        default: parts = [km, lot.transmission, lot.fuel]
        }
        return ([tag] + parts).compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The details of a part or gear (partFacts()): new or used, its type, then what it suits or its own brand, model and size.
    public static func partFacts(_ lot: CardLot, variant: String?, _ category: Category) -> [(String, String)] {
        let condition: String? = lot.condition == "new" ? "New" : lot.condition == "used" ? "Used" : nil
        let own: [String: String?] = ["make": lot.make, "model": lot.model, "variant": variant]
        var rows: [(String, String?)] = [("Condition", condition), ("Type", lot.kind.flatMap { category.kinds[$0] })]
        rows += category.rows.map { r in (r.label, r.of.compactMap { own[$0] ?? nil }.filter { !$0.isEmpty }.joined(separator: " ")) }
        return rows.compactMap { row in row.1.flatMap { $0.isEmpty ? nil : (row.0, $0) } }
    }

    /// The card's line under the title, as the website's market card: parts by condition and kind, the rest by specLine.
    public static func cardSpec(_ lot: CardLot, _ shared: Shared) -> String? {
        let parts: [String?]
        if shared.category(lot.category)?.parts == true {
            let cond: String? = lot.condition == "new" ? "New" : lot.condition == "used" ? "Used" : nil
            parts = [cond, shared.kindLabel(lot.category, lot.kind)]
        } else {
            let spec = specLine(lot, shared)
            let fallback = [lot.year.map(String.init), lot.make].compactMap { $0 }.joined(separator: " ")
            parts = [spec.isEmpty ? fallback : spec, lot.registration == "unregistered" ? "Unregistered" : nil]
        }
        let line = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }
}
