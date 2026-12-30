import Foundation

/// The website's sums and sentences for members, written here the same way (src/lib/format.ts, memberWords.ts,
/// buyWords.ts, reminders.ts, alerts.ts, balance.ts) and held to them word for word by the cases in
/// tests/fixtures/words/app.json, which the Android app's tests check too.
extension Words {
    // MARK: numbers

    /// Math.round(): to the nearest whole number, a half up (2.5 is 3, -2.5 is -2).
    public static func jsRound(_ x: Double) -> Double {
        let down = x.rounded(.down)
        return x - down >= 0.5 ? down + 1 : down
    }

    /// Math.round(n * 100) / 100.
    public static func round2(_ x: Double) -> Double { jsRound(x * 100) / 100 }

    /// The digits of a number's shortest decimal form, before and after the point ("1234.5" -> "1234", "5").
    private static func decimalParts(_ magnitude: Double) -> (String, String) {
        var text = String(magnitude)
        var exponent = 0
        if let e = text.firstIndex(where: { $0 == "e" || $0 == "E" }) {
            exponent = Int(text[text.index(after: e)...]) ?? 0
            text = String(text[..<e])
        }
        let pieces = text.split(separator: ".", omittingEmptySubsequences: false)
        var whole = String(pieces[0])
        var frac = pieces.count > 1 ? String(pieces[1]) : ""
        if exponent > 0 {
            frac += String(repeating: "0", count: max(0, exponent - frac.count))
            whole += frac.prefix(exponent)
            frac = String(frac.dropFirst(exponent))
        } else if exponent < 0 {
            let shift = -exponent
            whole = String(repeating: "0", count: max(0, shift - whole.count + 1)) + whole
            frac = String(whole.suffix(shift)) + frac
            whole = String(whole.dropLast(shift))
        }
        whole = String(whole.drop { $0 == "0" })
        return (whole.isEmpty ? "0" : whole, frac)
    }

    /// A number as JavaScript's toLocaleString("en-AU") writes it with exactly this many decimals: its shortest decimal
    /// form rounded half away from zero, grouped in thousands, and a minus kept even when it rounds to nothing ("-0").
    public static func localeNumber(_ n: Double, digits: Int) -> String {
        if n.isNaN { return "NaN" }
        if n.isInfinite { return n < 0 ? "-∞" : "∞" }
        var (whole, frac) = decimalParts(n.magnitude)
        if frac.count > digits {
            let up = frac[frac.index(frac.startIndex, offsetBy: digits)] >= "5"
            frac = String(frac.prefix(digits))
            if up {
                var all = Array(whole + frac)
                var i = all.count - 1
                while i >= 0 {
                    if all[i] == "9" { all[i] = "0"; i -= 1 } else { all[i] = Character(String(all[i].wholeNumberValue! + 1)); break }
                }
                if i < 0 { all.insert("1", at: 0) }
                let text = String(all)
                whole = String(text.dropLast(digits))
                frac = String(text.suffix(digits))
            }
        }
        frac += String(repeating: "0", count: digits - frac.count)
        if whole.isEmpty { whole = "0" }
        var groupedWhole = ""
        for (i, ch) in whole.enumerated() {
            if i > 0 && (whole.count - i) % 3 == 0 { groupedWhole.append(",") }
            groupedWhole.append(ch)
        }
        return (n.sign == .minus ? "-" : "") + groupedWhole + (digits > 0 ? "." + frac : "")
    }

    /// money(): "$" and the number, whole dollars or with cents ("$1,234", "$10.25"; "−$5.00" for less than nothing).
    public static func money(_ n: Double?, cents: Bool) -> String {
        guard let n else { return "–" }
        let s = localeNumber(n.magnitude, digits: cents ? 2 : 0)
        return (n < 0 && s.contains { ("1"..."9").contains($0) } ? "−$" : "$") + s
    }

    /// Whole dollars, or dollars and cents when there are cents ("$49", "$0.81"), as the website's moneyAuto().
    public static func moneyAuto(_ n: Double?) -> String {
        guard let n else { return "–" }
        return money(n, cents: jsRound(n * 100).truncatingRemainder(dividingBy: 100) != 0)
    }

    // MARK: times (Brisbane's clock, like every time on the site)

    private static let brisbane = TimeZone(identifier: "Australia/Brisbane") ?? TimeZone(secondsFromGMT: 36_000)!
    static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    static let shortWeekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    /// The way en-AU shortens them (June, July and Sept as written).
    static let shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"]

    static func parts(_ at: Date, zone: TimeZone? = nil) -> DateComponents {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone ?? brisbane
        return cal.dateComponents([.year, .month, .day, .weekday, .hour, .minute], from: at)
    }

    /// "7:00 pm", "12:05 am".
    static func clock(_ c: DateComponents) -> String {
        let hour = c.hour ?? 0, minute = c.minute ?? 0
        return "\(hour % 12 == 0 ? 12 : hour % 12):\(minute < 10 ? "0" : "")\(minute) \(hour < 12 ? "am" : "pm")"
    }

    /// dateTime(): "Fri, 18 Dec, 7:00 pm" (Brisbane's clock, or the `zone` given: the reader's own, as a browser shows it).
    public static func dateTime(_ iso: String?, zone: TimeZone? = nil) -> String {
        guard let at = instant(iso) else { return "–" }
        let c = parts(at, zone: zone)
        return "\(shortWeekdays[(c.weekday ?? 1) - 1]), \(c.day ?? 1) \(shortMonths[(c.month ?? 1) - 1]), \(clock(c))"
    }

    /// dateLong(): "Friday 18 December".
    public static func dateLong(_ iso: String?) -> String {
        guard let at = instant(iso) else { return "–" }
        let c = parts(at)
        return "\(weekdays[(c.weekday ?? 1) - 1]) \(c.day ?? 1) \(months[(c.month ?? 1) - 1])"
    }

    /// The balance page's dates: "18 Dec 2026".
    public static func day(_ iso: String?) -> String {
        guard let at = instant(iso) else { return "–" }
        let c = parts(at)
        return "\(c.day ?? 1) \(shortMonths[(c.month ?? 1) - 1]) \(c.year ?? 1970)"
    }

    /// ago(): how long ago, the way an alerts list says it: "Just now", "5 min ago", "3 hours ago", "Yesterday", "12 Dec".
    public static func ago(_ iso: String?, now: Date) -> String {
        guard let at = instant(iso) else { return "" }
        let s = max(0, jsRound(now.timeIntervalSince(at)))
        if s < 60 { return "Just now" }
        if s < 3_600 { return "\(Int(s / 60)) min ago" }
        if s < 86_400 {
            let h = Int(s / 3_600)
            return "\(h) hour\(h == 1 ? "" : "s") ago"
        }
        if s < 172_800 { return "Yesterday" }
        let c = parts(at)
        return "\(c.day ?? 1) \(shortMonths[(c.month ?? 1) - 1])"
    }

    /// maskMobile(): "0412 345 678".
    public static func maskMobile(_ m: String?) -> String {
        let digits = (m ?? "").filter(\.isASCII).filter(\.isNumber)
        guard digits.count >= 10 else { return m ?? "" }
        let d = Array(digits)
        return "\(String(d[0..<4])) \(String(d[4..<7])) \(String(d[7...]))"
    }

    /// A word with its blanks filled ("{email}"), once each: what's filled in is never read for more blanks.
    public static func fill(_ text: String, _ values: [String: String]) -> String {
        var out = ""
        var rest = Substring(text)
        while let open = rest.firstIndex(of: "{") {
            out += rest[..<open]
            let after = rest[rest.index(after: open)...]
            if let close = after.firstIndex(of: "}") {
                let key = String(after[..<close])
                let isWord = !key.isEmpty && key.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }
                if isWord, let v = values[key] {
                    out += v
                } else {
                    out += "{" + key + "}"
                }
                rest = after[after.index(after: close)...]
            } else {
                out += rest[open...]
                rest = ""
            }
        }
        return out + rest
    }

    // MARK: joining and My Tyrebiter

    /// The steps of joining (joinStepList()): step 4 is authentication by a top-up of at least `min`.
    public static func joinSteps(min: Double) -> [(n: Int, title: String, detail: String)] {
        [(1, "Account", "Email and password"), (2, "Your details", "Name, date of birth, address"), (3, "Verify mobile", "6-digit SMS code"),
         (4, "Get authenticated", "Top up your balance with \(moneyAuto(min)) or more")]
    }

    /// The box at the top of My Tyrebiter (accountStatus()): what's left to do, or that they're authenticated.
    public static func accountStatus(detailsDone: Bool, mobileVerified: Bool, balance: Double?, missing: Int, min: Double) -> (title: String, body: String) {
        if missing > 0 {
            return (detailsDone && mobileVerified ? "Get authenticated to bid and sell." : "Finish \(missing) more step\(missing == 1 ? "" : "s") to bid and sell.",
                    "You can browse and build a watchlist now. Bidding, buying, asking questions and listing need your details, a checked mobile and a top-up of \(moneyAuto(min)) or more to your balance.")
        }
        let bal = balance.flatMap { $0.isNaN ? nil : $0 } ?? 0
        return ("You're authenticated.", "Bid, buy, ask sellers questions and list anything. Your balance: \(bal < 0 ? "−" + moneyAuto(-bal) : moneyAuto(bal)).")
    }

    /// An account that can't bid (banned or suspended by staff).
    public static func suspendedLine(_ reason: String?) -> String {
        "Your account can't bid\(reason.map { $0.isEmpty ? "" : " (\($0))" } ?? ""). Call us if you think that's a mistake."
    }

    // MARK: personal and business memberships (migration 87)

    /// membershipDay(): "21 December 2026", Brisbane's day.
    public static func membershipDay(_ iso: String?) -> String {
        guard let at = instant(iso) else { return "" }
        let c = parts(at)
        return "\(c.day ?? 1) \(months[(c.month ?? 1) - 1]) \(c.year ?? 1970)"
    }

    /// membershipLine(): what a personal membership is for, or since when it's been a business (shared.json's words).
    public static func membershipLine(_ membership: String?, since: String?, words: MembershipWords?) -> String {
        guard let words else { return "" }
        return membership == "business" ? words["businessLine"].replacingOccurrences(of: "{date}", with: membershipDay(since)) : words["personalLine"]
    }

    /// sellingAsLine(): List an item's line for a business member, selling as its business, by name when it has one.
    public static func sellingAsLine(_ name: String?, words: MembershipWords?) -> String {
        let line = words?["sellingBusiness"] ?? ""
        if let name, !name.isEmpty { return line.replacingOccurrences(of: "{name}", with: name) }
        return line.replacingOccurrences(of: ": {name}", with: "")
    }

    // MARK: the watchlist

    /// Where a listing on the watchlist stands for this member (watchState()): its key, its words and its colour.
    public static func watchState(status: String, endsAt: String?, myMax: Double?, leader: String?, winner: String?, mask: String?, invoiceId: String? = nil,
                                  now: Date, method: String? = nil, soldPrice: Double? = nil, askingLabel: String = "Asking price", buyLabel: String = "Buy Now") -> (k: String, t: String, tone: String) {
        let leading = LiveRules.leading(leader: leader, mask: mask), won = LiveRules.won(winner: winner, mask: mask, invoiceId: invoiceId)
        // Buy Now only (migration 89): nobody bids; it's bought until they've all sold, it ends, or its seller takes it down
        if method == "buynow" {
            let listed = status == "live" && (endsAt == nil || (instant(endsAt).map { $0 > now } ?? false))
            if listed { return ("watch", buyLabel, "#FFFFFF") }
            return (status == "sold" ? "sold" : "passed", status == "sold" ? "Sold" : status == "cancelled" ? "Taken down" : "Ended", "var(--panel2)")
        }
        // an asking price (migration 64): nobody bids; it's listed, then it ends or its seller takes it down. It sells here
        // only by an offer (migration 150)
        if method == "classified" {
            if status == "sold" { return won ? ("won", "You bought it", "var(--mint)") : ("sold", "Sold", "var(--panel2)") }
            let listed = status == "live" && (endsAt == nil || (instant(endsAt).map { $0 > now } ?? false))
            return listed ? ("watch", askingLabel, "#FFFFFF") : ("passed", status == "cancelled" ? "Taken down" : "Ended", "var(--panel2)")
        }
        let bid = myMax != nil
        switch status {
        case "sold":
            return won ? ("won", (soldPrice ?? 0) > 0 ? "You won" : "You bought it", "var(--mint)") : (bid ? "lost" : "sold", bid ? "Didn't win" : "Sold", "var(--panel2)")
        case "referred":
            return leading ? ("referred", "Your bid is with the seller", "var(--sun)") : (bid ? "lost" : "referred", "Referred to the seller", "var(--panel2)")
        case "offers":
            return ("offers", "Offers open", "var(--sun)")
        case "passed", "cancelled":
            return (bid ? "lost" : "passed", status == "cancelled" ? "Withdrawn" : "Passed in", "var(--panel2)")
        default:
            break
        }
        let live = status == "live" && (endsAt == nil || (instant(endsAt).map { $0 > now } ?? false))
        if !live { return ("ended", "Closing", "var(--panel2)") }
        if !bid { return ("watch", "Not bid yet", "#FFFFFF") }
        return leading ? ("winning", "You're winning", "var(--mint)") : ("outbid", "Outbid", "var(--berry)")
    }

    /// A closed listing's result on the watchlist (watchResult()).
    public static func watchResult(status: String, k: String, soldPrice: Double?, currentBid: Double?, method: String? = nil,
                                   buyType: String = "Buy Now only") -> String {
        if method == "buynow" {
            return status == "cancelled" ? "Its seller took it down" : status == "live" ? buyType : status == "sold" ? "It sold" : "Its listing ran its time"
        }
        // sold by an offer (migration 150): how, never for how much
        if status == "sold" && (soldPrice ?? 0) <= 0 { return k == "won" ? "You bought it with an offer" : "Sold: the seller accepted an offer" }
        if method == "classified" {
            return status == "cancelled" ? "Its seller took it down" : status == "live" ? "Listed with an asking price" : "Its listing ran its time"
        }
        let bid = money(currentBid ?? 0)
        if k == "won" { return "You won it for \(money(soldPrice ?? 0))" }
        switch status {
        case "sold": return "Sold for \(money(soldPrice ?? 0))"
        case "referred": return "Highest bid \(bid), with the seller"
        case "offers": return "Highest bid \(bid). Offers are open"
        case "passed": return "Passed in at \(bid)"
        case "cancelled": return "Withdrawn: nothing was sold"
        default: return "Closed at \(bid). Working out the result"
        }
    }

    private static func plural(_ n: Int, _ one: String) -> String { "\(n) \(n == 1 ? one : one + "s")" }

    /// The watchlist's line under its heading (watchSummary()).
    public static func watchSummary(total: Int, live: Int, soon: Int, winning: Int, outbid: Int, noun: String = "listing") -> String {
        let parts = [
            total > 0 ? "\(plural(total, noun)), \(live) still live" : "", soon > 0 ? "\(soon) ending today" : "",
            winning > 0 ? "you're winning \(winning)" : "", outbid > 0 ? "outbid on \(outbid)" : "",
        ].filter { !$0.isEmpty }.joined(separator: ", ")
        guard let first = parts.first else { return "Nothing yet." }
        return first.uppercased() + parts.dropFirst() + "."
    }

    public static func outbidOn(_ n: Int, noun: String = "listing") -> String { "You've been outbid on \(plural(n, noun))." }

    /// The reserve, as the watchlist's chip says it.
    public static func reserveTag(hasReserve: Bool, reserveMet: Bool) -> (t: String, tone: String) {
        !hasReserve ? ("No reserve", "var(--lilac)") : reserveMet ? ("Reserve met", "var(--mint)") : ("Reserve not met", "var(--sun)")
    }

    public static func removed(_ title: String) -> String { "Removed \(title) from your watchlist." }

    /// "1 hour before", "12 hours before", "No reminder" (remindLabel()), from the shared choices.
    public static func remindLabel(_ hours: Int?, choices: [RemindChoice]) -> String {
        let h = hours.flatMap { [1, 12, 24].contains($0) ? $0 : nil }
        return choices.first { $0.hours == h }?.label ?? "No reminder"
    }

    /// A reminder as the watchlist's picker says it (remindOption()): "Remind 12 hrs before", "No reminder".
    public static func remindOption(_ hours: Int?, label: String) -> String {
        guard hours != nil, hours != 0 else { return label }
        guard let r = label.range(of: "hour") else { return "Remind \(label)" }
        let plural = label[r.upperBound...].hasPrefix("s")
        let end = plural ? label.index(after: r.upperBound) : r.upperBound
        return "Remind \(label[..<r.lowerBound])\(plural ? "hrs" : "hr")\(label[end...])"
    }

    /// The emails that promote listings, off until the member chooses them (OFF_BY_DEFAULT: the newsletter, and Listings
    /// you might like by email, migration 135).
    public static let offByDefault: Set<String> = ["marketing", "suggestions"]

    /// What the member gets for this kind of alert on this channel (alertOn()): what they set, else the database's
    /// default (email and push on, news and Listings you might like off), and never a text in the marketplace.
    public static func alertOn(_ prefs: [String: [String: Bool]]?, kind: String, channel: String, marketplace: Bool) -> Bool {
        if marketplace && channel == "sms" { return false }
        if let v = prefs?[kind]?[channel] { return v }
        return offByDefault.contains(kind) ? false : channel != "sms"
    }

    /// "2026-12" as "December 2026" (gstMonthName()).
    public static func gstMonthName(_ month: String) -> String {
        let pieces = month.split(separator: "-", omittingEmptySubsequences: false)
        guard pieces.count > 1 else { return month }
        // Number(m): its spaces trimmed, nothing is 0
        let m = JSON.string(String(pieces[1])).jsNumber
        guard m == m.rounded(), m >= 1, m <= 12 else { return month }
        return "\(months[Int(m) - 1]) \(pieces[0])"
    }
}

/// The balance's rules (balanceRules()): the settings as the database keeps them, with its defaults, and the sums and
/// sentences made from them.
public struct BalanceRules: Sendable, Equatable {
    public var minTopup: Double
    public var maxTopup: Double
    public var feeRate: Double
    public var feeMin: Double
    public var withdrawalFee: Double
    /// The setting (the least a withdrawal can be is `leastWithdrawal`).
    public var minWithdrawal: Double

    /// num(): the setting when it's a number (or text that is one), else the default.
    private static func num(_ v: JSON?, _ fallback: Double) -> Double {
        guard let v, !v.isNull, v != .string("") else { return fallback }
        let n = v.jsNumber
        return n.isFinite ? n : fallback
    }

    public init(_ s: [String: JSON]? = nil) {
        minTopup = Self.num(s?["min_topup"], 10)
        maxTopup = Self.num(s?["max_topup"], 10_000)
        feeRate = Self.num(s?["topup_fee_rate"], 0.025)
        feeMin = Self.num(s?["topup_fee_min"], 1)
        withdrawalFee = Self.num(s?["withdrawal_fee"], 4.1)
        minWithdrawal = Self.num(s?["min_withdrawal"], 10)
    }

    /// The top-up fee (topUpFee(), topup_fee() in the database): 2.5% of the top-up, at least $1.
    public func fee(_ amount: Double) -> Double { max(feeMin, Words.round2(amount * feeRate)) }

    /// What a withdrawal pays into the member's bank.
    public func payout(_ amount: Double) -> Double { Words.round2(amount - withdrawalFee) }

    /// The smallest withdrawal (request_withdrawal()).
    public var leastWithdrawal: Double { max(minWithdrawal, withdrawalFee + 1) }

    /// The least a top-up can be (leastTopUp()): in debt, what's owed when that's less than the usual least (migration 133).
    public func least(balance: Double?) -> Double {
        let b = balance ?? 0
        return b < 0 ? min(minTopup, Words.round2(-b)) : minTopup
    }

    public var authenticateLine: String {
        "Top up your Tyrebiter balance with at least \(Words.moneyAuto(minTopup)) to get authenticated. It's how we know a real person with a real card or bank account is bidding and selling, and the money stays yours to spend on listing fees."
    }

    public var feeLine: String {
        "A top-up fee of \(Words.plain(Words.jsRound(feeRate * 1_000) / 10))% (at least \(Words.moneyAuto(feeMin))) is added to every top-up, whichever way you pay."
    }

    public var withdrawLine: String { "You can take what's left back to your bank at any time, less a \(Words.moneyAuto(withdrawalFee)) fee." }
}
