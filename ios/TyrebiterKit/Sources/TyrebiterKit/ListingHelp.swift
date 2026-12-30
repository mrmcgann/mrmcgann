import Foundation

/// Help writing a listing (register section 92; src/lib/describe.ts and src/lib/priceGuide.ts), the way the reference site does it
/// in Start a listing: "Write it for me" (the reference site's AI description tool: the seller picks what's true about it and
/// Claude writes a description from that and its details, for them to check; POST /api/listings/describe, nothing kept)
/// and the price guide (the reference site's price suggestions and Motors price guide: what similar listings sold for on Tyrebiter;
/// POST /api/listings/price-guide). The words, what can be picked and the guide's sentences are the website's
/// (shared.json's words.listHelp), held to it by app.json's describeTags and priceGuideView cases.
public struct ListHelpWords: Decodable, Sendable, Hashable {
    public var describe: DescribeWords
    public var guide: GuideWords

    enum CodingKeys: String, CodingKey { case describe, guide }

    public init(describe: DescribeWords = DescribeWords(), guide: GuideWords = GuideWords()) {
        self.describe = describe
        self.guide = guide
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        describe = c.or(.describe, DescribeWords())
        guide = c.or(.guide, GuideWords())
    }
}

/// One thing the seller can pick about it ("One owner"), and the categories it's for (none: every category).
public struct DescribeTag: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var label: String
    public var cats: [String]?
    public var id: String { key }

    public init(key: String, label: String, cats: [String]? = nil) {
        self.key = key
        self.label = label
        self.cats = cats
    }
}

/// A group of them ("Its condition"); a group with `one` takes one at most.
public struct DescribeGroup: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var label: String
    public var one: Bool
    public var tags: [DescribeTag]
    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, label, one, tags }

    public init(key: String, label: String, one: Bool = false, tags: [DescribeTag] = []) {
        self.key = key
        self.label = label
        self.one = one
        self.tags = tags
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = c.or(.key, "")
        label = c.or(.label, "")
        one = c.or(.one, false)
        tags = c.or(.tags, [])
    }
}

/// "Write it for me": its words, what the API says when it can't, its limits and what can be picked.
public struct DescribeWords: Decodable, Sendable, Hashable {
    /// The panel's words, by key ("open", "title", "lede", "write", "check", "use", "replace", "privacy").
    public var words: [String: String]
    /// Why one can't be written, by key ("details", "tags", "notes", "failed"): the API's own answers.
    public var said: [String: String]
    public var limits: Limits
    public var groups: [DescribeGroup]

    /// Up to 8 things picked, and notes up to 500 characters.
    public struct Limits: Decodable, Sendable, Hashable {
        public var tags: Int
        public var notes: Int

        enum CodingKeys: String, CodingKey { case tags, notes }

        public init(tags: Int = 8, notes: Int = 500) {
            self.tags = tags
            self.notes = notes
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            tags = c.or(.tags, 8)
            notes = c.or(.notes, 500)
        }
    }

    enum CodingKeys: String, CodingKey { case words, said, limits, groups }

    public init(words: [String: String] = [:], said: [String: String] = [:], limits: Limits = Limits(), groups: [DescribeGroup] = []) {
        self.words = words
        self.said = said
        self.limits = limits
        self.groups = groups
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = c.or(.words, [:])
        said = c.or(.said, [:])
        limits = c.or(.limits, Limits())
        groups = c.or(.groups, [])
    }

    public subscript(key: String) -> String { words[key] ?? "" }

    /// What a category's seller can pick, by group, in the panel's order (describeTagsFor()): none for a category that
    /// isn't sold here (`sold`: the marketplace's categories).
    public func groups(for category: String, sold: [String]) -> [DescribeGroup] {
        guard sold.contains(category) else { return [] }
        return groups.compactMap { g in
            let tags = g.tags.filter { $0.cats == nil || $0.cats?.contains(category) == true }
            return tags.isEmpty ? nil : DescribeGroup(key: g.key, label: g.label, one: g.one, tags: tags)
        }
    }

    /// What's picked once this one is tapped: off if it was on; a condition takes the place of the one picked; never more
    /// than 8 (a tap that would make 9 changes nothing).
    public func pick(_ key: String, in group: DescribeGroup, picked: Set<String>) -> Set<String> {
        var next = picked
        if next.contains(key) {
            next.remove(key)
            return next
        }
        if group.one { for t in group.tags { next.remove(t.key) } }
        next.insert(key)
        return next.count > limits.tags ? picked : next
    }

    /// Why it can't be written yet, before it's asked (describeProblem(): a category sold here and a title first, up to 8
    /// things, short notes); contact details are the API's to say.
    public func problem(_ form: ListingForm, picked: Set<String>, notes: String, sold: [String]) -> String? {
        if !sold.contains(form.category) || form.text("title").trimmingCharacters(in: .whitespacesAndNewlines).utf16.count < 5 { return said["details"] }
        if picked.count > limits.tags { return said["tags"] }
        if notes.utf16.count > limits.notes { return said["notes"] }
        return nil
    }

    /// The keys picked that the category offers, in the panel's order (what's sent).
    public func keys(_ picked: Set<String>, category: String, sold: [String]) -> [String] {
        groups(for: category, sold: sold).flatMap { $0.tags.map(\.key) }.filter { picked.contains($0) }
    }
}

/// The price guide's words: its sentences with their blanks, how similar listings were found, and its suggestions.
public struct GuideWords: Decodable, Sendable, Hashable {
    /// Its sentences, by key ("title", "sold", "few", "auctions", "started", "forSale", "note", "forSaleLink").
    public var words: [String: String]
    /// What similar means, by how they were found ("near", "model", "any", "words_make", "words").
    public var how: [String: String]
    /// That each price was moved to the listing's year first ("year"), or its year and kilometres ("both") (migration 161).
    public var moved: [String: String]
    /// The suggestion's button, by the field it fills ("start_price", "asking_price", "buy_now").
    public var use: [String: String]
    public var limits: Limits

    /// A figure needs 5 listings; a vehicle near its year is within 2 years, then within 4.
    public struct Limits: Decodable, Sendable, Hashable {
        public var least: Int
        public var yearsNear: Int
        public var yearsWide: Int

        enum CodingKeys: String, CodingKey { case least, yearsNear, yearsWide }

        public init(least: Int = 5, yearsNear: Int = 2, yearsWide: Int = 4) {
            self.least = least
            self.yearsNear = yearsNear
            self.yearsWide = yearsWide
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            least = c.or(.least, 5)
            yearsNear = c.or(.yearsNear, 2)
            yearsWide = c.or(.yearsWide, 4)
        }
    }

    enum CodingKeys: String, CodingKey { case words, how, moved, use, limits }

    public init(words: [String: String] = [:], how: [String: String] = [:], moved: [String: String] = [:], use: [String: String] = [:], limits: Limits = Limits()) {
        self.words = words
        self.how = how
        self.moved = moved
        self.use = use
        self.limits = limits
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = c.or(.words, [:])
        how = c.or(.how, [:])
        moved = c.or(.moved, [:])
        use = c.or(.use, [:])
        limits = c.or(.limits, Limits())
    }

    public subscript(key: String) -> String { words[key] ?? "" }
}

/// What the API answers (price_guide(), migration 143, with the searches to look at similar listings).
public struct PriceGuide: Decodable, Sendable, Equatable {
    /// What similar listings sold for in the last 12 months: how many, the middle half's ends and the middle price.
    public struct Sold: Decodable, Sendable, Equatable {
        public var n: Int
        public var low: Double
        public var mid: Double
        public var high: Double
    }

    /// Similar auctions that closed: how many, how many sold, and what those that sold started at.
    public struct Auctions: Decodable, Sendable, Equatable {
        public var closed: Int
        public var sold: Int
        public var start: Double?
    }

    /// Similar listings for sale now: how many, and the middle half's prices.
    public struct ForSale: Decodable, Sendable, Equatable {
        public var n: Int
        public var low: Double
        public var high: Double
    }

    /// Why there's none: "category" (not sold here) or "details" (what it needs isn't in yet).
    public var why: String?
    public var parts: Bool
    public var how: String?
    /// Whether each price was moved to the listing's year first ("year"), or its year and kilometres ("both").
    public var moved: String?
    public var sold: Sold?
    public var auctions: Auctions?
    public var forSale: ForSale?
    /// The website's searches for them, for sale and closed ("/auctions?cat=cars&make=Toyota&model=HiLux").
    public var search: String?
    public var closed: String?

    enum CodingKeys: String, CodingKey { case why, parts, how, moved, sold, auctions, forSale = "for_sale", search, closed }

    public init(why: String? = nil, parts: Bool = false, how: String? = nil, moved: String? = nil, sold: Sold? = nil, auctions: Auctions? = nil, forSale: ForSale? = nil,
                search: String? = nil, closed: String? = nil) {
        self.why = why; self.parts = parts; self.how = how; self.moved = moved; self.sold = sold; self.auctions = auctions; self.forSale = forSale
        self.search = search; self.closed = closed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        why = c.maybe(.why)
        parts = c.or(.parts, false)
        how = c.maybe(.how)
        moved = c.maybe(.moved)
        sold = c.maybe(.sold)
        auctions = c.maybe(.auctions)
        forSale = c.maybe(.forSale)
        search = (c.maybe(.search) as String?).flatMap { $0.isEmpty ? nil : $0 }
        closed = (c.maybe(.closed) as String?).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// Whether there's anything similar to look at (the searches are shown then).
    public var hasSimilar: Bool { sold != nil || forSale != nil || (auctions?.closed ?? 0) > 0 }
}

/// The field a suggestion fills ("start_price", "asking_price" or "buy_now"), how much, and its button.
public struct GuideUse: Sendable, Equatable {
    public var key: String
    public var amount: Double
    public var label: String

    public init(key: String, amount: Double, label: String) {
        self.key = key
        self.amount = amount
        self.label = label
    }
}

public enum GuideLines {
    /// What the guide says for the way it's being sold ("auction", "classified", "buynow"), line by line, and the price it
    /// suggests (the website's priceGuideView()): an auction's starting price is the middle start of similar auctions that
    /// sold, an asking or Buy Now price the middle price similar listings sold for. Nothing for a category that isn't sold
    /// here; what to add when its details aren't in yet; and when there's too little to go on, it says so.
    public static func view(_ g: PriceGuide?, sale: String, words w: GuideWords) -> (lines: [String], use: GuideUse?) {
        guard let g, g.why != "category" else { return ([], nil) }
        if g.why == "details" { return ([g.parts ? w["detailsParts"] : w["details"]], nil) }
        let m = { (n: Double) in Words.moneyAuto(n) }
        var lines: [String] = []
        if let s = g.sold {
            lines.append(Words.fill(w["sold"], ["low": m(s.low), "high": m(s.high), "n": Words.count(s.n), "mid": m(s.mid)]))
        } else {
            lines.append(w["few"])
        }
        let auctions = sale == "auction" ? g.auctions.flatMap { $0.closed >= w.limits.least ? $0 : nil } : nil
        if let a = auctions {
            let said = Words.fill(w["auctions"], ["sold": Words.count(a.sold), "closed": Words.count(a.closed)])
            lines.append(a.start.map { "\(said) \(Words.fill(w["started"], ["start": m($0)]))" } ?? said)
        }
        if let f = g.forSale { lines.append(Words.fill(w["forSale"], ["n": Words.count(f.n), "low": m(f.low), "high": m(f.high)])) }
        if g.sold != nil || auctions != nil || g.forSale != nil, let how = g.how, let line = w.how[how] {
            // and, when its prices were, that each was moved to the listing's year and kilometres first
            let moved = g.sold == nil ? nil : g.moved.flatMap { w.moved[$0] }
            lines.append(Words.fill(line, ["near": "\(w.limits.yearsNear)", "wide": "\(w.limits.yearsWide)"]) + (moved.map { " \($0)" } ?? ""))
            lines.append(w["note"])
        }
        let key = sale == "auction" ? "start_price" : sale == "classified" ? "asking_price" : "buy_now"
        let amount = sale == "auction" ? auctions?.start : g.sold?.mid
        guard let amount, amount > 0 else { return (lines, nil) }
        return (lines, GuideUse(key: key, amount: amount, label: Words.fill(w.use[key] ?? "", ["money": m(amount)])))
    }
}

extension TyrebiterAPI {
    /// A description Claude wrote from the listing as the form has it, what's picked and the notes: for the seller to
    /// check before they use it, or what went wrong in the API's words.
    public func describe(_ form: ListingForm, tags: [String], notes: String) async throws -> String {
        struct Answer: Decodable { var description: String }
        return try decode(Answer.self, try await call("POST", "/api/listings/describe",
                                                       body: ["form": form.json, "tags": .array(tags.map(JSON.string)), "notes": .string(notes)])).description
    }

    /// The price guide for the listing as the form has it (its own number, so it isn't counted among those for sale).
    public func priceGuide(_ form: ListingForm, id: Int64?) async throws -> PriceGuide {
        try decode(PriceGuide.self, try await call("POST", "/api/listings/price-guide", body: ["id": id.map { JSON.number(Double($0)) } ?? JSON.null, "form": form.json], once: true))
    }
}
