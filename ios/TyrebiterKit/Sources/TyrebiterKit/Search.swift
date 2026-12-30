import Foundation

/// A choice in a filter: what's sent ("30000") and what's shown ("$30,000").
public struct FilterOption: Sendable, Hashable, Identifiable {
    public var value: String
    public var label: String
    public var id: String { value }

    public init(value: String, label: String) { self.value = value; self.label = label }
}

/// A parts category's makes (migration 155): the categories whose makes and models it suits, or its own brands.
public struct PartsMakes: Decodable, Sendable, Hashable {
    public var brands: [String]
    public var suits: [String]
}

/// A category that goes with the one being searched ("Also see"), and its search (alsoSee()).
public struct AlsoSee: Sendable, Hashable, Identifiable {
    public var label: String
    public var filters: [String: String]
    public var id: String { label }
}

/// The search's choices and words (Resources/shared.json "words.search", from src/lib/search.ts): the orders, every
/// filter's choices, what each category shows, every make's models, and the words. The website's filter panel is drawn
/// from the same lists, and the rules below are its own (filterGroups(), filterMakes(), filterModels()), held to it by
/// tests/fixtures/words/app.json.
public struct SearchWords: Decodable, Sendable, Hashable {
    public struct Rule: Decodable, Sendable, Hashable {
        public var usage: String
        public var extras: [String]
        public var one: String
    }

    public struct Make: Decodable, Sendable, Hashable {
        public struct Models: Decodable, Sendable, Hashable {
            public var cat: String
            public var models: [String]
        }
        public var make: String
        public var cats: [Models]
    }

    /// Every filter's name, in the website's order (a search's link writes them in it).
    public var keys: [String]
    public var sorts: [FilterOption]
    public var prices: [FilterOption]
    public var kms: [FilterOption]
    public var bigKms: [FilterOption]
    public var bigKmCategories: [String]
    public var hours: [FilterOption]
    public var ccs: [FilterOption]
    public var lengths: [FilterOption]
    public var berths: [FilterOption]
    public var states: [String]
    public var stateNames: [String: String]
    public var sellers: [FilterOption]
    public var regos: [FilterOption]
    public var trans: [FilterOption]
    public var fuels: [FilterOption]
    public var drives: [FilterOption]
    public var licences: [FilterOption]
    public var writeOffs: [FilterOption]
    /// The fewest safety stars to show (migration 158), on cars.
    public var safetyRatings: [FilterOption]
    /// New, demonstrators or used (migration 168), and the categories that never say.
    public var conditions: [FilterOption]
    var noCondition: [String]
    public var endings: [FilterOption]
    public var yearSpan: Int
    public var noFuel: [String]
    /// Categories with no gearbox to choose, and with no write-off history.
    public var noTrans: [String]
    public var noWriteOff: [String]
    /// Categories whose Refine has Shipping (the reference site's Free shipping filter), and a search across every category (migration 93).
    public var shipFilter: [String]
    /// Refine's Listing type (auctions or classifieds), and the orders only a vehicle has.
    public var listingTypes: [FilterOption]
    public var vehicleSorts: [String]
    /// What changing the category clears.
    public var categoryClears: [String]
    /// What taking a chip off takes with it (a make takes its model).
    public var chipTakes: [String: [String]]
    public var categories: [String: Rule]
    public var makes: [Make]
    /// Parts and gear (migration 155): what a part suits, or its own brands.
    public var parts: [String: PartsMakes]
    /// What goes with a category ("Also see"), and the words before it.
    public var also: String
    public var goesWith: [String: [Choice<String>]]
    public var words: [String: String]
    public var save: [String: String]
    /// Near a suburb or postcode (migration 123): the distances, "Nearest first" and the words.
    public var near: NearWords?
    /// Each state's districts, A to Z (migration 127): its council areas, Refine's District.
    public var districts: [String: [String]]

    enum CodingKeys: String, CodingKey {
        case keys, sorts, prices, kms, bigKms, bigKmCategories, hours, ccs, lengths, berths, states, stateNames, sellers, regos, trans, fuels, drives
        case licences, writeOffs, safetyRatings, conditions, noCondition, endings, yearSpan, noFuel, noTrans, noWriteOff, shipFilter, listingTypes, vehicleSorts, categoryClears, chipTakes, categories, makes
        case parts, also, goesWith, words, save, near, districts
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func pairs(_ key: CodingKeys) -> [FilterOption] {
            let raw: [[String]] = c.or(key, [])
            return raw.compactMap { $0.count == 2 ? FilterOption(value: $0[0], label: $0[1]) : nil }
        }
        struct Keyed: Decodable { var key: String; var label: String }
        keys = c.or(.keys, [])
        sorts = (c.or(.sorts, [Keyed]())).map { FilterOption(value: $0.key, label: $0.label) }
        prices = pairs(.prices)
        kms = pairs(.kms)
        bigKms = pairs(.bigKms)
        bigKmCategories = c.or(.bigKmCategories, [])
        hours = pairs(.hours)
        ccs = pairs(.ccs)
        lengths = pairs(.lengths)
        berths = pairs(.berths)
        states = c.or(.states, [])
        stateNames = c.or(.stateNames, [:])
        sellers = pairs(.sellers)
        regos = pairs(.regos)
        trans = pairs(.trans)
        fuels = pairs(.fuels)
        drives = pairs(.drives)
        licences = pairs(.licences)
        writeOffs = pairs(.writeOffs)
        safetyRatings = pairs(.safetyRatings)
        conditions = pairs(.conditions)
        noCondition = c.or(.noCondition, [])
        endings = pairs(.endings)
        yearSpan = c.or(.yearSpan, 45)
        noFuel = c.or(.noFuel, [])
        noTrans = c.or(.noTrans, [])
        noWriteOff = c.or(.noWriteOff, [])
        shipFilter = c.or(.shipFilter, [])
        listingTypes = pairs(.listingTypes)
        vehicleSorts = c.or(.vehicleSorts, [])
        categoryClears = c.or(.categoryClears, [])
        chipTakes = c.or(.chipTakes, [:])
        categories = c.or(.categories, [:])
        makes = c.or(.makes, [])
        parts = c.or(.parts, [:])
        also = c.or(.also, "")
        goesWith = c.or(.goesWith, [:])
        words = c.or(.words, [:])
        save = c.or(.save, [:])
        near = try? c.decodeIfPresent(NearWords.self, forKey: .near)
        districts = c.or(.districts, [:])
    }

    /// One of the filters' words ("anyMake" -> "Any make").
    public subscript(_ key: String) -> String { words[key] ?? "" }

    /// A category the website knows ("cheap" is a price, not a category).
    func rule(_ cat: String?) -> Rule? {
        guard let cat, !cat.isEmpty, cat != "cheap" else { return nil }
        return categories[cat]
    }

    /// The groups of filters a category shows, in the order the reference site's Refine lists them (filterGroups()).
    public func groups(_ cat: String?) -> [String] {
        let c = rule(cat)
        let usage = c?.usage ?? "km"
        let extras = c?.extras ?? []
        let vehicle = usage != "none"
        let car = c == nil || cat == "cars"
        let key = cat ?? ""
        let part = parts[key] != nil
        var g = ["category", "state"]
        if !car { g.append("type") }
        if vehicle || part { g.append("make") }
        if extras.contains("cc") { g.append("cc") }
        if vehicle { g.append("year") }
        if !car && extras.contains("length") { g.append("length") }
        if !car && extras.contains("berths") { g.append("berths") }
        g.append("price")
        if car && c != nil { g.append("type") }
        if c == nil || !noCondition.contains(key) { g.append("cond") }
        if vehicle && !noFuel.contains(key) { g.append("fuel") }
        if usage == "km" { g.append("kms") }
        if usage == "hours" || extras.contains("hours") { g.append("hours") }
        if vehicle && !noTrans.contains(key) { g.append("trans") }
        if extras.contains("lic") { g.append("lic") }
        if vehicle && (c == nil || extras.contains("drive")) { g.append("drive") }
        if cat == "cars" { g.append("safety") }
        g += ["seller", "how"]
        if vehicle { g.append("rego") }
        if vehicle && !noWriteOff.contains(key) { g.append("wo") }
        if c == nil || shipFilter.contains(key) { g.append("shipping") }
        g.append("auction")
        return g
    }

    /// What the type group is called: a car's "Body style", a motorbike's "Style", anything else's "Type" (filterTypeTitle()).
    public func typeTitle(_ cat: String?) -> String {
        cat == "cars" ? self["bodyStyle"] : cat == "motorbikes" ? self["style"] : self["type"]
    }

    /// What the make group is called: a part's "Suits make", a helmet's or an outboard's "Brand", else "Make" (filterMakeTitle()).
    public func makeTitle(_ cat: String?) -> String {
        self[ownBrand(cat) ? "brand" : parts[cat ?? ""] != nil ? "suitsMake" : "makeModel"]
    }

    /// "Any make", or "Any brand" (filterAnyMake()).
    public func anyMake(_ cat: String?) -> String { self[ownBrand(cat) ? "anyBrand" : "anyMake"] }

    /// Whether its make is its own brand (a Shoei helmet, a Yamaha outboard), not what it suits.
    public func ownBrand(_ cat: String?) -> Bool { parts[cat ?? ""]?.brands.isEmpty == false }

    /// What goes with the category being searched (alsoSee()), each a search of its own: a motorbike's parts keep its make and
    /// model, since that's what a part suits; a helmet's or an outboard's brand is its own, so those start fresh.
    public func alsoSee(_ f: [String: String]) -> [AlsoSee] {
        (goesWith[f["cat"] ?? ""] ?? []).map { c in
            var to = ["cat": c.value]
            if let make = f["make"], !make.isEmpty, !ownBrand(f["cat"]), !ownBrand(c.value) {
                to["make"] = make
                if let model = f["model"], !model.isEmpty { to["model"] = model }
            }
            return AlsoSee(label: c.label, filters: to)
        }
    }

    /// the reference site's words for saving: "Save this category" while only a category (and its order) is chosen, else "Save this
    /// search" (saveLabel()).
    public func saveLabel(_ f: [String: String]) -> String {
        f["cat"].map { !$0.isEmpty } == true && f.keys.allSatisfy { ["cat", "sort", "view"].contains($0) } ? (save["category"] ?? "") : (save["save"] ?? "")
    }

    /// The orders a category offers: every one for vehicles, none of a vehicle's own for parts and what's towed; "Nearest
    /// first" only while the search is near a place (sortsFor()).
    public func sorts(_ cat: String?, near: Bool = false) -> [FilterOption] {
        let list = rule(cat)?.usage == "none" ? sorts.filter { !vehicleSorts.contains($0.value) } : sorts
        return near ? list : list.filter { $0.value != (self.near?.sort ?? "near") }
    }

    /// Whether results are in the default order, the only one sellers can pay to be higher in, so they say so (paidOrder()).
    public func paidOrder(_ f: [String: String]) -> Bool {
        let sort = f["sort"] ?? ""
        let normal = sort.isEmpty || sort == "featured" || (sort == (near?.sort ?? "near") && (f["near"] ?? "").isEmpty)
        return normal && f["view"] != "closed"
    }

    /// The kilometres to pick from: trucks and buses run to millions.
    public func kms(_ cat: String?) -> [FilterOption] { bigKmCategories.contains(cat ?? "") ? bigKms : kms }

    /// makesFor(): every make, or those the category has.
    public func makesFor(_ cat: String?) -> [String] {
        if let p = parts[cat ?? ""] {
            var seen = Set<String>()
            return p.brands.isEmpty ? p.suits.flatMap { makesFor($0) }.filter { seen.insert($0).inserted } : p.brands
        }
        return makes.filter { m in cat == nil || cat == "cheap" || m.cats.contains { $0.cat == cat } }.map(\.make)
    }

    /// modelsFor(): a make's models in a category, or all of them in turn; what a part suits, and none for gear and boat parts.
    public func modelsFor(_ make: String?, _ cat: String?) -> [String] {
        guard let make, !make.isEmpty, let m = makes.first(where: { $0.make.lowercased() == make.lowercased() }) else { return [] }
        if let p = parts[cat ?? ""] {
            var seen = Set<String>()
            return p.suits.flatMap { c in m.cats.first { $0.cat == c }?.models ?? [] }.filter { seen.insert($0).inserted }
        }
        if let cat, cat != "cheap", let own = m.cats.first(where: { $0.cat == cat }) { return own.models }
        return m.cats.flatMap(\.models)
    }

    /// The makes to pick from (filterMakes()): those with listings first (most first, then A to Z), then the rest of
    /// the category's A to Z; the one chosen is always there.
    public func makes(_ f: [String: String], _ facets: Facets?) -> [String] {
        let cat = rule(f["cat"]) == nil ? nil : f["cat"]
        let live = Self.byCount(facets?.makes ?? [:]).map(\.0)
        var all = live + makesFor(cat).filter { !live.contains($0) }.sorted(by: Self.before)
        if let make = f["make"], !make.isEmpty, !all.contains(make) { all.insert(make, at: 0) }
        return all
    }

    /// The chosen make's models (filterModels()): those with listings first (most first, then A to Z), then the rest it's
    /// known for; the one chosen is always there.
    public func models(_ f: [String: String], _ facets: Facets?) -> [String] {
        guard let make = f["make"], !make.isEmpty else { return [] }
        let cat = rule(f["cat"]) == nil ? nil : f["cat"]
        let lead = make.lowercased() + "|"
        let live = Self.byCount((facets?.models ?? [:]).filter { $0.key.lowercased().hasPrefix(lead) })
            .map { pair in pair.0.split(separator: "|", omittingEmptySubsequences: false).dropFirst().first.map(String.init) ?? "" }
        var all = live + modelsFor(make, cat).filter { m in !live.contains { $0.lowercased() == m.lowercased() } }
        if let model = f["model"], !model.isEmpty, !all.contains(where: { $0.lowercased() == model.lowercased() }) { all.insert(model, at: 0) }
        return all
    }

    /// Years to pick from: next year, then back the span.
    public func years(_ year: Int) -> [String] { (0..<yearSpan).map { String(year + 1 - $0) } }

    /// "View 1,234 results" (or "View results" before the count is in), as the reference site's Refine says it.
    public func show(_ n: Int?) -> String {
        guard let n else { return "View results" }
        return "View \(Words.count(n)) \(n == 1 ? "result" : "results")"
    }

    /// "Showing 1,234 results".
    public func count(_ n: Int) -> String { "Showing \(Words.count(n)) \(n == 1 ? "result" : "results")" }

    /// "Any car type".
    public func anyType(_ one: String) -> String { "Any \(one) type" }

    /// A count beside a choice: " (1,234)", or nothing before the counts are in.
    public static func count(_ n: Int?) -> String { n.map { " (\(Words.count($0)))" } ?? "" }

    /// A state's name ("QLD" -> "Queensland").
    public func stateName(_ s: String) -> String { stateNames[s] ?? s }

    /// What taking a chip off takes with it.
    public func takes(_ key: String) -> [String] { chipTakes[key] ?? [key] }

    /// A state's districts to pick from (filterDistricts(), migration 127): its council areas A to Z, none for a state with
    /// only one or before a state is chosen; the one chosen is always there.
    public func districts(_ f: [String: String]) -> [String] {
        guard let state = f["state"], !state.isEmpty else { return [] }
        let list = districts[state] ?? []
        var all = list.count > 1 ? list : []
        if let d = f["district"], !d.isEmpty, !all.contains(d) { all.insert(d, at: 0) }
        return all
    }

    // counts, most first; a tie A to Z (as JavaScript compares text: by UTF-16 code units)
    static func byCount(_ counts: [String: Int]) -> [(String, Int)] {
        counts.map { ($0.key, $0.value) }.sorted { $0.1 != $1.1 ? $0.1 > $1.1 : before($0.0, $1.0) }
    }

    static func before(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }
}

/// The counts beside every filter, for a search (the website's Facets).
public struct Facets: Decodable, Sendable, Hashable {
    public var total: Int?
    public var cats: [String: Int]
    public var makes: [String: Int]
    public var models: [String: Int]
    public var states: [String: Int]
    /// the chosen state's districts with what's live in each (migration 127)
    public var districts: [String: Int]
    public var types: [String: Int]
    public var fuels: [String: Int]
    public var trans: [String: Int]
    public var drives: [String: Int]

    enum CodingKeys: String, CodingKey { case total, cats, makes, models, states, districts, types, fuels, trans, drives }

    public init(total: Int? = nil, cats: [String: Int] = [:], makes: [String: Int] = [:], models: [String: Int] = [:], states: [String: Int] = [:], districts: [String: Int] = [:],
                types: [String: Int] = [:], fuels: [String: Int] = [:], trans: [String: Int] = [:], drives: [String: Int] = [:]) {
        self.total = total; self.cats = cats; self.makes = makes; self.models = models; self.states = states; self.districts = districts
        self.types = types; self.fuels = fuels; self.trans = trans; self.drives = drives
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func counts(_ key: CodingKeys) -> [String: Int] {
            let raw: [String: JSON] = c.or(key, [:])
            return raw.compactMapValues { v in let n = v.jsNumber; return n.isFinite ? Int(n) : nil }
        }
        total = (c.maybe(.total) as JSON?).flatMap { let n = $0.jsNumber; return n.isFinite && !$0.isNull ? Int(n) : nil }
        cats = counts(.cats)
        makes = counts(.makes)
        models = counts(.models)
        states = counts(.states)
        districts = counts(.districts)
        types = counts(.types)
        fuels = counts(.fuels)
        trans = counts(.trans)
        drives = counts(.drives)
    }
}

/// A search's filters, as the website's link writes them ("cat=cars&make=Toyota&max=30000"): read from a link's query
/// and written back in the filters' own order.
public enum SearchQuery {
    /// The filters in a query ("q=hilux+under+30k" -> ["q": "hilux under 30k"]); anything that isn't a filter is left out.
    public static func read(_ query: String, keys: [String]) -> [String: String] {
        var out: [String: String] = [:]
        for part in query.trimmingCharacters(in: CharacterSet(charactersIn: "?&")).split(separator: "&") {
            let kv = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let k = decode(String(kv[0]))
            let v = kv.count > 1 ? decode(String(kv[1])) : ""
            if !v.isEmpty, keys.contains(k), out[k] == nil { out[k] = v }
        }
        return out
    }

    /// The filters as a query, in the website's order ("cat=cars&make=Toyota").
    public static func write(_ f: [String: String], keys: [String]) -> String {
        keys.compactMap { k in f[k].flatMap { $0.isEmpty ? nil : "\(k)=\(TyrebiterAPI.enc($0))" } }.joined(separator: "&")
    }

    // a link's value ("+" is a space; %XX its byte)
    static func decode(_ s: String) -> String {
        let spaced = s.replacingOccurrences(of: "+", with: " ")
        return spaced.removingPercentEncoding ?? spaced
    }
}

/// One of the search bar's suggestions (suggest() in src/lib/search.ts, the API's /api/lots/search/suggest): a search,
/// a make or model, a category, a state, a store, or every listing with the words typed.
public struct Suggestion: Decodable, Sendable, Hashable, Identifiable {
    public var kind: String
    public var label: String
    public var sub: String?
    public var count: Int?
    public var href: String
    public var id: String { kind + "\u{0}" + label + "\u{0}" + href }

    enum CodingKeys: String, CodingKey { case kind, label, sub, count, href }

    public init(kind: String, label: String, sub: String? = nil, count: Int? = nil, href: String) {
        self.kind = kind; self.label = label; self.sub = sub; self.count = count; self.href = href
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.or(.kind, "keyword")
        label = c.or(.label, "")
        sub = c.maybe(.sub)
        count = (c.maybe(.count) as Double?).map { Int($0) }
        href = c.or(.href, "/auctions")
    }
}

/// What the app reads when it starts (/api/app/config): the oldest version that may still be used, where to update,
/// and a notice for everyone.
public struct AppConfig: Decodable, Sendable, Hashable {
    public var minIOS: String
    public var minAndroid: String
    public var iosStore: String?
    public var androidStore: String?
    public var notice: String?
    /// How to reach us (Help's "Still need help?"): the business's phone, when it has one, and its email.
    public var phone: String?
    public var supportEmail: String?
    /// The status page kept apart from the site (https://status.<domain>), once it's set up: the app keeps it, to send
    /// members there when it can't reach Tyrebiter (Reach).
    public var status: URL?
    /// Searching with a photo is set up (register section 82): the search screen shows its camera only then.
    public var photoSearch: Bool
    /// Writing a listing's description is set up (register section 92): List an item shows "Write it for me" only then.
    public var describe: Bool
    /// Background checks are on (migration 157): List an item asks for a vehicle's number plate, or its VIN, only then.
    public var background: Bool
    /// What can be done before buying a vehicle (migrations 159 and 160); nil from an API that doesn't say.
    public var vehicle: Vehicle?
    /// Value my car (migration 161); nil from an API that doesn't say.
    public var value: Value?
    /// Couriers can be priced and booked (migration 162).
    public var couriers: Bool
    /// There's something to read in Reviews & advice (migration 168): the menus have it only then.
    public var reading: Bool
    /// The New Car Showroom (migration 168): ours, or a partner's own website; nil while the menus leave it out.
    public var showroom: Showroom?

    /// What the menus open.
    public enum Showroom: Decodable, Sendable, Hashable {
        case ours
        case partner(name: String, url: URL)

        enum CodingKeys: String, CodingKey { case show, name, url }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let show: String = c.or(.show, "")
            if show == "ours" { self = .ours; return }
            // only ever a secure page
            guard show == "partner", let raw: String = c.maybe(.url), raw.hasPrefix("https://"), let url = URL(string: raw) else {
                throw DecodingError.dataCorruptedError(forKey: .show, in: c, debugDescription: "Neither ours nor a partner's")
            }
            self = .partner(name: c.or(.name, ""), url: url)
        }
    }

    /// Whether it can be used at all, whether it's in the menus (it can price enough to be any use), and whether a number plate
    /// can be typed.
    public struct Value: Decodable, Sendable, Hashable {
        public var on: Bool
        public var shown: Bool
        public var plates: Bool

        enum CodingKeys: String, CodingKey { case on, shown, plates }

        public init(on: Bool = false, shown: Bool = false, plates: Bool = false) { self.on = on; self.shown = shown; self.plates = plates }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            on = c.or(.on, false)
            shown = c.or(.shown, false)
            plates = c.or(.plates, false)
        }
    }

    /// What another background check and a vehicle history report cost, while each can be bought, and whether there's anyone
    /// to book an inspection or a mechanic with.
    public struct Vehicle: Decodable, Sendable, Hashable {
        public var check: Double?
        public var report: Double?
        public var inspections: Bool
        public var mechanics: Bool

        enum CodingKeys: String, CodingKey { case check, report, inspections, mechanics }

        public init(check: Double? = nil, report: Double? = nil, inspections: Bool = false, mechanics: Bool = false) {
            self.check = check; self.report = report; self.inspections = inspections; self.mechanics = mechanics
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            check = c.amount(.check)
            report = c.amount(.report)
            inspections = c.or(.inspections, false)
            mechanics = c.or(.mechanics, false)
        }
    }

    enum CodingKeys: String, CodingKey { case minVersion, stores, notice, phone, supportEmail, status, photoSearch, describe, background, vehicle, value, couriers, reading, showroom }
    private struct On: Decodable { var on: Bool? }

    public init(minIOS: String = "1.0.0", minAndroid: String = "1.0.0", iosStore: String? = nil, androidStore: String? = nil, notice: String? = nil,
                phone: String? = nil, supportEmail: String? = nil, status: URL? = nil, photoSearch: Bool = false, describe: Bool = false,
                background: Bool = false, vehicle: Vehicle? = nil, value: Value? = nil, couriers: Bool = false, reading: Bool = false, showroom: Showroom? = nil) {
        self.minIOS = minIOS; self.minAndroid = minAndroid; self.iosStore = iosStore; self.androidStore = androidStore; self.notice = notice
        self.phone = phone; self.supportEmail = supportEmail; self.status = status; self.photoSearch = photoSearch; self.describe = describe
        self.background = background; self.vehicle = vehicle; self.value = value; self.couriers = couriers; self.reading = reading; self.showroom = showroom
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let min: [String: String] = c.or(.minVersion, [:])
        let stores: [String: JSON] = c.or(.stores, [:])
        minIOS = min["ios"] ?? "1.0.0"
        minAndroid = min["android"] ?? "1.0.0"
        iosStore = stores["ios"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        androidStore = stores["android"]?.string.flatMap { $0.isEmpty ? nil : $0 }
        notice = (c.maybe(.notice) as String?).flatMap { $0.isEmpty ? nil : $0 }
        phone = (c.maybe(.phone) as String?).flatMap { $0.isEmpty ? nil : $0 }
        supportEmail = (c.maybe(.supportEmail) as String?).flatMap { $0.isEmpty ? nil : $0 }
        // only ever a web page of our own
        status = (c.maybe(.status) as String?).flatMap { $0.hasPrefix("https://") ? URL(string: $0) : nil }
        photoSearch = c.or(.photoSearch, false)
        describe = c.or(.describe, false)
        background = (c.maybe(.background) as On?)?.on ?? false
        vehicle = c.maybe(.vehicle)
        value = c.maybe(.value)
        couriers = c.or(.couriers, false)
        reading = c.or(.reading, false)
        showroom = c.maybe(.showroom)
    }

    /// Whether version `a` is older than `b` (versionOlder() in src/lib/appConfig.ts: the first three numbers, a missing
    /// one or one that isn't a number counting as 0).
    public static func older(_ a: String, _ b: String) -> Bool {
        let x = a.split(separator: ".", omittingEmptySubsequences: false).map(part)
        let y = b.split(separator: ".", omittingEmptySubsequences: false).map(part)
        for i in 0..<3 {
            let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
            if p != q { return p < q }
        }
        return false
    }

    static func part(_ s: Substring) -> Double {
        let n = JSON.string(String(s)).jsNumber
        return n.isNaN ? 0 : n
    }
}

/// The screen a build older than the API's minimum shows (UPDATE_WORDS in src/lib/appConfig.ts).
public struct UpdateWords: Decodable, Sendable, Hashable {
    public var title: String
    public var line: String
    public var button: String
    public var fallback: [String: String]

    enum CodingKeys: String, CodingKey { case title, line, button, fallback }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        title = c.or(.title, "Time for an update.")
        line = c.or(.line, "")
        button = c.or(.button, "Update Tyrebiter")
        fallback = c.or(.fallback, [:])
    }
}

extension TyrebiterAPI {
    /// The search bar's suggestions for what's been typed (cached at the edge for 30 seconds).
    public func suggest(_ text: String) async throws -> [Suggestion] {
        try JSONDecoder().decode([Suggestion].self, from: try await get("/api/lots/search/suggest?text=\(Self.enc(text))", once: true))
    }

    /// Save a search, for an alert when something new matches (the API names it from its filters).
    public func saveSearch(_ filters: [String: String], label: String) async throws {
        _ = try await call("POST", "/api/saved-searches", body: ["label": .string(label), "query": .object(filters.mapValues(JSON.string))])
    }

    /// What the app needs to know at start-up.
    public func appConfig() async throws -> AppConfig { try JSONDecoder().decode(AppConfig.self, from: try await get("/api/app/config", beside: true)) }
}
