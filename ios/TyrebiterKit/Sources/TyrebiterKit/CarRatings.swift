import Foundation

// Safety and fuel ratings on a car's listing, the reference site's way (migration 158; register section 112;
// src/lib/carRatings.ts): its stars from the Used Car Safety Ratings, for the model and years they were worked out for, and,
// once the Green Vehicle Guide's connected, what it uses and what a year of it costs. The words are shared.json's
// words.carRatings; the lines are held to the website's by tests/fixtures/words/app.json's carRatings and safetyCell cases.

/// One model a listing could be: its stars from 1 to 5, or nil where it isn't rated.
public struct SafetyModel: Decodable, Sendable, Hashable {
    public var name: String
    public var series: String?
    public var from: Int
    public var to: Int
    public var overall: Int?
    public var driver: Int?
    public var others: Int?
    public var avoid: Int?
    public var group: String?
    public var pick: Bool

    enum CodingKeys: String, CodingKey { case name, series, from, to, overall, driver, others, avoid, group, pick }

    public init(name: String, series: String? = nil, from: Int, to: Int, overall: Int? = nil, driver: Int? = nil, others: Int? = nil, avoid: Int? = nil,
                group: String? = nil, pick: Bool = false) {
        self.name = name; self.series = series; self.from = from; self.to = to; self.overall = overall; self.driver = driver
        self.others = others; self.avoid = avoid; self.group = group; self.pick = pick
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func whole(_ key: CodingKeys) -> Int? { c.amount(key).map { Int($0) } }
        name = c.or(.name, "")
        series = c.maybe(.series)
        from = whole(.from) ?? 0
        to = whole(.to) ?? 0
        overall = whole(.overall)
        driver = whole(.driver)
        others = whole(.others)
        avoid = whole(.avoid)
        group = c.maybe(.group)
        pick = c.or(.pick, false)
    }

    /// The rating it leads with: overall, in the editions that have one, else how well it protects its driver.
    var headline: Int { overall ?? driver ?? 0 }
    var fullName: String { series.map { $0.isEmpty ? name : "\(name) \($0)" } ?? name }
}

public struct CarSafety: Decodable, Sendable, Hashable {
    public var edition: Int
    public var year: Int
    public var model: String?
    public var models: [SafetyModel]

    enum CodingKeys: String, CodingKey { case edition, year, model, models }

    public init(edition: Int, year: Int, model: String? = nil, models: [SafetyModel]) { self.edition = edition; self.year = year; self.model = model; self.models = models }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        edition = Int(c.amount(.edition) ?? 0)
        year = Int(c.amount(.year) ?? 0)
        model = c.maybe(.model)
        models = c.or(.models, [])
    }
}

/// What it uses, each from the least it could be to the most.
public struct CarFuel: Decodable, Sendable, Hashable {
    public var litres: [Double]?
    public var kwh: [Double]?
    public var co2: [Double]?
    public var range: [Double]?
    public var price: Double?
    public var kmYear: Double?
    public var cost: [Double]?

    enum CodingKeys: String, CodingKey { case litres, kwh, co2, range, price, cost, kmYear = "km_year" }

    public init(litres: [Double]? = nil, kwh: [Double]? = nil, co2: [Double]? = nil, range: [Double]? = nil, price: Double? = nil, kmYear: Double? = nil, cost: [Double]? = nil) {
        self.litres = litres; self.kwh = kwh; self.co2 = co2; self.range = range; self.price = price; self.kmYear = kmYear; self.cost = cost
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func pair(_ key: CodingKeys) -> [Double]? { (c.maybe(key) as [Double]?).flatMap { $0.count == 2 ? $0 : nil } }
        litres = pair(.litres)
        kwh = pair(.kwh)
        co2 = pair(.co2)
        range = pair(.range)
        cost = pair(.cost)
        price = c.amount(.price)
        kmYear = c.amount(.kmYear)
    }
}

/// What a car's listing carries (lot_ratings()); nil for anything that isn't a car.
public struct CarRatings: Decodable, Sendable, Hashable {
    public var safety: CarSafety?
    public var fuel: CarFuel?

    enum CodingKeys: String, CodingKey { case safety, fuel }

    public init(safety: CarSafety? = nil, fuel: CarFuel? = nil) { self.safety = safety; self.fuel = fuel }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        safety = c.maybe(.safety)
        fuel = c.maybe(.fuel)
    }
}

/// A line of the safety rating: how many stars, and what they're for.
public struct StarLine: Sendable, Hashable, Identifiable {
    public var stars: Int
    public var line: String
    public var id: String { line }

    public init(stars: Int, line: String) { self.stars = stars; self.line = line }
}

/// The ratings as a listing shows them (ratingsView()).
public struct RatingsView: Sendable, Hashable {
    public struct Safety: Sendable, Hashable {
        /// Which model and years it's for; nil when there's more than one, or none.
        public var of: String?
        public var lead: String?
        public var lines: [StarLine]
        public var pick: String?
        public var foot: String
        public var link: String
        public var href: String
    }
    public struct Fuel: Sendable, Hashable {
        public var lines: [String]
        public var foot: String
    }
    public var title: String
    public var safety: Safety?
    public var fuel: Fuel?
}

/// The ratings' words (shared.json's words.carRatings), and the lines put together from them.
public struct CarRatingsWords: Decodable, Sendable, Hashable {
    private var words: WordSet
    /// The first year a car could have an ANCAP rating from when it was new.
    var ancapFrom: Int

    enum CodingKeys: String, CodingKey { case ancapFrom }

    public init(words: WordSet = WordSet(), ancapFrom: Int = 1993) { self.words = words; self.ancapFrom = ancapFrom }

    public init(from decoder: Decoder) throws {
        words = try WordSet(from: decoder)
        ancapFrom = Int(try decoder.container(keyedBy: CodingKeys.self).amount(.ancapFrom) ?? 1993)
    }

    public subscript(_ key: String) -> String { words[key] }
    /// Help's section about them ("/help#h-…").
    public var helpAnchor: String { String(words["aboutHref"].split(separator: "#").last ?? "") }

    private func fill(_ key: String, _ blanks: [String: String]) -> String { Words.fill(words[key], blanks) }
    private func between(_ r: [Double], _ show: (Double) -> String) -> String {
        let a = show(r[0]), b = show(r[1])
        return a == b ? a : fill("to", ["a": a, "b": b])
    }

    private func headLine(_ m: SafetyModel) -> String { fill((m.overall ?? 0) > 0 ? "overall" : "driver", ["n": String(m.headline)]) }
    private func of(_ m: SafetyModel) -> String { fill("of", ["name": m.fullName, "from": String(m.from), "to": String(m.to)]) }

    /// Generations with the same stars are one answer: from the first year of any to the last, with only what they share.
    private func together(_ models: [SafetyModel]) -> SafetyModel? {
        guard let a = models.first, models.allSatisfy({ $0.headline == a.headline && (($0.overall ?? 0) > 0) == ((a.overall ?? 0) > 0) }) else { return nil }
        func unique(_ all: [String]) -> [String] { all.reduce(into: []) { if !$0.contains($1) { $0.append($1) } } }
        func same<T: Equatable>(_ key: KeyPath<SafetyModel, T?>) -> T? { models.allSatisfy { $0[keyPath: key] == a[keyPath: key] } ? a[keyPath: key] : nil }
        let one = models.allSatisfy { $0.name == a.name }
        let series = models.compactMap { ($0.series ?? "").isEmpty ? nil : $0.series }
        return SafetyModel(name: one ? a.name : unique(models.map(\.fullName)).joined(separator: " / "),
                           series: one && series.count == models.count ? unique(series).joined(separator: "/") : nil,
                           from: models.map(\.from).min() ?? a.from, to: models.map(\.to).max() ?? a.to, overall: a.overall,
                           driver: same(\.driver), others: same(\.others), avoid: same(\.avoid), group: same(\.group), pick: models.allSatisfy(\.pick))
    }

    /// safetyView().
    public func safety(_ s: CarSafety?) -> RatingsView.Safety? {
        guard let s else { return nil }
        let edition = String(s.edition), foot = fill("foot", ["edition": edition])
        guard let first = s.models.first else {
            guard s.year >= ancapFrom else { return nil }
            return .init(of: nil, lead: fill("none", ["edition": edition]), lines: [], pick: nil, foot: "", link: words["ancap"], href: words["ancapHref"])
        }
        guard let one = together(s.models) else {
            return .init(of: nil, lead: fill("two", ["model": (s.model ?? "").isEmpty ? first.name : s.model!, "year": String(s.year)]),
                         lines: s.models.map { StarLine(stars: $0.headline, line: "\(of($0)): \(headLine($0))") }, pick: nil, foot: foot, link: words["latest"], href: words["latestHref"])
        }
        var lines = [StarLine(stars: one.headline, line: headLine(one))]
        if let d = one.driver, d > 0, (one.overall ?? 0) > 0 { lines.append(StarLine(stars: d, line: fill("driver", ["n": String(d)]))) }
        if let o = one.others, o > 0 { lines.append(StarLine(stars: o, line: fill("others", ["n": String(o)]))) }
        if let a = one.avoid, a > 0 {
            let group = words.map("groups")[one.group ?? ""] ?? ""
            lines.append(StarLine(stars: a, line: fill(group.isEmpty ? "avoid" : "avoidGroup", ["n": String(a), "group": group])))
        }
        return .init(of: of(one), lead: nil, lines: lines, pick: one.pick ? fill("pick", ["edition": edition]) : nil, foot: foot, link: words["latest"], href: words["latestHref"])
    }

    /// fuelView().
    public func fuel(_ f: CarFuel?) -> RatingsView.Fuel? {
        guard let f, f.litres != nil || f.kwh != nil else { return nil }
        let whole = { (n: Double) in Words.localeNumber(n, digits: 0) }, one = { (n: Double) in Words.localeNumber(n, digits: 1) }
        var lines: [String] = []
        if let l = f.litres { lines.append(fill("litres", ["n": between(l, one)])) }
        if let k = f.kwh { lines.append(fill("kwh", ["n": between(k, one)])) }
        if let cost = f.cost, let price = f.price, price > 0, let km = f.kmYear, km > 0 {
            let electric = f.litres == nil
            lines.append(fill(electric ? "costElectric" : "cost", ["cost": between(cost) { "$\(whole($0))" }]) + ", "
                + fill(electric ? "costWhyElectric" : "costWhy", ["km": whole(km), "price": "$\(Words.localeNumber(price, digits: 2))"]))
        }
        if let c = f.co2 { lines.append(fill("co2", ["n": between(c, whole)])) }
        if let r = f.range { lines.append(fill("range", ["n": whole(r[1])])) }
        return .init(lines: lines, foot: words["fuelFoot"])
    }

    /// A car's ratings as its listing shows them, or nil when there's nothing to say (ratingsView()).
    public func view(_ r: CarRatings?) -> RatingsView? {
        let s = safety(r?.safety), f = fuel(r?.fuel)
        guard s != nil || f != nil else { return nil }
        return RatingsView(title: words[s != nil && f != nil ? "both" : s != nil ? "safety" : "fuel"], safety: s, fuel: f)
    }

    /// A listing's safety rating in words, side by side with others (safetyCell()).
    public func cell(_ low: Int?, _ top: Int?) -> String {
        guard let low, low > 0 else { return words["notRated"] }
        return fill("outOf", ["n": between([Double(low), Double((top ?? 0) > 0 ? top! : low)]) { Words.localeNumber($0, digits: 0) }])
    }
}
