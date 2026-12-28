import Foundation

// Before you buy (migration 160; register section 114; src/lib/beforeYouBuy.ts): having it looked over by a company that
// does inspections, booked and paid for on its own site; Find a mechanic, the businesses here with a workshop near a place
// and a company that books one online; and the vehicle history reports a member has bought. A report is bought on the
// website, in the phone's browser (it's read here, and Apple and Google sell what's read in an app through their own
// shops); its words are the API's. The rest are shared.json's words.beforeYouBuy, held to the website's by
// tests/fixtures/words/app.json's partnersFor, bookingPartners, nearState, reportGo, workshopAway and workshopsFound cases.

public struct BeforeYouBuyWords: Decodable, Sendable, Hashable {
    /// The two rows under a listing's check.
    public var rows: WordSet
    public var inspections: WordSet
    public var mechanics: WordSet
    /// What a company's card says.
    public var card: WordSet
    /// Who does it, and that we may be paid a commission: under the companies that inspect, and those that book a workshop.
    public var note: String
    public var mechanicNote: String
    /// What an inspector says it checks, in the order they're compared.
    public var features: [Feature]
    /// How long a report's waited for before we say it's taking longer than usual.
    public var waitSeconds: Int
    public var reports: WordSet
    /// Booking an inspection, step by step.
    public var steps: [Step]

    public struct Feature: Decodable, Sendable, Hashable {
        public var key: String
        public var label: String
    }
    public struct Step: Decodable, Sendable, Hashable {
        public var title: String
        public var text: String
    }

    enum CodingKeys: String, CodingKey { case rows, inspections, mechanics, card, note, mechanicNote, features, waitSeconds, reports }
    private struct Steps: Decodable { var steps: [Step]? }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        rows = c.or(.rows, WordSet())
        inspections = c.or(.inspections, WordSet())
        mechanics = c.or(.mechanics, WordSet())
        card = c.or(.card, WordSet())
        note = c.or(.note, "")
        mechanicNote = c.or(.mechanicNote, "")
        features = c.or(.features, [])
        waitSeconds = c.or(.waitSeconds, 20)
        reports = c.or(.reports, WordSet())
        steps = (c.maybe(.inspections) as Steps?)?.steps ?? []
    }

    /// "Buy now, $24.95 ›" (reportGo())
    public func reportGo(_ price: Double) -> String { Words.fill(rows["reportGo"], ["price": Words.moneyAuto(price)]) }
    public func forListing(_ title: String, place: String) -> String { Words.fill(inspections["forListing"], ["title": title, "place": place]) }
    public func nobody(_ place: String) -> String { Words.fill(inspections["none"], ["place": place]) }
    public func licence(_ number: String) -> String { Words.fill(mechanics["licence"], ["number": number]) }

    /// How far a workshop is: "12 km away" (workshopAway()).
    public func away(_ km: Double) -> String { km < 1 ? mechanics["near"] : Words.fill(mechanics["away"], ["km": String(Int(Words.jsRound(km)))]) }

    /// What was found: "4 within 50 km of Toowoomba", or that nobody was, by the place as it's looked up ("Toowoomba, QLD
    /// 4350", or a postcode) (workshopsFound()).
    public func found(_ n: Int, km: Int, near: String) -> String {
        let place = near.replacingOccurrences(of: ", [A-Z]{2,3} [0-9]{4}$", with: "", options: .regularExpression)
        return Words.fill(mechanics[n > 0 ? "found" : "none"], ["n": String(n), "km": String(km), "place": place])
    }

    // MARK: the companies

    /// "From $289", or nothing when they haven't said (partnerFrom()).
    public func from(_ p: Partner) -> String? { p.priceFrom.flatMap { $0 > 0 ? Words.fill(card["from"], ["price": Words.moneyAuto($0)]) : nil } }

    /// Where one works: "All of Australia", or "Covers Queensland and New South Wales"; `place` names a state
    /// (partnerPlaces()).
    public func places(_ p: Partner, place: (String) -> String) -> String {
        let names = p.states.map(place).filter { !$0.isEmpty }
        if names.isEmpty || names.count >= 8 { return card["everywhere"] }
        return Words.fill(card["covers"], ["places": names.count > 1 ? "\(names.dropLast().joined(separator: ", ")) and \(names[names.count - 1])" : names[0]])
    }

    /// One thing an inspector's compared by.
    public struct Fact: Sendable, Hashable, Identifiable {
        public var label: String
        public var value: String
        public var id: String { label }

        public init(label: String, value: String) { self.label = label; self.value = value }
    }

    /// What an inspector's compared by, label by label: its price, how soon its report comes, and what it says it checks
    /// (inspectorFacts()).
    public func facts(_ p: Partner) -> [Fact] {
        var out: [Fact] = []
        if let from = from(p) { out.append(Fact(label: card["price"], value: from)) }
        if let t = p.turnaround, !t.isEmpty { out.append(Fact(label: card["report"], value: t)) }
        for f in features {
            guard let v = p.features[f.key], !v.isNull, v != .bool(false), v != .number(0), !v.jsString.isEmpty else { continue }
            out.append(Fact(label: f.label, value: v.jsString))
        }
        return out
    }

    /// Whether a company works in a state and looks at that kind of listing (one that gives neither works everywhere, on
    /// anything); a state or category that isn't known rules nobody out (partnerCovers()).
    private static func covers(_ p: Partner, state: String?, category: String?) -> Bool {
        let state = state ?? "", category = category ?? ""
        return (p.states.isEmpty || state.isEmpty || p.states.contains(state.uppercased())) && (p.categories.isEmpty || category.isEmpty || p.categories.contains(category))
    }

    /// The companies of a kind ("inspection" or "mechanic") that cover it, in the order the API gives them (partnersFor()).
    public static func partners(_ all: [Partner]?, kind: String, state: String? = nil, category: String? = nil) -> [Partner] {
        (all ?? []).filter { $0.kind == kind && $0.active && !($0.referralURL ?? "").isEmpty && covers($0, state: state, category: category) }
    }

    /// The state a place is in ("Toowoomba, QLD 4350"), or none for a postcode on its own (nearState()).
    public static func state(_ near: String?) -> String? {
        guard let near, let at = near.range(of: ", [A-Z]{2,3} [0-9]{4}$", options: .regularExpression) else { return nil }
        return near[at].dropFirst(2).split(separator: " ").first.map(String.init)
    }

    /// The way to a company's own site, through ours: counted, with the listing's details where they take them.
    public static func link(_ p: Partner, from: String, lot: Int64? = nil) -> String { "/go/\(p.slug)?\(lot.map { "lot=\($0)&" } ?? "")src=\(from)" }
}

/// A business's workshop near a place (workshops_near()), and how far it is.
public struct Workshop: Decodable, Sendable, Hashable, Identifiable {
    public var slug: String
    public var name: String
    public var logoURL: String?
    public var colour: String?
    public var street: String?
    public var suburb: String?
    public var state: String?
    public var postcode: String?
    public var phone: String?
    public var link: String?
    public var licence: String?
    public var distance: Double
    public var id: String { slug }

    enum CodingKeys: String, CodingKey {
        case slug, name, colour, street, suburb, state, postcode, phone, link, licence, distance
        case logoURL = "logo_url"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = c.or(.slug, "")
        name = c.or(.name, "")
        logoURL = c.maybe(.logoURL)
        colour = c.maybe(.colour)
        street = c.maybe(.street)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
        postcode = c.maybe(.postcode)
        phone = c.maybe(.phone)
        link = c.maybe(.link)
        licence = c.maybe(.licence)
        distance = c.amount(.distance) ?? 0
    }
}

/// The workshops near a place, nearest first, and how far that went; no list for a place there isn't.
public struct Workshops: Decodable, Sendable, Equatable {
    public var within: Int?
    public var workshops: [Workshop]?

    enum CodingKeys: String, CodingKey { case within, workshops }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        within = c.maybe(.within)
        workshops = c.maybe(.workshops)
    }
}

// MARK: the history reports they've bought

/// A history report they've bought: what it's for, where it's up to ("waiting", "ready" or "failed") and what they paid.
public struct ReportRow: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var what: String
    public var status: String
    public var at: String?
    public var lot: Int64?
    public var sale: ServiceSale?

    enum CodingKeys: String, CodingKey { case id, what, status, at, lot, sale }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        what = c.or(.what, "")
        status = c.or(.status, "")
        at = c.maybe(.at)
        lot = c.maybe(.lot)
        sale = c.maybe(.sale)
    }
}

/// One part of a report in words, as the API writes it (reportSections()): what it's about, how it looks, what it says, its
/// details, and what to do about it.
public struct ReportSection: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var title: String
    public var look: BackgroundLook
    public var says: String
    public var rows: [Row]
    public var notes: [String]
    public var id: String { key }

    public struct Row: Decodable, Sendable, Hashable {
        public var label: String
        public var value: String
    }

    enum CodingKeys: String, CodingKey { case key, title, look, says, rows, notes }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = c.or(.key, "")
        title = c.or(.title, "")
        look = BackgroundLook(rawValue: c.or(.look, "none")) ?? .none
        says = c.or(.says, "")
        rows = c.or(.rows, [])
        notes = c.or(.notes, [])
    }
}

/// One of them, its buyer's alone: in words once it's ready, with its PDF and, when it came with one, the PPSR's
/// certificate.
public struct ReportDoc: Decodable, Sendable, Hashable {
    public var id: String
    public var what: String
    public var status: String
    public var at: String?
    public var lot: Int64?
    public var sale: ServiceSale?
    public var certificate: Bool
    public var sections: [ReportSection]
    public var foot: String

    enum CodingKeys: String, CodingKey { case id, what, status, at, lot, sale, certificate, sections, foot }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        what = c.or(.what, "")
        status = c.or(.status, "")
        at = c.maybe(.at)
        lot = c.maybe(.lot)
        sale = c.maybe(.sale)
        certificate = c.or(.certificate, false)
        sections = c.or(.sections, [])
        foot = c.or(.foot, "")
    }
}

extension TyrebiterAPI {
    /// The workshops near a place ("Toowoomba, QLD 4350", or a postcode), within so many kilometres (50 when they don't say).
    public func workshops(near: String, within: String? = nil) async throws -> Workshops {
        let far = (within ?? "").isEmpty ? "" : "&within=\(Self.enc(within ?? ""))"
        return try JSONDecoder().decode(Workshops.self, from: try await get("/api/mechanics?near=\(Self.enc(near))\(far)"))
    }

    /// The reports they've bought, newest first.
    public func reports() async throws -> [ReportRow] {
        struct Answer: Decodable { var reports: [ReportRow]? }
        return try JSONDecoder().decode(Answer.self, from: try await call("GET", "/api/reports")).reports ?? []
    }

    /// One of them (404 when it isn't theirs).
    public func report(_ id: String) async throws -> ReportDoc { try JSONDecoder().decode(ReportDoc.self, from: try await call("GET", "/api/reports/\(id)")) }

    /// Back from Stripe's page in the phone's browser: the payment recorded, and the report it bought (`ReportDoc.id`), if
    /// it's theirs. Stripe's own message records it as well.
    public func confirmReport(session: String) async throws -> String? {
        struct Answer: Decodable { struct Report: Decodable { var id: String? }; var report: Report? }
        return try JSONDecoder().decode(Answer.self, from: try await call("POST", "/api/services/confirm", body: ["sessionId": .string(session)])).report?.id
    }

    /// The same for a courier paid for there (migration 162): the booking it made.
    public func confirmCourier(session: String) async throws -> CourierBooking? {
        try JSONDecoder().decode(ServiceBought.self, from: try await call("POST", "/api/services/confirm", body: ["sessionId": .string(session)])).courier
    }

    /// Its papers, as PDFs: the report, the PPSR's own certificate, and its tax invoice.
    public func reportPDF(_ id: String) async throws -> Data { try await call("GET", "/api/reports/\(id)/pdf") }
    public func reportCertificate(_ id: String) async throws -> Data { try await call("GET", "/api/reports/\(id)/certificate") }
    public func serviceInvoice(_ sale: Int64) async throws -> Data { try await call("GET", "/api/services/\(sale)/invoice") }
}
