import Foundation

// Reviews & advice, the reference site's way (migration 168; register section 122; src/lib/articles.ts): car reviews, news and
// features, then advice on buying and on selling, gathered under what people are up to. A piece is our own team's or a
// publisher's we have written permission from, and always says which. It comes as blocks, never as markup. The words are
// shared.json's words.reading; the lines are held to the website's by tests/fixtures/words/app.json's articles, articleDay
// and articleCount cases.

/// A piece's picture: where it is, what it shows for someone who can't see it, and whose it is.
public struct ArticlePicture: Decodable, Sendable, Hashable {
    public var url: String
    public var alt: String
    public var caption: String?
    public var credit: String?
    public var width: Int?
    public var height: Int?

    enum CodingKeys: String, CodingKey { case url, alt, caption, credit, width = "w", height = "h" }

    public init(url: String, alt: String = "", caption: String? = nil, credit: String? = nil, width: Int? = nil, height: Int? = nil) {
        self.url = url; self.alt = alt; self.caption = caption; self.credit = credit; self.width = width; self.height = height
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        url = try c.decode(String.self, forKey: .url)
        alt = c.or(.alt, "")
        caption = c.maybe(.caption)
        credit = c.maybe(.credit)
        width = c.maybe(.width)
        height = c.maybe(.height)
    }

    /// How wide it is for its height, when it says; else as wide as a card's picture.
    public var shape: Double {
        guard let width, let height, width > 0, height > 0 else { return 1.6 }
        return Double(width) / Double(height)
    }
}

/// A piece on a card (article_card()).
public struct ArticleCard: Decodable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var slug: String
    public var section: String
    public var topic: String?
    public var title: String
    public var standfirst: String?
    public var author: String?
    public var words: Int
    public var picture: ArticlePicture?
    public var make: String?
    public var model: String?
    public var year: Int?
    public var makeSlug: String?
    public var modelSlug: String?
    public var publishedAt: String?
    public var changedAt: String?
    /// When our team last checked its facts (advice only).
    public var checkedOn: String?
    /// Who paid us to publish it: said on its card, and at the top of it.
    public var paidBy: String?
    /// Whose it is, when it isn't ours.
    public var publisher: String?

    enum CodingKeys: String, CodingKey {
        case id, slug, section, topic, title, standfirst, author, words, picture, make, model, year, publisher
        case makeSlug = "make_slug", modelSlug = "model_slug", publishedAt = "published_at", changedAt = "changed_at", checkedOn = "checked_on", paidBy = "paid_by"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = Int64(c.amount(.id) ?? 0)
        slug = c.or(.slug, "")
        section = c.or(.section, "")
        topic = c.maybe(.topic)
        title = c.or(.title, "")
        standfirst = c.maybe(.standfirst)
        author = c.maybe(.author)
        words = Int(c.amount(.words) ?? 0)
        picture = c.maybe(.picture)
        make = c.maybe(.make)
        model = c.maybe(.model)
        year = c.maybe(.year)
        makeSlug = c.maybe(.makeSlug)
        modelSlug = c.maybe(.modelSlug)
        publishedAt = c.maybe(.publishedAt)
        changedAt = c.maybe(.changedAt)
        checkedOn = c.maybe(.checkedOn)
        paidBy = c.maybe(.paidBy)
        publisher = c.maybe(.publisher)
    }

    public var route: Route { .article(section: section, slug: slug) }
    /// "Toyota HiLux", when it's about one.
    public var car: String? {
        let name = [make, model].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        return (make ?? "").isEmpty ? nil : name
    }
}

/// A stretch of words: bold, leaning, or a link (to one of our own pages, or an https:// address).
public struct ArticleRun: Decodable, Sendable, Hashable {
    public var text: String
    public var bold: Bool
    public var italic: Bool
    public var href: String?

    enum CodingKeys: String, CodingKey { case text, bold, italic, href }

    public init(text: String, bold: Bool = false, italic: Bool = false, href: String? = nil) {
        self.text = text; self.bold = bold; self.italic = italic; self.href = href
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = c.or(.text, "")
        bold = c.or(.bold, false)
        italic = c.or(.italic, false)
        href = (c.maybe(.href) as String?).flatMap { $0.hasPrefix("https://") || ($0.hasPrefix("/") && !$0.hasPrefix("//")) ? $0 : nil }
    }
}

/// One block of a piece, in the order it's read. One this app doesn't know yet is left out.
public enum ArticleBlock: Decodable, Sendable, Hashable {
    case heading(String, level: Int)
    case paragraph([ArticleRun]), note([ArticleRun]), quote([ArticleRun])
    case list([[ArticleRun]], numbered: Bool)
    case picture(ArticlePicture)
    case table(head: [String], rows: [[String]])
    /// A YouTube video, by its id: it opens in YouTube.
    case video(id: String, title: String)
    case unknown

    enum CodingKeys: String, CodingKey { case t, text, runs, items, head, rows, id, title }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch c.or(.t, "") {
        case "h2": self = .heading(c.or(.text, ""), level: 2)
        case "h3": self = .heading(c.or(.text, ""), level: 3)
        case "p": self = .paragraph(c.or(.runs, []))
        case "note": self = .note(c.or(.runs, []))
        case "quote": self = .quote(c.or(.runs, []))
        case "ul": self = .list(c.or(.items, []), numbered: false)
        case "ol": self = .list(c.or(.items, []), numbered: true)
        case "img": self = (try? ArticlePicture(from: decoder)).map(ArticleBlock.picture) ?? .unknown
        case "table": self = .table(head: c.or(.head, []), rows: c.or(.rows, []))
        case "video": self = .video(id: c.or(.id, ""), title: c.or(.title, ""))
        default: self = .unknown
        }
    }
}

/// A piece, whole (GET /api/articles/{slug}).
public struct Article: Decodable, Sendable, Hashable {
    public var card: ArticleCard
    public var body: [ArticleBlock]
    public var authorRole: String?
    /// Who lent us what it's about, with no say in what we wrote.
    public var lentBy: String?
    /// A publisher's website, and the piece on it.
    public var site: String?
    public var original: String?
    public var related: [ArticleCard]
    /// The New Car Showroom's page for the car it's about ("/new-cars/toyota/hilux"), while there is one.
    public var showroom: String?

    enum CodingKeys: String, CodingKey { case body, site, original, related, showroom, authorRole = "author_role", lentBy = "lent_by" }

    public init(from decoder: Decoder) throws {
        card = try ArticleCard(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        body = (c.or(.body, []) as [ArticleBlock]).filter { $0 != .unknown }
        authorRole = c.maybe(.authorRole)
        lentBy = c.maybe(.lentBy)
        site = c.maybe(.site)
        original = c.maybe(.original)
        related = c.or(.related, [])
        showroom = c.maybe(.showroom)
    }

    /// The publisher's own page of it, or their website: only ever a secure address.
    public var theirs: URL? { [original, site].compactMap { $0 }.first { $0.hasPrefix("https://") }.flatMap(URL.init(string:)) }
}

/// The front page (GET /api/articles): each section there's something in, with its newest.
public struct ArticlesHome: Decodable, Sendable, Hashable {
    public struct Section: Decodable, Sendable, Hashable, Identifiable {
        public var section: String
        public var count: Int
        public var items: [ArticleCard]
        public var id: String { section }
    }
    public var sections: [Section]

    enum CodingKeys: String, CodingKey { case sections }
    public init(sections: [Section] = []) { self.sections = sections }
    public init(from decoder: Decoder) throws { sections = try decoder.container(keyedBy: CodingKeys.self).or(.sections, []) }

    /// The newest few of every section's newest: Discover's row, as the website's home page has it (latestArticles()).
    public func latest(_ most: Int = 4) -> [ArticleCard] {
        let dated = sections.flatMap(\.items).map { (a: $0, at: Words.instant($0.publishedAt) ?? .distantPast) }
        return dated.sorted { $0.at != $1.at ? $0.at > $1.at : $0.a.id > $1.a.id }.prefix(most).map(\.a)
    }
}

/// A section, or what a search found across all of it, a page at a time (GET /api/articles/list).
public struct ArticleListing: Decodable, Sendable, Hashable {
    public struct Model: Decodable, Sendable, Hashable, Identifiable {
        public var model: String
        public var slug: String
        public var n: Int
        public var id: String { slug }
    }
    /// A make there are pieces about, with how many and its models.
    public struct Make: Decodable, Sendable, Hashable, Identifiable {
        public var make: String
        public var slug: String
        public var n: Int
        public var models: [Model]
        public var id: String { slug }
    }
    public struct Topic: Decodable, Sendable, Hashable {
        public var topic: String
        public var n: Int
    }
    public var total: Int
    public var page: Int
    public var pages: Int
    public var items: [ArticleCard]
    public var makes: [Make]
    public var topics: [Topic]

    enum CodingKeys: String, CodingKey { case total, page, pages, items, makes, topics }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        total = c.or(.total, 0)
        page = c.or(.page, 1)
        pages = c.or(.pages, 1)
        items = c.or(.items, [])
        makes = c.or(.makes, [])
        topics = c.or(.topics, [])
    }

    /// Advice, under what people are up to: the section's own order, then anything that isn't under one.
    public func groups(_ words: ReadingWords, section: String) -> [(name: String?, items: [ArticleCard])] {
        let order: [String?] = topics.map(\.topic) + [nil]
        return order.map { t in (name: words.topic(section, t), items: items.filter { $0.topic == t }) }.filter { !$0.items.isEmpty }
    }
}

/// Reviews & advice's words, and the lines put together from them.
public struct ReadingWords: Decodable, Sendable, Hashable {
    public struct Topic: Decodable, Sendable, Hashable {
        public var key: String
        public var name: String
    }
    public struct Section: Decodable, Sendable, Hashable, Identifiable {
        public var key: String
        public var title: String
        public var one: String
        public var lede: String
        public var topics: [Topic]
        public var id: String { key }
        /// Advice is gathered under what people are up to; the rest is about a make and model.
        public var advice: Bool { !topics.isEmpty }
    }
    /// What a piece without a picture shows: one of our own drawings on one of our colours.
    public struct Art: Decodable, Sendable, Hashable {
        public var drawing: String
        public var colour: String
        public init(drawing: String, colour: String) { self.drawing = drawing; self.colour = colour }
    }
    public var sections: [Section]
    public var page: WordSet
    public var article: WordSet
    public var about: WordSet
    var art: [Art]
    var pace: Int

    enum CodingKeys: String, CodingKey { case sections, page, article, about, art, pace }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sections = c.or(.sections, [])
        page = c.or(.page, WordSet())
        article = c.or(.article, WordSet())
        about = c.or(.about, WordSet())
        art = c.or(.art, [])
        pace = c.or(.pace, 220)
    }

    public func section(_ key: String?) -> Section? { sections.first { $0.key == key } }
    public func topic(_ section: String, _ key: String?) -> String? { self.section(section)?.topics.first { $0.key == key }?.name }

    private static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    /// "30 December 2026", by Brisbane's day (a day on its own is that day): articleDay().
    public static func day(_ at: String?) -> String {
        guard let at else { return "" }
        let bits = at.split(separator: "-")
        if at.count == 10, bits.count == 3, let y = Int(bits[0]), let m = Int(bits[1]), let d = Int(bits[2]), (1...12).contains(m) { return "\(d) \(months[m - 1]) \(y)" }
        guard let date = Words.instant(at) else { return "" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 36_000)!
        let c = cal.dateComponents([.day, .month, .year], from: date)
        return "\(c.day ?? 1) \(months[((c.month ?? 1) - 1) % 12]) \(c.year ?? 0)"
    }

    /// How long it takes to read: "2 min read".
    public func minutes(_ words: Int) -> String { Words.fill(page["minutes"], ["n": "\(readMinutes(words))"]) }
    public func readMinutes(_ words: Int) -> Int { max(1, Int((Double(words) / Double(max(1, pace))).rounded())) }

    public func count(_ n: Int) -> String { n == 1 ? page["one"] : Words.fill(page["many"], ["n": Words.count(n)]) }
    public func all(_ n: Int) -> String { Words.fill(page["all"], ["n": Words.count(n)]) }

    public func art(_ id: Int64) -> Art { art.isEmpty ? Art(drawing: "car", colour: "sky") : art[Int(id.magnitude % UInt64(art.count))] }

    /// The line under a card's title: what it is and how long it takes, or who wrote it and for whom (articleLine()).
    public func line(_ a: ArticleCard) -> String {
        if let by = a.paidBy, !by.isEmpty { return Words.fill(article["paidTag"], ["by": by]) }
        let s = section(a.section)
        if let s, s.advice { return "\(s.one), \(minutes(a.words))" }
        let who = [a.author, a.publisher].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        return who.isEmpty ? s?.one ?? "" : who
    }

    /// Who wrote it, as its page says: "By Jo Marsh, road tester", or with the publisher's name (articleByline()).
    public func byline(_ a: Article) -> String { byline(author: a.card.author, role: a.authorRole, publisher: a.card.publisher) }
    func byline(author: String?, role: String?, publisher: String?) -> String {
        let who = [author, role, publisher].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        return who.isEmpty ? "" : Words.fill(article["by"], ["author": who])
    }

    /// When it was published, changed and last checked, as its page says (articleDates()).
    public func dates(_ a: ArticleCard) -> [String] {
        let first = Self.day(a.publishedAt)
        var out = [first]
        // a change on the day it went up says nothing
        if let changed = Words.instant(a.changedAt), let up = Words.instant(a.publishedAt), changed > up, Self.day(a.changedAt) != first {
            out.append(Words.fill(article["updated"], ["day": Self.day(a.changedAt)]))
        }
        if section(a.section)?.advice == true, let on = a.checkedOn, !on.isEmpty { out.append(Words.fill(article["checked"], ["day": Self.day(on)])) }
        return out.filter { !$0.isEmpty }
    }

    /// The line under who wrote it: its dates, and how long it takes to read. It only ever breaks between them.
    public func under(_ a: ArticleCard) -> String {
        (dates(a) + [minutes(a.words)]).map { $0.replacingOccurrences(of: " ", with: "\u{00A0}") }.joined(separator: " · ")
    }

    /// Under a picture: what it's of, and whose it is.
    public func caption(_ p: ArticlePicture) -> String {
        [p.caption, p.credit.flatMap { $0.isEmpty ? nil : Words.fill(article["picture"], ["credit": $0]) }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    }
}

extension TyrebiterAPI {
    /// Reviews & advice's front page.
    public func articles() async throws -> ArticlesHome { try JSONDecoder().decode(ArticlesHome.self, from: try await get("/api/articles")) }

    /// A section, or a search across all of it, narrowed by the make and model it's about.
    public func articleList(section: String? = nil, q: String? = nil, make: String? = nil, model: String? = nil, page: Int = 1) async throws -> ArticleListing {
        let asked: [(String, String?)] = [("section", section), ("make", make), ("model", make == nil ? nil : model), ("q", q), ("page", page > 1 ? "\(page)" : nil)]
        let query = asked.compactMap { k, v in (v ?? "").isEmpty ? nil : "\(k)=\(Self.enc(v!))" }.joined(separator: "&")
        return try JSONDecoder().decode(ArticleListing.self, from: try await get("/api/articles/list" + (query.isEmpty ? "" : "?\(query)")))
    }

    /// One piece, whole (not found once it's been taken down).
    public func article(_ slug: String) async throws -> Article {
        try JSONDecoder().decode(Article.self, from: try await get("/api/articles/\(Self.enc(slug))"))
    }
}
