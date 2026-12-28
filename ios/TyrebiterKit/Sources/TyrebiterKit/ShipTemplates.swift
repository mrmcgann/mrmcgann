import Foundation

// Shipping templates (migrations 92 to 94; src/lib/shipTemplates.ts), the website's in the app: a seller's pick-up and
// shipping under a name, set once and used on as many listings as they like, with how quickly they send it, how long each way
// takes, where each cost delivers to, and combined shipping. The API checks each one as it's saved, in the website's words;
// the lines here are held to the website's by tests/fixtures/words/app.json's templateLines, timeRows and templateCounts cases.

/// One of the seller's templates (shipping_templates_of()), with how many of their open listings are on it.
public struct ShippingTemplate: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var name: String
    public var pickup: String
    public var shipFree: Bool
    public var shipping: [ShipOption]
    public var shipArrange: Bool
    public var shipPer: String
    /// What combined shipping costs (0 is free), or nil while it isn't offered.
    public var combine: Double?
    public var listings: Int
    /// The handling time in business days, the order cut-off ("14:00") and each way's delivery time ("2-5").
    public var handling: Int?
    public var cutoff: String?
    public var times: [String]
    /// What it's sent in, for a courier's prices (migration 162).
    public var parcel: Parcel?

    enum CodingKeys: String, CodingKey {
        case id, name, pickup, shipping, combine, listings, handling, cutoff, times, parcel
        case shipFree = "ship_free", shipArrange = "ship_arrange", shipPer = "ship_per"
    }

    public init(id: Int64 = 0, name: String = "", pickup: String = "allowed", shipFree: Bool = false, shipping: [ShipOption] = [], shipArrange: Bool = false,
                shipPer: String = "item", combine: Double? = nil, listings: Int = 0, handling: Int? = nil, cutoff: String? = nil, times: [String] = []) {
        self.id = id; self.name = name; self.pickup = pickup; self.shipFree = shipFree; self.shipping = shipping; self.shipArrange = shipArrange
        self.shipPer = shipPer; self.combine = combine; self.listings = listings; self.handling = handling; self.cutoff = cutoff; self.times = times
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        name = c.or(.name, "")
        pickup = c.or(.pickup, "allowed")
        shipFree = c.or(.shipFree, false)
        shipping = c.or(.shipping, [])
        shipArrange = c.or(.shipArrange, false)
        shipPer = c.or(.shipPer, "item")
        combine = c.amount(.combine)
        listings = c.or(.listings, 0)
        handling = c.maybe(.handling)
        cutoff = c.maybe(.cutoff)
        times = c.or(.times, [])
        parcel = c.maybe(.parcel)
    }
}

/// One of the seller's open listings, to put on a template: `can` until it has a bid or a sale.
public struct TemplateListing: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String
    public var status: String
    public var stockRef: String?
    /// The template it's on now.
    public var template: Int64?
    public var can: Bool

    enum CodingKeys: String, CodingKey { case id, title, status, template, can, stockRef = "stock_ref" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        title = c.or(.title, "")
        status = c.or(.status, "")
        stockRef = c.maybe(.stockRef)
        template = c.maybe(.template)
        can = c.or(.can, false)
    }
}

/// GET /api/seller/shipping-templates: the seller's templates, how many they can have, and (asked for) their open listings.
public struct ShippingTemplates: Decodable, Sendable {
    public var max: Int
    public var templates: [ShippingTemplate]
    public var listings: [TemplateListing]?

    enum CodingKeys: String, CodingKey { case max, templates, listings }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        max = c.or(.max, 20)
        templates = c.or(.templates, [])
        listings = c.maybe(.listings)
    }
}

/// What saving, deleting or putting one on listings did: which it is, how many changed with it and how many kept their own.
public struct TemplateChange: Decodable, Sendable {
    public var id: Int64
    public var changed: Int
    public var kept: Int
    public var listings: Int
    public var applied: Int
    public var templates: [ShippingTemplate]

    enum CodingKeys: String, CodingKey { case id, changed, kept, listings, applied, templates }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, 0)
        changed = c.or(.changed, 0)
        kept = c.or(.kept, 0)
        listings = c.or(.listings, 0)
        applied = c.or(.applied, 0)
        templates = c.or(.templates, [])
    }
}

/// A sentence that counts: with none, with one, and with more ("{n}").
public struct CountWords: Decodable, Sendable, Hashable {
    public var none: String
    public var one: String
    public var many: String

    public func of(_ n: Int) -> String { n == 0 ? none : n == 1 ? one : Words.fill(many, ["n": Words.count(n)]) }
}

/// The templates' words (shared.json words.templates: TEMPLATES_PAGE), what a seller chooses from, and a new one as it starts.
public struct TemplateWords: Decodable, Sendable, Hashable {
    public struct Limits: Decodable, Sendable, Hashable {
        public var max: Int
        public var name: Int
        public var combine: Int
    }

    public var limits: Limits
    public var times: [Choice<String>]
    public var handling: [Choice<String>]
    public var cutoffs: [Choice<String>]
    public var blank: [String: JSON]
    public var words: [String: String]
    public var counts: [String: CountWords]

    enum CodingKeys: String, CodingKey { case limits, times, handling, cutoffs, blank, words, counts }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        limits = c.or(.limits, Limits(max: 20, name: 40, combine: 1000))
        times = c.or(.times, [])
        handling = c.or(.handling, [])
        cutoffs = c.or(.cutoffs, [])
        blank = c.or(.blank, [:])
        words = c.or(.words, [:])
        counts = c.or(.counts, [:])
    }

    /// One of the words, its blank filled ("{name}").
    public subscript(_ key: String, _ blanks: [String: String] = [:]) -> String { Words.fill(words[key] ?? "", blanks) }
    private func count(_ key: String, _ n: Int) -> String { counts[key]?.of(n) ?? "" }

    /// "On 3 listings".
    public func on(_ n: Int) -> String { count("on", n) }
    /// "Delete it? Its 3 listings keep their shipping as it is now."
    public func removeAsk(_ n: Int) -> String { count("removeAsk", n) }
    public func deleted(_ n: Int) -> String { count("deleted", n) }
    /// "Use it on 2 listings".
    public func useGo(_ n: Int) -> String { count("useGo", n) }
    /// "Saved. 2 listings changed with it. 1 listing with a bid or a sale keeps its shipping until it's relisted."
    public func saved(changed: Int, kept: Int) -> String { count("saved", changed) + count("savedKept", kept) }
    public func used(applied: Int, kept: Int) -> String { count("used", applied) + count("usedKept", kept) }

    /// What a template says, as a listing on it would (templateLines()), its cut-off on the seller's own clock (`zone`:
    /// their state's city).
    public func lines(_ t: ShippingTemplate, zone: String) -> [String] {
        var out = Words.deliveryLines(pickup: t.pickup, shipping: t.shipping, shipArrange: t.shipArrange, shipFree: t.shipFree, shipPer: t.shipPer,
                                      suburb: nil, state: nil, shipCombine: t.combine, shipHandling: t.handling.map(Double.init), shipCutoff: t.cutoff,
                                      shipTimes: t.times, zone: zone)
        if t.pickup != "must" && !t.shipFree && !Words.cleanShipping(t.shipping).isEmpty { out.append(self[t.shipPer == "order" ? "perOrder" : "perItem"]) }
        return out
    }
}

extension Words {
    /// Whether a template ships (free, or its own costs), so it has delivery times (templateShips()).
    public static func templateShips(pickup: String, shipFree: Bool, shipping: [ShipOption]) -> Bool {
        pickup != "must" && (shipFree || !cleanShipping(shipping).isEmpty)
    }

    /// A template's delivery times by the rows on the page, one for free shipping or for each cost, however far it's filled
    /// in (timeRows()).
    public static func timeRows(shipFree: Bool, rows: Int, times: [String]) -> [String] {
        (0..<(shipFree ? 1 : rows)).map { $0 < times.count ? times[$0] : "" }
    }
}

/// A template being made or changed: its pick-up and shipping as List an item's Shipping step holds a listing's (`form`), and
/// what only a template has, as it's typed or chosen.
public struct TemplateDraft: Sendable, Equatable {
    public var id: Int64?
    public var name = ""
    public private(set) var form = ListingForm()
    /// What combined shipping costs, as it's typed; nil while it isn't offered.
    public var combine: String?
    /// The handling time's key ("0" to "10"), or "" until it's chosen.
    public var handling = ""
    public var cutoff = "12:00"
    /// Each row's delivery time ("2-5"), or "" until it's chosen.
    public private(set) var times: [String] = []

    /// A new one, as the website starts it (`blank`: BLANK_TEMPLATE).
    public init(blank: [String: JSON] = [:]) {
        form = ListingForm(blank.filter { ["pickup", "ship_free", "shipping", "ship_arrange", "ship_per"].contains($0.key) })
        if let c = blank["cutoff"]?.string, !c.isEmpty { cutoff = c }
    }

    /// One of theirs, to change.
    public init(_ t: ShippingTemplate) {
        id = t.id
        name = t.name
        form.use(t)
        combine = t.combine.map { Words.costText($0) }
        handling = t.handling.map(String.init) ?? ""
        cutoff = t.cutoff ?? "12:00"
        times = Words.timeRows(shipFree: t.shipFree, rows: t.shipping.count, times: t.times)
    }

    public var pickup: String { form.text("pickup").isEmpty ? "allowed" : form.text("pickup") }
    private var options: [ShipOption] { form.shipping.map { ShipOption(label: $0.label, cost: .string($0.cost), to: $0.to) } }
    /// It ships, so it needs its delivery times.
    public var ships: Bool { Words.templateShips(pickup: pickup, shipFree: form.flag("ship_free"), shipping: options) }

    private mutating func again() { times = Words.timeRows(shipFree: form.flag("ship_free"), rows: form.shipping.count, times: times) }

    /// A buyer who must pick it up has no shipping, and nothing to combine.
    public mutating func pick(_ way: String) {
        form.set("pickup", way)
        if way == "must" { mode("none") }
    }

    public mutating func mode(_ mode: String) {
        form.setShipMode(mode)
        if mode != "costs" { combine = nil }
        again()
    }

    public mutating func set(rows: [ShipRow]) {
        form.shipping = rows
        again()
    }

    public mutating func addRow() { set(rows: form.shipping + [ShipRow()]) }

    /// A cost taken off goes with its own delivery time; the last one takes combined shipping with it.
    public mutating func removeRow(_ i: Int) {
        guard form.shipping.indices.contains(i) else { return }
        form.shipping.remove(at: i)
        if times.indices.contains(i) { times.remove(at: i) }
        if form.shipping.isEmpty { combine = nil }
    }

    public mutating func set(per: String) { form.set("ship_per", per) }

    public mutating func time(_ i: Int, _ key: String) {
        again()
        if times.indices.contains(i) { times[i] = key }
    }

    /// As it would be kept, for how a listing on it would read.
    public var asKept: ShippingTemplate {
        ShippingTemplate(id: id ?? 0, name: name, pickup: pickup, shipFree: form.flag("ship_free"), shipping: options, shipArrange: form.flag("ship_arrange"),
                         shipPer: form.text("ship_per") == "order" ? "order" : "item",
                         combine: combine.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? 0 : Double($0.trimmingCharacters(in: .whitespaces)) },
                         listings: 0, handling: Int(handling), cutoff: cutoff, times: times)
    }

    /// As the API takes it: what's typed as it is, so what's wrong with it is said in the website's words.
    public var json: JSON {
        let typed = combine?.trimmingCharacters(in: .whitespaces)
        var o: [String: JSON] = [
            "name": .string(name.split(whereSeparator: \.isWhitespace).joined(separator: " ")),
            "pickup": .string(pickup), "ship_free": .bool(form.flag("ship_free")), "ship_arrange": .bool(form.flag("ship_arrange")),
            "shipping": form.values["shipping"] ?? .array([]), "ship_per": .string(form.text("ship_per") == "order" ? "order" : "item"),
            "combine": typed.map { $0.isEmpty ? .number(0) : Double($0).map(JSON.number) ?? .string($0) } ?? .null,
            "handling": Int(handling).map { .number(Double($0)) } ?? .null, "cutoff": .string(cutoff), "times": .array(times.map(JSON.string)),
        ]
        if let id { o["id"] = .number(Double(id)) }
        return .object(o)
    }
}

// MARK: the calls (/api/seller/shipping-templates)

extension TyrebiterAPI {
    /// The seller's templates, and (asked for) their open listings to put on one.
    public func shippingTemplates(listings: Bool = false) async throws -> ShippingTemplates {
        try decode(ShippingTemplates.self, try await call("GET", "/api/seller/shipping-templates\(listings ? "?listings=1" : "")"))
    }

    private func changeTemplates(_ body: JSON) async throws -> TemplateChange {
        try decode(TemplateChange.self, try await call("POST", "/api/seller/shipping-templates", body: body))
    }

    /// Saves one: every listing on it without a bid or a sale changes with it. `parcel` is what it's sent in (`.null` takes it
    /// away; left out, it stays as it is).
    public func saveTemplate(_ t: TemplateDraft, parcel: JSON? = nil) async throws -> TemplateChange {
        var kept = t.json
        if case var .object(o) = kept, let parcel {
            o["parcel"] = parcel
            kept = .object(o)
        }
        return try await changeTemplates(["op": "save", "template": kept])
    }

    /// Deletes one: its listings keep their shipping as it is.
    public func deleteTemplate(_ id: Int64) async throws -> TemplateChange { try await changeTemplates(["op": "delete", "id": .number(Double(id))]) }

    /// Puts one on these listings; those with a bid or a sale keep their own.
    public func useTemplate(_ id: Int64, on lots: [Int64]) async throws -> TemplateChange {
        try await changeTemplates(["op": "apply", "id": .number(Double(id)), "lots": .array(lots.map { .number(Double($0)) })])
    }
}
