import Foundation

/// A lender or insurer we compare (GET /api/partners): what each publishes about itself, side by side, never a rating or
/// a recommendation.
public struct Partner: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var kind: String
    public var slug: String
    public var name: String
    public var licence: String?
    public var blurb: String?
    public var rateFrom: Double?
    public var comparisonRate: Double?
    public var comparisonBasis: String?
    public var establishmentFee: Double?
    public var monthlyFee: Double?
    public var minAmount: Double?
    public var maxAmount: Double?
    public var minTermMonths: Double?
    public var maxTermMonths: Double?
    /// What an insurer publishes about its cover, by INSURANCE_FEATURES' keys.
    public var features: [String: JSON]
    public var pdsURL: String?
    public var tmdURL: String?
    public var privacyURL: String?
    public var referralURL: String?
    public var acceptsLeads: Bool
    public var commissionNote: String?
    public var sponsored: Bool
    /// A company that inspects or books a mechanic (migration 160): an example while we're testing, whether it's switched on,
    /// what it charges from and how soon its report comes, and the states it works in and the categories it looks at (none
    /// given: all of them).
    public var sample: Bool
    public var active: Bool
    public var priceFrom: Double?
    public var turnaround: String?
    public var states: [String]
    public var categories: [String]

    enum CodingKeys: String, CodingKey {
        case id, kind, slug, name, licence, blurb, features, sponsored, sample, active, turnaround, states, categories
        case priceFrom = "price_from"
        case rateFrom = "rate_from", comparisonRate = "comparison_rate", comparisonBasis = "comparison_basis"
        case establishmentFee = "establishment_fee", monthlyFee = "monthly_fee", minAmount = "min_amount", maxAmount = "max_amount"
        case minTermMonths = "min_term_months", maxTermMonths = "max_term_months"
        case pdsURL = "pds_url", tmdURL = "tmd_url", privacyURL = "privacy_url", referralURL = "referral_url"
        case acceptsLeads = "accepts_leads", commissionNote = "commission_note"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        kind = c.or(.kind, "")
        slug = c.or(.slug, "")
        name = c.or(.name, "")
        licence = c.maybe(.licence)
        blurb = c.maybe(.blurb)
        rateFrom = c.maybe(.rateFrom)
        comparisonRate = c.maybe(.comparisonRate)
        comparisonBasis = c.maybe(.comparisonBasis)
        establishmentFee = c.maybe(.establishmentFee)
        monthlyFee = c.maybe(.monthlyFee)
        minAmount = c.maybe(.minAmount)
        maxAmount = c.maybe(.maxAmount)
        minTermMonths = c.maybe(.minTermMonths)
        maxTermMonths = c.maybe(.maxTermMonths)
        features = c.or(.features, [:])
        pdsURL = c.maybe(.pdsURL)
        tmdURL = c.maybe(.tmdURL)
        privacyURL = c.maybe(.privacyURL)
        referralURL = c.maybe(.referralURL)
        acceptsLeads = c.or(.acceptsLeads, false)
        commissionNote = c.maybe(.commissionNote)
        sponsored = c.or(.sponsored, false)
        sample = c.or(.sample, false)
        active = c.or(.active, true)
        priceFrom = c.amount(.priceFrom)
        turnaround = c.maybe(.turnaround)
        states = c.or(.states, [])
        categories = c.or(.categories, [])
    }

    public init(id: String = "", kind: String, slug: String = "", name: String, licence: String? = nil, blurb: String? = nil, commissionNote: String? = nil) {
        self.id = id; self.kind = kind; self.slug = slug; self.name = name; self.licence = licence; self.blurb = blurb
        rateFrom = nil; comparisonRate = nil; comparisonBasis = nil; establishmentFee = nil; monthlyFee = nil
        minAmount = nil; maxAmount = nil; minTermMonths = nil; maxTermMonths = nil; features = [:]
        pdsURL = nil; tmdURL = nil; privacyURL = nil; referralURL = nil; acceptsLeads = false; self.commissionNote = commissionNote; sponsored = false
        sample = false; active = true; priceFrom = nil; turnaround = nil; states = []; categories = []
    }
}

/// A listing's finance estimate (the API's listingEstimate() on its price): what it'd cost a week at the lowest rate the
/// lenders we compare advertise, with that rate's comparison rate and its basis. None while it's not for sale.
public struct FinanceEstimate: Decodable, Sendable, Hashable {
    public var weekly: Double
    public var amount: Double
    public var months: Double
    public var rate: Double
    public var comparisonRate: Double
    public var basis: String

    enum CodingKeys: String, CodingKey { case weekly, amount, months, rate, basis, comparisonRate = "comparison_rate" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        weekly = c.or(.weekly, 0)
        amount = c.or(.amount, 0)
        months = c.or(.months, 60)
        rate = c.or(.rate, 0)
        comparisonRate = c.or(.comparisonRate, 0)
        basis = c.or(.basis, "")
    }

    public init(weekly: Double = 0, amount: Double, months: Double, rate: Double, comparisonRate: Double = 0, basis: String) {
        self.weekly = weekly; self.amount = amount; self.months = months; self.rate = rate; self.comparisonRate = comparisonRate; self.basis = basis
    }
}

/// A loan's repayments and totals (loan() in src/lib/finance.ts).
public struct LoanResult: Sendable, Hashable {
    public var perPeriod: Double
    public var periods: Int
    public var totalPaid: Double
    public var totalInterest: Double
    public var fees: Double
}

/// Finance and insurance's words (shared.json "words.finance", from src/lib/pageWords.ts, finance.ts and partners.ts): the
/// pages', the listing's box, "Ask them to call me", the comparison rate warning and the referrer notes word for word, the
/// insurers' features and the calculator's choices. The sentences with a number or a name in them are `FinanceLines`.
public struct FinanceWords: Decodable, Sendable, Hashable {
    public struct Feature: Decodable, Sendable, Hashable { public var key: String; public var label: String }

    public var page: [String: String]
    /// FINANCE_PAGE.important: the lines under "Important information".
    public var important: [String]
    public var insurance: [String: String]
    public var covers: [String]
    /// The types of cover, each with what it covers.
    public var types: [[String]]
    public var box: [String: String]
    public var lead: [String: String]
    /// The comparison rate warning, the law's own words.
    public var warning: String
    /// What we are and aren't (a referrer, not a lender or an insurer), by kind.
    public var referrer: [String: String]
    public var features: [Feature]
    public var terms: [Int]
    public var balloons: [Int]
    public var freqs: [String]
    public var periods: [String: Int]
    public var freqLabel: [String: String]
    /// What an enquiry's about, by kind (KIND_NOUN), for the consent.
    public var kindNoun: [String: String]

    enum CodingKeys: String, CodingKey { case page, insurance, box, lead, warning, referrer, features, terms, balloons, freqs, periods, freqLabel, kindNoun }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let page: [String: JSON] = c.or(.page, [:])
        self.page = page.compactMapValues(\.string)
        important = { if case let .array(a)? = page["important"] { return a.compactMap(\.string) }; return [] }()
        let insurance: [String: JSON] = c.or(.insurance, [:])
        self.insurance = insurance.compactMapValues(\.string)
        covers = { if case let .array(a)? = insurance["covers"] { return a.compactMap(\.string) }; return [] }()
        types = {
            if case let .array(a)? = insurance["types"] {
                return a.map { t in if case let .array(pair) = t { return pair.compactMap(\.string) }; return [] }
            }
            return []
        }()
        box = c.or(.box, [:])
        lead = c.or(.lead, [:])
        warning = c.or(.warning, "")
        referrer = c.or(.referrer, [:])
        features = c.or(.features, [])
        terms = c.or(.terms, [1, 2, 3, 4, 5, 6, 7])
        balloons = c.or(.balloons, [0, 10, 20, 30, 40])
        freqs = c.or(.freqs, ["weekly", "fortnightly", "monthly"])
        periods = c.or(.periods, ["weekly": 52, "fortnightly": 26, "monthly": 12])
        freqLabel = c.or(.freqLabel, ["weekly": "week", "fortnightly": "fortnight", "monthly": "month"])
        kindNoun = c.or(.kindNoun, [:])
    }
}

/// Finance and insurance the website's way (src/lib/finance.ts, pageWords.ts, partners.ts), held by app.json. The Android
/// app's are the same.
public enum FinanceLines {
    static let periodsPerYear: [String: Double] = ["weekly": 52, "fortnightly": 26, "monthly": 12]

    /// Repayment per period for a loan with an optional balloon (a final lump sum), the rate % a year (repayment()).
    public static func repayment(_ amount: Double, rate: Double, months: Double, freq: String = "weekly", balloon: Double = 0) -> Double {
        let per = periodsPerYear[freq] ?? 52
        let n = max(1, Words.jsRound(months / 12 * per))
        let l = max(0, amount), b = min(max(0, balloon), l)
        if l == 0 { return 0 }
        let r = rate / 100 / per
        if r == 0 { return (l - b) / n }
        let f = pow(1 + r, n)
        return ((l - b / f) * r) / (1 - 1 / f)
    }

    /// A loan's repayments and totals, the lender's fees in (loan()).
    public static func loan(_ amount: Double, rate: Double, months: Double, freq: String, balloon: Double = 0, establishment: Double = 0, monthly: Double = 0) -> LoanResult {
        let per = periodsPerYear[freq] ?? 52
        let periods = max(1, Words.jsRound(months / 12 * per))
        let perPeriod = repayment(amount, rate: rate, months: months, freq: freq, balloon: balloon)
        let fees = establishment + monthly * months
        let totalPaid = perPeriod * periods + min(balloon, amount) + fees
        return LoanResult(perPeriod: perPeriod, periods: Int(periods), totalPaid: totalPaid, totalInterest: max(0, totalPaid - amount - fees), fees: fees)
    }

    // ---- the finance page's sentences (FINANCE_PAGE)

    /// `way` is how an asking price shows (price_type, migration 164): one on application has none to show.
    public static func listing(_ id: Int64, buyNow: Bool, asking: Bool, way: String? = nil) -> String {
        let price = way == "poa" ? "Its price is on application, so put in the one the seller gives you."
            : "The price shown is its \(way == "plus_gst" ? "full price, including GST" : asking ? "asking price" : buyNow ? "Buy Now price" : "current bid")."
        return "(Listing #\(id)). \(price) You pay the seller directly: there are no buyer fees."
    }
    public static func years(_ n: Int) -> String { "\(n) yr\(n > 1 ? "s" : "")" }
    public static func rateHint(_ lowest: Bool) -> String {
        lowest ? "Starts at the lowest advertised rate below. Yours depends on your circumstances." : "Enter a rate to estimate repayments."
    }
    public static func interest(_ years: Int) -> String { "Interest over \(years) year\(years > 1 ? "s" : "")" }
    public static func perPeriod(_ freq: String) -> String { "Est. \(freq) repayment" }
    public static func outside(_ range: String) -> String { "Outside this lender’s usual loan amounts or terms (\(range))." }
    public static func basis(_ basis: String?) -> String { "*Comparison rate based on \((basis ?? "").isEmpty ? "a $30,000 secured loan over 5 years" : basis!). " }
    /// INSURANCE_PAGE.listing().
    public static func insuranceListing(_ id: Int64) -> String { "(Listing #\(id)). We’ll pass its make, model and year to the insurer you choose." }

    // ---- the lenders' and insurers' lines (pageWords.ts)

    /// partnerAbout(): its licence and what it says about itself.
    public static func about(_ p: Partner) -> String { [p.licence, p.blurb].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ") }

    /// partnerFits(): a loan inside the lender's usual amounts and terms.
    public static func fits(_ p: Partner, amount: Double, months: Double) -> Bool {
        (p.minAmount == nil || amount >= p.minAmount!) && (p.maxAmount == nil || amount <= p.maxAmount!)
            && (p.maxTermMonths == nil || months <= p.maxTermMonths!) && (p.minTermMonths == nil || months >= p.minTermMonths!)
    }

    // JavaScript's truthiness for a number that may be missing
    private static func set(_ v: Double?) -> Double? { v.flatMap { $0 == 0 || $0.isNaN ? nil : $0 } }

    /// partnerRange(): "$5,000 to $100,000, 12 to 60 months".
    public static func range(_ p: Partner) -> String {
        "\(set(p.minAmount).map { Words.money($0) } ?? "any") to \(set(p.maxAmount).map { Words.money($0) } ?? "any"), \(Words.plain(set(p.minTermMonths) ?? 12)) to \(Words.plain(set(p.maxTermMonths) ?? 84)) months"
    }

    /// partnerFees(): "$350 upfront, $10/month", or "None listed".
    public static func fees(_ p: Partner) -> String {
        let all = [set(p.establishmentFee).map { "\(Words.money($0)) upfront" }, set(p.monthlyFee).map { "\(Words.money($0))/month" }].compactMap { $0 }
        return all.isEmpty ? "None listed" : all.joined(separator: ", ")
    }

    /// What a listing's price is for the finance page (financeStartPrice()'s listing).
    public struct PriceOf: Sendable, Hashable {
        public var method: String?
        public var askingPrice: Double?
        public var startPrice: Double?
        public var buyNowPrice: Double?
        public var currentBid: Double?

        public init(method: String? = nil, askingPrice: Double? = nil, startPrice: Double? = nil, buyNowPrice: Double? = nil, currentBid: Double? = nil) {
            self.method = method; self.askingPrice = askingPrice; self.startPrice = startPrice; self.buyNowPrice = buyNowPrice; self.currentBid = currentBid
        }
    }

    /// financeStartPrice(): the listing's price, else the link's (between $1,000 and $2,000,000), else $25,000. One with its
    /// price on application has none to start from (migration 164).
    public static func startPrice(_ lot: PriceOf?, price: String?) -> Double {
        if let lot {
            let own = Words.jsRound(lot.method == "classified" ? lot.askingPrice ?? lot.startPrice ?? 0 : set(lot.buyNowPrice) ?? max(lot.currentBid ?? 0, lot.startPrice ?? 0))
            if own > 0 { return own }
        }
        let n = price.map { JSON.string($0).jsNumber } ?? 0
        let wanted = n.isNaN || n == 0 ? 25000 : n
        return Words.jsRound(min(max(wanted, 1000), 2_000_000))
    }

    /// The form encoding URLSearchParams writes: letters, digits and * - . _ as they are, a space as +, the rest %XX.
    static func form(_ s: String) -> String {
        var out = ""
        for b in s.utf8 {
            switch b {
            case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x2A, 0x2D, 0x2E, 0x5F: out.append(Character(Unicode.Scalar(b)))
            case 0x20: out.append("+")
            default: out += String(format: "%%%02X", b)
            }
        }
        return out
    }

    private static func query(_ pairs: [(String, String)]) -> String { pairs.map { "\(form($0.0))=\(form($0.1))" }.joined(separator: "&") }

    /// financeLink(): the lender's link through /go, with the loan and the listing.
    public static func financeLink(_ slug: String, amount: Double, months: Double, lot: (id: Int64, make: String?, model: String?, year: Int?)?) -> String {
        var q = [("src", "finance"), ("amount", Words.plain(amount)), ("term", Words.plain(months))]
        if let lot {
            q += [("lot", String(lot.id)), ("make", lot.make ?? ""), ("model", lot.model ?? ""), ("year", lot.year.flatMap { $0 == 0 ? nil : String($0) } ?? "")]
        }
        return "/go/\(slug)?\(query(q))"
    }

    /// insuranceLink(): the insurer's link through /go, with what's being insured and where it'll be kept.
    public static func insuranceLink(_ slug: String, make: String, model: String, year: String, postcode: String, lot: Int64?) -> String {
        var q = [("src", "insurance"), ("make", make), ("model", model), ("year", year), ("postcode", postcode)]
        if let lot { q.append(("lot", String(lot))) }
        return "/go/\(slug)?\(query(q))"
    }

    /// insuranceFeature(): what the insurer publishes, "Not stated", an excess in dollars, "Yes" or "No".
    public static func feature(_ v: JSON?, key: String, words: FinanceWords?) -> String {
        guard let v, v != .null, v != .string("") else { return words?.insurance["notStated"] ?? "Not stated" }
        if key == "excess_from", case let .number(n) = v { return Words.money(n) }
        if v == .bool(true) { return words?.insurance["yes"] ?? "Yes" }
        if v == .bool(false) { return words?.insurance["no"] ?? "No" }
        return v.jsString
    }

    /// listingFor(): "2018 Toyota HiLux SR5 (Listing #10599)".
    public static func listingFor(id: Int64, title: String) -> String { "\(title) (Listing #\(id))" }

    /// insuranceFor(): the listing, or the year, make and model typed.
    public static func insuranceFor(lot: (id: Int64, title: String)?, year: String, make: String, model: String) -> String? {
        if let lot { return listingFor(id: lot.id, title: lot.title) }
        let typed = [year, make, model].filter { !$0.isEmpty }.joined(separator: " ")
        return typed.isEmpty ? nil : typed
    }

    /// FINANCE_BOX.note(): the listing's estimate, how it's worked out, and the comparison rate warning.
    public static func boxNote(_ e: FinanceEstimate, buyNow: Bool, asking: Bool, way: String? = nil, warning: String) -> String {
        "*Estimate only, not an offer of credit. \(Words.money(e.amount)) (the \(way == "plus_gst" ? "full price, including GST" : asking ? "asking price" : buyNow ? "Buy Now price" : "current price")) over \(Words.plain(Words.jsRound(e.months / 12))) years at \(Words.plain(e.rate))% p.a., the lowest advertised rate from the lenders we compare. Comparison rate based on \(e.basis). \(warning)"
    }

    // ---- "Ask them to call me" (partners.ts)

    /// The trailing white space JavaScript's \s*$ takes off.
    private static func trimEnd(_ s: String) -> String {
        var u = Array(s.utf16)
        while let last = u.last, LegalText.space(last) { u.removeLast() }
        return String(decoding: u, as: UTF16.self)
    }

    /// consentText(): exactly what the member agrees we pass on, to whom, and why (the API keeps its own copy of the same words).
    public static func consent(_ p: Partner, withVehicle: Bool, kindNoun: [String: String]) -> String {
        let who = (p.licence ?? "").isEmpty ? p.name : "\(p.name) (\(p.licence!))"
        var fee = ""
        if let note = p.commissionNote, !note.isEmpty {
            let trimmed = trimEnd(note)
            fee = " " + (trimmed.isEmpty || trimmed.hasSuffix(".") ? trimmed : trimmed + ".")
        }
        let extra: String
        switch p.kind {
        case "finance": extra = ", the loan amount, deposit, term and balloon I've entered"
        case "insurance": extra = ", the cover I've chosen"
        case "transport": extra = ", any notes I add, and the suburb the vehicle is collected from"
        case "warranty": extra = ", the vehicle's odometer reading and any notes I add"
        default: extra = ", any notes I add, and the vehicle's location"
        }
        let pc = p.kind == "transport" ? "the postcode I want it delivered to" : "postcode"
        let what = "my name, mobile, email, \(pc)\(withVehicle ? ", the item I'm looking at" : "")\(extra)"
        return "I agree that Tyrebiter can share \(what) with \(who) so they can contact me by phone, SMS and email about \(kindNoun[p.kind] ?? "").\(fee) \(p.name)'s privacy policy applies to what they do with my details."
    }

    public static func leadTitle(_ kind: String, _ name: String) -> String {
        kind == "inspection" ? "Order a mechanical inspection." : kind == "finance" ? "Talk to \(name)." : kind == "transport" ? "Get a transport quote from \(name)." : "Get a quote from \(name)."
    }
    public static func leadMobile(_ name: String) -> String { "Add your details and verify your mobile first, so \(name) can reach you." }
    public static func leadDirect(_ name: String) -> String { "Or go straight to \(name)'s site without sharing anything with us: use \"Check your rate\" or \"Get a quote\"." }
    public static func leadSent(_ name: String, _ kind: String) -> String {
        "\(name) will be in touch\(kind == "inspection" ? " to confirm the price and a time. The report comes to you by email" : kind == "transport" ? " with a quote" : "")."
    }
    public static func leadPostcode(_ kind: String, needed: Bool) -> String { "\(kind == "transport" ? "Deliver to (postcode)" : "Postcode")\(needed ? "" : " (optional)")" }
    public static func leadSend(_ kind: String) -> String { kind == "inspection" ? "Order the inspection" : "Send my details" }
    public static func theirPrivacy(_ name: String) -> String { "\(name) privacy policy ›" }

    /// isPostcode(): four digits.
    public static func isPostcode(_ s: String) -> Bool { s.utf8.count == 4 && s.utf8.allSatisfy { $0 >= 0x30 && $0 <= 0x39 } }
}

extension TyrebiterAPI {
    /// The lenders and insurers we compare (and the rest), each as it publishes itself.
    public func partners() async throws -> [Partner] {
        struct Answer: Decodable { var partners: [Partner]? }
        return (try JSONDecoder().decode(Answer.self, from: try await get("/api/partners"))).partners ?? []
    }

    /// "Ask them to call me": the member's own verified details to one partner, with their consent (the API sends what
    /// it has on file, never what the app says, and keeps the consent's words). Answers the enquiry's reference.
    public func sendLead(partnerId: String, kind: String, lotId: Int64?, postcode: String, details: [String: JSON]) async throws -> String {
        var body: [String: JSON] = ["partnerId": .string(partnerId), "kind": .string(kind), "postcode": .string(postcode), "consent": .bool(true), "details": .object(details)]
        if let lotId { body["lotId"] = .number(Double(lotId)) }
        let data = try await call("POST", "/api/leads", body: .object(body))
        struct Answer: Decodable { var ref: String? }
        return (try? JSONDecoder().decode(Answer.self, from: data))?.ref ?? ""
    }
}
