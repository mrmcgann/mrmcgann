import Foundation

// The New Car Showroom, the reference site's way (migration 168; register section 122; src/lib/newCars.ts): every new car and
// demonstrator businesses list, gathered by make and model, beside who's authorised to sell that make, what there is to read
// about it, and used ones; and a data company's versions and drive-away prices once there's one. The words are shared.json's
// words.showroom; the lines are held to the website's by tests/fixtures/words/app.json's hereLine, fromLine, modelCount and
// versions cases.

/// A make there are new cars or demonstrators of.
public struct ShowroomMake: Decodable, Sendable, Hashable, Identifiable {
    public var make: String
    public var slug: String
    public var models: Int
    public var new: Int
    public var demo: Int
    public var id: String { slug }
}

/// A model on its make's page: how many are here, the least one here asks, and a data company's cheapest with where it's for.
public struct ShowroomModel: Decodable, Sendable, Hashable, Identifiable {
    public var model: String
    public var slug: String
    public var kind: String?
    public var year: Int?
    public var new: Int
    public var demo: Int
    public var hereFrom: Double?
    public var from: Double?
    public var state: String?
    public var pictureURL: String?
    public var id: String { slug }

    enum CodingKeys: String, CodingKey { case model, slug, kind, year, new, demo, from, state, hereFrom = "here_from", pictureURL = "picture_url" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        model = c.or(.model, "")
        slug = c.or(.slug, "")
        kind = c.maybe(.kind)
        year = c.maybe(.year)
        new = c.or(.new, 0)
        demo = c.or(.demo, 0)
        hereFrom = c.amount(.hereFrom)
        from = c.amount(.from)
        state = c.maybe(.state)
        pictureURL = c.maybe(.pictureURL)
    }
}

/// A business our team has checked is authorised to sell a make (migration 111).
public struct ShowroomDealer: Decodable, Sendable, Hashable, Identifiable {
    public var slug: String
    public var name: String
    public var logoURL: String?
    public var colour: String?
    public var suburb: String?
    public var state: String?
    public var id: String { slug }
    public var place: String { [suburb, state].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ") }

    enum CodingKeys: String, CodingKey { case slug, name, colour, suburb, state, logoURL = "logo_url" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = c.or(.slug, "")
        name = c.or(.name, "")
        logoURL = c.maybe(.logoURL)
        colour = c.maybe(.colour)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
    }
}

/// What's beside a make's or a model's new cars: who's authorised to sell it, what there is to read, and how many used ones.
public struct ShowroomBeside: Decodable, Sendable, Hashable {
    private struct Dealers: Decodable, Hashable { var total: Int; var items: [ShowroomDealer] }
    public var dealers: [ShowroomDealer]
    public var dealersTotal: Int
    public var articles: [ArticleCard]
    public var used: Int

    enum CodingKeys: String, CodingKey { case dealers, articles, used }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d: Dealers? = c.maybe(.dealers)
        dealers = d?.items ?? []
        dealersTotal = d?.total ?? 0
        articles = c.or(.articles, [])
        used = c.or(.used, 0)
    }
}

/// The showroom's front page (GET /api/new-cars).
public struct ShowroomHome: Decodable, Sendable {
    /// New ones of a type, and how many.
    public struct Kind: Decodable, Sendable, Hashable, Identifiable {
        public var kind: String
        public var n: Int
        public var id: String { kind }
    }
    public var makes: [ShowroomMake]
    public var new: Int
    public var demo: Int
    public var kinds: [Kind]
    public var latest: [CardLot]

    enum CodingKeys: String, CodingKey { case makes, new, demo, kinds, latest }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        makes = c.or(.makes, [])
        new = c.or(.new, 0)
        demo = c.or(.demo, 0)
        kinds = c.or(.kinds, [])
        latest = c.or(.latest, [])
    }
}

/// One make (GET /api/new-cars/{make}).
public struct ShowroomMakePage: Decodable, Sendable {
    public var slug: String
    public var make: String
    public var new: Int
    public var demo: Int
    public var models: [ShowroomModel]
    public var latest: [CardLot]
    public var beside: ShowroomBeside

    enum CodingKeys: String, CodingKey { case slug, make, new, demo, models, latest }

    public init(from decoder: Decoder) throws {
        beside = try ShowroomBeside(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = c.or(.slug, "")
        make = c.or(.make, "")
        new = c.or(.new, 0)
        demo = c.or(.demo, 0)
        models = c.or(.models, [])
        latest = c.or(.latest, [])
    }
}

/// One model (GET /api/new-cars/{make}/{model}): every one for sale here, and its versions when a data company has them.
public struct ShowroomModelPage: Decodable, Sendable {
    public var makeSlug: String
    public var slug: String
    public var make: String
    public var model: String
    public var new: Int
    public var demo: Int
    public var items: [CardLot]
    public var versions: NewCarVersions?
    public var beside: ShowroomBeside
    public var name: String { [make, model].filter { !$0.isEmpty }.joined(separator: " ") }

    enum CodingKeys: String, CodingKey { case slug, make, model, new, demo, items, versions, makeSlug = "make_slug" }

    public init(from decoder: Decoder) throws {
        beside = try ShowroomBeside(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        makeSlug = c.or(.makeSlug, "")
        slug = c.or(.slug, "")
        make = c.or(.make, "")
        model = c.or(.model, "")
        new = c.or(.new, 0)
        demo = c.or(.demo, 0)
        items = c.or(.items, [])
        versions = c.maybe(.versions)
    }
}

/// A model's versions as a data company has them: whose they are, from when, and what each says.
public struct NewCarVersions: Decodable, Sendable, Hashable {
    /// What each thing is, by its name ("price", "engine"…): what it doesn't say isn't there.
    public struct Version: Decodable, Sendable, Hashable {
        public var says: [String: JSON]
        public var name: String { says["name"]?.string ?? "" }
        public var price: Double? { says["price"]?.number.flatMap { $0 > 0 ? $0 : nil } }
        public init(from decoder: Decoder) throws { says = (try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:] }
    }
    public var year: Int
    public var state: String?
    public var source: String
    public var at: String?
    public var rows: [Version]

    enum CodingKeys: String, CodingKey { case year, state, source, at, rows }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        year = c.or(.year, 0)
        state = c.maybe(.state)
        source = c.or(.source, "")
        at = c.maybe(.at)
        rows = c.or(.rows, [])
    }
}

/// The showroom's words, and the lines put together from them.
public struct ShowroomWords: Decodable, Sendable, Hashable {
    /// A thing a version can say, what it's called, and how it's said ("{v} kW").
    struct Fact: Decodable, Sendable, Hashable { var key: String; var label: String; var say: String }
    /// A row of the versions' table: a cell for each version.
    public struct Row: Sendable, Hashable, Identifiable {
        public var label: String
        public var key: String
        public var cells: [String?]
        public var id: String { key }
    }
    public var page: WordSet
    var facts: [Fact]

    enum CodingKeys: String, CodingKey { case page, facts }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        page = c.or(.page, WordSet())
        facts = c.or(.facts, [])
    }

    public subscript(_ key: String) -> String { page[key] }
    public func fill(_ key: String, _ blanks: [String: String]) -> String { Words.fill(page[key], blanks) }

    /// What's here of a make or model: "3 new, 1 demonstrator" (hereLine()).
    public func here(new: Int, demo: Int) -> String {
        var bits: [String] = []
        if new > 0 { bits.append(fill("isNew", ["n": Words.count(new)])) }
        if demo > 0 { bits.append(demo == 1 ? page["isDemoOne"] : fill("isDemo", ["n": Words.count(demo)])) }
        return bits.isEmpty ? page["nothing"] : bits.joined(separator: ", ")
    }

    /// The price on a model's card: what one here asks first, else a data company's cheapest with where it's for (fromLine()).
    public func from(hereFrom: Double?, from: Double?, state: String?) -> String? {
        if let h = hereFrom, h > 0 { return fill("hereFrom", ["price": Words.moneyAuto(h)]) }
        guard let f = from, f > 0, let state, !state.isEmpty else { return nil }
        return fill("from", ["price": Words.moneyAuto(f), "state": state])
    }

    public func models(_ n: Int) -> String { n == 1 ? page["oneModel"] : fill("manyModels", ["n": Words.count(n)]) }

    /// A number as the website's toLocaleString() writes it: three decimals at most, and none it doesn't need.
    private static func number(_ n: Double) -> String {
        var s = Words.localeNumber(n, digits: 3)
        while s.last == "0" { s.removeLast() }
        if s.last == "." { s.removeLast() }
        return s
    }

    /// A model's versions as a table: a row for each thing at least one of them says, the price first when any has one. The
    /// whole price, or "Ask the dealer": never a part of it (versionRows()).
    public func rows(_ v: NewCarVersions) -> [Row] {
        var out: [Row] = []
        if v.rows.contains(where: { $0.price != nil }) {
            out.append(Row(label: page["price"], key: "price", cells: v.rows.map { $0.price.map { Words.moneyAuto($0) } ?? page["noPrice"] }))
        }
        for f in facts {
            let cells: [String?] = v.rows.map { r in
                switch r.says[f.key] {
                case let .number(n)?: Words.fill(f.say, ["v": Self.number(n)])
                case let .string(s)?: s.isEmpty ? nil : Words.fill(f.say, ["v": s])
                default: nil
                }
            }
            if cells.contains(where: { $0 != nil }) { out.append(Row(label: f.label, key: f.key, cells: cells)) }
        }
        return out
    }

    /// Under them: where and when the prices are for, or only where the facts are from (versionNote()).
    public func note(_ v: NewCarVersions, place: String?) -> String {
        let day = ReadingWords.day(v.at)
        guard v.rows.contains(where: { $0.price != nil }), let place, !place.isEmpty else { return fill("factsNote", ["source": v.source, "day": day]) }
        return fill("priceNote", ["place": place, "source": v.source, "day": day])
    }
}

extension TyrebiterAPI {
    /// The New Car Showroom's makes, new ones by type, and what's just been listed.
    public func showroom() async throws -> ShowroomHome { try JSONDecoder().decode(ShowroomHome.self, from: try await get("/api/new-cars")) }

    /// One make in it (not found once there's nothing new of it).
    public func showroomMake(_ slug: String) async throws -> ShowroomMakePage {
        try JSONDecoder().decode(ShowroomMakePage.self, from: try await get("/api/new-cars/\(Self.enc(slug.lowercased()))"))
    }

    /// One model in it.
    public func showroomModel(_ make: String, _ model: String) async throws -> ShowroomModelPage {
        try JSONDecoder().decode(ShowroomModelPage.self, from: try await get("/api/new-cars/\(Self.enc(make.lowercased()))/\(Self.enc(model.lowercased()))"))
    }
}
