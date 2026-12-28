import Foundation

// Value my car (migration 161; register section 115; src/lib/carValue.ts): what one's worth by its make, model, year and
// kilometres, from what's sold on Tyrebiter (GET /api/value), and by its number plate while a valuer's connected (POST
// /api/value/plate, for a member who's authenticated: a plate is never in an address). The words are the website's
// (shared.json's words.value), and what's worked out here is held to it by tests/fixtures/words/app.json's valueAsk,
// valueMakes, valueModels, valueView, plateView, valueMark, plateTopUp and valueStart cases.

public struct ValueWords: Decodable, Sendable, Hashable {
    /// The page's words, by key ("lede", "go", "mid", "isnt").
    public var page: WordSet
    /// Whether each price was moved to the year asked about first ("year"), or its year and kilometres ("both").
    public var moved: WordSet
    /// What one's worth more with, and less.
    public var more: [String]
    public var less: [String]
    /// The kinds it prices, in order.
    public var kinds: [Kind]
    /// Valuing by number plate, by key ("byPlate", "go", "logIn"), and what a member's told before they type one.
    public var plate: WordSet
    public var notes: [String]
    /// The price guide's own: a price needs `least` sales, of ones within `yearsNear` years, else within `yearsWide`.
    public var limits: GuideWords.Limits

    /// A kind: its name, whether it's measured in kilometres, and the page's heading for it ("What's your car worth?").
    public struct Kind: Decodable, Sendable, Hashable, Identifiable {
        public var key: String
        public var label: String
        public var km: Bool
        public var title: String
        public var id: String { key }

        enum CodingKeys: String, CodingKey { case key, label, km, title }

        public init(key: String = "cars", label: String = "", km: Bool = true, title: String = "") {
            self.key = key; self.label = label; self.km = km; self.title = title
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = c.or(.key, "")
            label = c.or(.label, "")
            km = c.or(.km, false)
            title = c.or(.title, "")
        }
    }

    enum CodingKeys: String, CodingKey { case page, moved, more, less, kinds, plate, notes, limits }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        page = c.or(.page, WordSet())
        moved = c.or(.moved, WordSet())
        more = c.or(.more, [])
        less = c.or(.less, [])
        kinds = c.or(.kinds, [])
        plate = c.or(.plate, WordSet())
        notes = c.or(.notes, [])
        limits = c.or(.limits, GuideWords.Limits())
    }

    /// A kind by its key, or the first of them (a car).
    public func kind(_ cat: String) -> Kind { kinds.first { $0.key == cat } ?? kinds.first ?? Kind() }

    /// What it says it's worth: the three prices and where they come from, or how many have sold when that's too few; and
    /// what ones like it are for sale for (valueView()). `year` is this one, which a price's years never pass.
    public func view(_ v: CarValue, ask: ValueAsk, year: Int) -> ValueView {
        let m = { (n: Double) in Words.moneyAuto(n) }
        var lines: [String] = []
        if let s = v.sold {
            let years = v.how == "near" ? limits.yearsNear : limits.yearsWide, at = Int(ask.year) ?? year
            lines.append(Words.fill(page["half"], ["low": m(s.low), "high": m(s.high)]))
            lines.append(Words.fill(page["fromSold"], [
                "n": Words.count(s.n), "what": "\(ask.make) \(ask.model)", "from": "\(at - years)", "to": "\(max(at, min(at + years, year)))",
                "km": v.how == "near" && !ask.km.isEmpty ? page["kmNear"] : "",
            ]))
            if let how = v.moved, how == "year" || !ask.km.isEmpty { lines.append(Words.fill(moved[how], ["year": ask.year, "km": ask.kmText])) }
        } else {
            lines.append(v.found == 0 ? page["none"] : Words.fill(page[v.found == 1 ? "one" : "few"], ["n": Words.count(v.found), "least": "\(limits.least)"]))
        }
        if let f = v.forSale {
            lines.append(Words.fill(page["forSale"], ["n": Words.count(f.n), "low": m(f.low), "high": m(f.high)]) + (v.sold != nil ? "" : " \(page["asking"])"))
        }
        return ValueView(what: ask.what, prices: v.sold.map { Self.prices(low: $0.low, mid: $0.mid, high: $0.high) }, lines: lines)
    }

    /// A number plate's answer: what it is, down to its version, the three prices, and where they come from (plateView()).
    public func view(_ v: PlateValue) -> ValueView {
        let km = v.km.map { Words.fill(plate["km"], ["km": Words.count($0)]) } ?? ""
        let said = v.again ? " \(Words.fill(plate["said"], ["day": BackgroundWords.day(v.at)]))" : ""
        return ValueView(what: [v.year.map(String.init), v.make, v.model, v.variant].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "),
                         prices: Self.prices(low: v.low, mid: v.mid, high: v.high), lines: [Words.fill(plate["from"], ["km": km]) + said])
    }

    private static func prices(low: Double, mid: Double, high: Double) -> ValueView.Prices {
        ValueView.Prices(low: Words.moneyAuto(low), mid: Words.moneyAuto(mid), high: Words.moneyAuto(high), mark: mark(low: low, mid: mid, high: high))
    }

    /// What it takes to value a number plate: a top-up of `min` or more (plateTopUp()).
    public func topUp(_ min: Double) -> String { Words.fill(plate["topUp"], ["min": Words.moneyAuto(min)]) }

    /// Where the middle price sits between the other two, from 0 to 100, never right at an end (valueMark()).
    public static func mark(low: Double, mid: Double, high: Double) -> Int {
        high > low ? min(92, max(8, Int(Words.jsRound((mid - low) / (high - low) * 100)))) : 50
    }

    /// The makes of a kind, A to Z (a ute and a van are cars), and a make's models in the order it's known for
    /// (valueMakes(), valueModels()).
    public static func makes(_ cat: String, _ search: SearchWords) -> [String] {
        let english = Locale(identifier: "en_AU")
        return once(cats(cat).flatMap { search.makesFor($0) }).sorted { $0.compare($1, options: [.caseInsensitive, .diacriticInsensitive], range: nil, locale: english) == .orderedAscending }
    }
    public static func models(_ make: String, _ cat: String, _ search: SearchWords) -> [String] {
        once(cats(cat).filter { search.makesFor($0).contains(make) }.flatMap { search.modelsFor(make, $0) })
    }
    private static func cats(_ cat: String) -> [String] { cat == "cars" ? ["cars", "utes", "vans"] : [cat] }
    private static func once(_ all: [String]) -> [String] { var seen = Set<String>(); return all.filter { seen.insert($0).inserted } }

    /// Next year's, for a new one already sold as it, back to 1960 (valueYears()).
    public static func years(_ year: Int) -> [String] { stride(from: year + 1, through: 1960, by: -1).map(String.init) }

    /// Kilometres as they're sent: the numbers alone, up to six of them ("84,000 km" is 84000) (cleanKm()).
    public static func km(_ text: String?) -> String {
        let digits = (text ?? "").filter { ("0"..."9").contains($0) }
        let plain = digits.replacingOccurrences(of: "^0+(?=[0-9])", with: "", options: .regularExpression)
        return plain.count <= 6 ? plain : ""
    }
}

/// One to value: the kind of thing, and its make, model, year and kilometres as they were chosen or typed ("" until they are).
public struct ValueAsk: Sendable, Hashable {
    public var cat: String
    public var make: String
    public var model: String
    public var year: String
    public var km: String
    public var buying: Bool

    public init(cat: String = "cars", make: String = "", model: String = "", year: String = "", km: String = "", buying: Bool = false) {
        self.cat = cat; self.make = make; self.model = model; self.year = year; self.km = km; self.buying = buying
    }

    /// What an address asks for, each only when it's one we know (askFrom()).
    public init(query: String?, words: ValueWords, search: SearchWords, year: Int) {
        let q = Self.read(query)
        func same(_ all: [String], _ v: String?) -> String {
            let want = (v ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return all.first { $0.lowercased() == want } ?? ""
        }
        let kind = words.kinds.first { $0.key == q["cat"] } ?? words.kind("cars")
        let make = same(ValueWords.makes(kind.key, search), q["make"]), wanted = (q["year"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        self.init(cat: kind.key, make: make, model: make.isEmpty ? "" : same(ValueWords.models(make, kind.key, search), q["model"]),
                  year: ValueWords.years(year).contains(wanted) ? wanted : "", km: kind.km ? ValueWords.km(q["km"]) : "", buying: q["for"] == "buying")
    }

    /// Whether it says enough to be valued (askReady()).
    public var ready: Bool { !make.isEmpty && !model.isEmpty && !year.isEmpty }

    /// "84,000"
    public var kmText: String { Int(km).map(Words.count) ?? "" }

    /// "2018 Toyota HiLux, 84,000 km" (valueWhat())
    public var what: String { [year, make, model].filter { !$0.isEmpty }.joined(separator: " ") + (km.isEmpty ? "" : ", \(kmText) km") }

    /// The address for it, only what's been given (askParams()).
    public var query: String { Self.write([("cat", cat == "cars" ? "" : cat), ("make", make), ("model", model), ("year", year), ("km", km), ("for", buying ? "buying" : "")]) }

    /// Starting a listing with it (startParams()).
    public var start: ListingStart { ListingStart(make: make, model: model, year: year, odometer: km) }

    /// An address's values, read and written the way a browser does: the first of a name, "+" for a space.
    static func read(_ query: String?) -> [String: String] {
        var out: [String: String] = [:]
        for pair in (query ?? "").split(separator: "&") {
            let p = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).map { String($0).replacingOccurrences(of: "+", with: " ") }
            let name = p[0].removingPercentEncoding ?? p[0]
            if out[name] == nil { out[name] = p.count > 1 ? p[1].removingPercentEncoding ?? "" : "" }
        }
        return out
    }
    static func write(_ values: [(String, String)]) -> String {
        values.filter { !$0.1.isEmpty }.map { "\($0.0)=\(TyrebiterAPI.enc($0.1))" }.joined(separator: "&")
    }
}

/// A listing's details filled in before it's started (/sell/new?title=2018+Toyota+HiLux&make=…): its title says which category
/// it could go in, which the seller still chooses (register section 105). Typed text like any other: each is checked as it's
/// saved.
public struct ListingStart: Sendable, Hashable {
    public var title: String
    public var make: String
    public var model: String
    public var variant: String
    public var year: String
    public var odometer: String

    public init(make: String = "", model: String = "", variant: String = "", year: String = "", odometer: String = "", title: String? = nil) {
        self.make = make; self.model = model; self.variant = variant; self.year = year; self.odometer = odometer
        self.title = title ?? String([year, make, model, variant].filter { !$0.isEmpty }.joined(separator: " ").prefix(80))
    }

    /// What an address fills in, or none when it has none (startForm()).
    public init?(query: String?) {
        let q = ValueAsk.read(query)
        func text(_ k: String, _ most: Int) -> String {
            String((q[k] ?? "").replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines).prefix(most))
        }
        let year = text("year", 4)
        self.init(make: text("make", 40), model: text("model", 60), variant: text("variant", 60),
                  year: year.range(of: "^[0-9]{4}$", options: .regularExpression) == nil ? "" : year, odometer: ValueWords.km(q["km"]), title: text("title", 80))
        if title.isEmpty && make.isEmpty { return nil }
    }

    public var query: String { ValueAsk.write([("title", title), ("make", make), ("model", model), ("variant", variant), ("year", year), ("km", odometer)]) }
}

/// What the API answers (car_value(), with the website's searches to look at ones like it).
public struct CarValue: Decodable, Sendable, Equatable {
    /// Why there's none: "category" (not one it prices) or "details" (its make, model or year is missing).
    public var why: String?
    /// How ones like it were found: "near" its year and kilometres, or a "model" within more years.
    public var how: String?
    /// How many had sold, even when that's too few for a price.
    public var found: Int
    public var moved: String?
    public var sold: PriceGuide.Sold?
    public var forSale: PriceGuide.ForSale?
    public var search: String?
    public var closed: String?

    enum CodingKeys: String, CodingKey { case why, how, found, moved, sold, search, closed, forSale = "for_sale" }

    public init(why: String? = nil, how: String? = nil, found: Int = 0, moved: String? = nil, sold: PriceGuide.Sold? = nil, forSale: PriceGuide.ForSale? = nil,
                search: String? = nil, closed: String? = nil) {
        self.why = why; self.how = how; self.found = found; self.moved = moved; self.sold = sold; self.forSale = forSale; self.search = search; self.closed = closed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        why = c.maybe(.why)
        how = c.maybe(.how)
        found = c.or(.found, 0)
        moved = c.maybe(.moved)
        sold = c.maybe(.sold)
        forSale = c.maybe(.forSale)
        search = c.maybe(.search)
        closed = c.maybe(.closed)
    }
}

/// A number plate's answer: what it is and what it's worth, with how our own lists name it.
public struct PlateValue: Decodable, Sendable, Equatable {
    public var id: String
    public var at: String?
    public var km: Int?
    /// It's one they looked up a little while ago, said again.
    public var again: Bool
    public var make: String
    public var model: String
    public var variant: String?
    public var year: Int?
    public var low: Double
    public var mid: Double
    public var high: Double
    public var list: Named?

    public struct Named: Decodable, Sendable, Equatable {
        public var cat: String?
        public var make: String?
        public var model: String?
    }

    enum CodingKeys: String, CodingKey { case id, at, km, again, make, model, variant, year, low, mid, high, list }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        at = c.maybe(.at)
        km = c.maybe(.km)
        again = c.or(.again, false)
        make = c.or(.make, "")
        model = c.or(.model, "")
        variant = c.maybe(.variant)
        year = c.maybe(.year)
        low = c.amount(.low) ?? 0
        mid = c.amount(.mid) ?? 0
        high = c.amount(.high) ?? 0
        list = c.maybe(.list)
    }

    /// Starting a listing with it, by the names our lists have.
    public var start: ListingStart {
        ListingStart(make: list?.make ?? make, model: list?.model ?? model, variant: variant ?? "", year: year.map(String.init) ?? "", odometer: km.map(String.init) ?? "")
    }

    /// The search for ones like it, for sale or what they `closed` at: within 2 years, when our lists have its make and model.
    public func search(closed: Bool) -> String? {
        guard let cat = list?.cat, let make = list?.make, let model = list?.model, let year else { return nil }
        return "/auctions?" + ValueAsk.write([("cat", cat), ("make", make), ("model", model), ("ymin", "\(year - 2)"), ("ymax", "\(year + 2)"), ("view", closed ? "closed" : "")])
    }
}

/// What's shown: what it is, its three prices with where the middle sits between them, and what's said under them; no prices
/// when there's too little to go on.
public struct ValueView: Sendable, Equatable {
    public var what: String
    public var prices: Prices?
    public var lines: [String]

    public struct Prices: Sendable, Equatable {
        public var low: String
        public var mid: String
        public var high: String
        public var mark: Int

        public init(low: String, mid: String, high: String, mark: Int) { self.low = low; self.mid = mid; self.high = high; self.mark = mark }
    }

    public init(what: String, prices: Prices?, lines: [String]) { self.what = what; self.prices = prices; self.lines = lines }
}

extension TyrebiterAPI {
    /// What one's worth from our own sales (not found while it's off).
    public func carValue(_ ask: ValueAsk) async throws -> CarValue {
        let q = ValueAsk.write([("cat", ask.cat), ("make", ask.make), ("model", ask.model), ("year", ask.year), ("km", ask.km)])
        return try JSONDecoder().decode(CarValue.self, from: try await get("/api/value?\(q)"))
    }

    /// One by its number plate, or why not, in the API's words.
    public func valuePlate(_ plate: String, state: String, km: String) async throws -> PlateValue {
        struct Answer: Decodable { var value: PlateValue }
        return try decode(Answer.self, try await call("POST", "/api/value/plate", body: ["plate": .string(plate), "state": .string(state), "km": .string(ValueWords.km(km))])).value
    }
}
