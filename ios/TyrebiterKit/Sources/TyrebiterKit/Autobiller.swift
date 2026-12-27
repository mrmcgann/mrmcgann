import Foundation

/// Autobiller (migration 133; src/lib/autobiller.ts), the reference site's "post-paid option" for the balance: what a member owes in
/// Tyrebiter fees charged each Thursday to a saved card they chose, emailed the day before. It's turned on, changed and
/// turned off on the website, as the reference site's is; the app shows it on the balance (my_balance()'s autobiller) and opens the
/// website's page to manage it. The lines are the website's, held by app.json's autobiller and autobillerDays cases.
public struct AutobillerCharge: Decodable, Sendable, Equatable {
    public var id: Int64
    /// The charge day, "YYYY-MM-DD" (Brisbane's).
    public var dueOn: String
    public var owed: Double
    public var fee: Double
    public var total: Double
    /// What was charged, once it's being taken.
    public var charged: Double?
    /// "told", "charging", "paid", "failed" or "cancelled".
    public var status: String
    public var card: String?

    enum CodingKeys: String, CodingKey { case id, owed, fee, total, charged, status, card, dueOn = "due_on" }

    public init(id: Int64 = 0, dueOn: String, owed: Double, fee: Double, total: Double, charged: Double? = nil, status: String, card: String? = nil) {
        self.id = id
        self.dueOn = dueOn
        self.owed = owed
        self.fee = fee
        self.total = total
        self.charged = charged
        self.status = status
        self.card = card
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        dueOn = c.or(.dueOn, "")
        owed = c.amount(.owed) ?? 0
        fee = c.amount(.fee) ?? 0
        total = c.amount(.total) ?? 0
        charged = c.amount(.charged)
        status = c.or(.status, "told")
        card = c.maybe(.card)
    }
}

/// A member's Autobiller as my_balance() gives it (autobiller_doc()): on or off, the card it charges, what's owed, the
/// next charge day and the week's charge. Never Stripe's ids.
public struct AutobillerState: Decodable, Sendable, Equatable {
    public var on: Bool
    /// The card's name ("Visa ending 4242").
    public var cardName: String?
    public var balance: Double
    public var owe: Double
    public var nextOn: String?
    public var charge: AutobillerCharge?

    enum CodingKeys: String, CodingKey { case on, card, balance, owe, charge, nextOn = "next_on" }
    enum CardKeys: String, CodingKey { case name }

    public init(on: Bool, cardName: String? = nil, balance: Double = 0, owe: Double = 0, nextOn: String? = nil, charge: AutobillerCharge? = nil) {
        self.on = on
        self.cardName = cardName
        self.balance = balance
        self.owe = owe
        self.nextOn = nextOn
        self.charge = charge
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, false)
        cardName = (try? c.nestedContainer(keyedBy: CardKeys.self, forKey: .card)).flatMap { $0.maybe(.name) }
        balance = c.amount(.balance) ?? 0
        owe = c.amount(.owe) ?? 0
        nextOn = c.maybe(.nextOn)
        charge = c.maybe(.charge)
    }
}

/// Autobiller's words (shared.json's words.autobiller = AUTOBILLER_LIMITS, AUTOBILLER_BALANCE and PAY_AUTOBILLER).
public struct AutobillerWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// The balance's lines, by key ("on", "setUp", "onWebsite").
    public var balance: [String: String]
    /// The plan picker's, by key ("covers").
    public var pay: [String: String]

    /// The charge day (ISO: 4 is Thursday), its hour, how far below zero fees can go while it's on, and the least it charges.
    public struct Limits: Decodable, Sendable, Hashable {
        public var day: Int
        public var hour: Int
        public var limit: Double
        public var least: Double

        public init(day: Int = 4, hour: Int = 9, limit: Double = 500, least: Double = 1) {
            self.day = day
            self.hour = hour
            self.limit = limit
            self.least = least
        }
    }

    public init(limits: Limits = Limits(), balance: [String: String] = [:], pay: [String: String] = [:]) {
        self.limits = limits
        self.balance = balance
        self.pay = pay
    }

    /// One of the balance's lines, its blanks filled ("{card}").
    public func word(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(balance[key] ?? "", blanks) }
}

/// Autobiller's sums and sentences, word for word with src/lib/autobiller.ts.
public enum AutobillerLines {
    private static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    private static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    private static func utc(_ day: String?) -> DateComponents? {
        let s = String((day ?? "").prefix(10))
        let p = s.split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3, p[0].count == 4, p[1].count == 2, p[2].count == 2, let y = Int(p[0]), let m = Int(p[1]), let d = Int(p[2]) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        // a day that doesn't exist rolls over, as JavaScript's Date does ("2027-02-30" is 2 March)
        guard (1...12).contains(m), (1...31).contains(d), let date = cal.date(from: DateComponents(year: y, month: m, day: d)) else { return nil }
        return cal.dateComponents([.year, .month, .day, .weekday], from: date)
    }

    /// "Thursday 31 December" (chargeDay()): fixed names, no year; "" for a day that isn't one.
    public static func chargeDay(_ day: String?) -> String {
        guard let c = utc(day), let wd = c.weekday, let m = c.month, let d = c.day else { return "" }
        return "\(weekdays[wd - 1]) \(d) \(months[m - 1])"
    }

    /// The next charge day after a day ("YYYY-MM-DD"): next Thursday, never the day itself (nextChargeDay()).
    public static func nextChargeDay(_ today: String, day chargeDay: Int = 4) -> String {
        guard let c = utc(today) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        guard let start = cal.date(from: DateComponents(year: c.year, month: c.month, day: c.day)),
              let next = cal.date(byAdding: .day, value: 1, to: start) else { return "" }
        let wd = cal.component(.weekday, from: next)
        let isoDow = wd == 1 ? 7 : wd - 1
        guard let due = cal.date(byAdding: .day, value: (chargeDay - isoDow + 7) % 7, to: next) else { return "" }
        let d = cal.dateComponents([.year, .month, .day], from: due)
        return String(format: "%04d-%02d-%02d", d.year ?? 0, d.month ?? 0, d.day ?? 0)
    }

    /// The balance's line (balanceLine()): on, with its card; or what it does.
    public static func balanceLine(_ a: AutobillerState?, words: AutobillerWords) -> String {
        guard let a, a.on else { return words.word("off") }
        return words.word("on", ["card": a.cardName ?? "card"])
    }

    /// Under the balance when it's below zero and Autobiller's on: when it's charged (owesLine()); nil otherwise.
    public static func owesLine(_ a: AutobillerState?, words: AutobillerWords) -> String? {
        guard let a, a.on, a.owe > 0 else { return nil }
        if let c = a.charge, c.status == "told" || c.status == "charging" {
            return words.word("owesCharge", ["total": Words.money(c.charged ?? c.total, cents: true), "day": chargeDay(c.dueOn)])
        }
        guard let next = a.nextOn, !next.isEmpty else { return nil }
        return words.word("owesNext", ["day": chargeDay(next)])
    }
}
