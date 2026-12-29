import Foundation

/// A store as the list shows it (GET /api/stores): its name and colours, its logo, and where it is.
public struct StoreCard: Decodable, Sendable, Hashable, Identifiable {
    public var slug: String
    public var name: String
    public var tagline: String?
    public var logoURL: String?
    public var colour: String?
    public var suburb: String?
    public var state: String?
    public var licence: String?
    public var id: String { slug }

    enum CodingKeys: String, CodingKey { case slug, name, tagline, colour, suburb, state, licence, logoURL = "logo_url" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        slug = c.or(.slug, "")
        name = c.or(.name, "")
        tagline = c.maybe(.tagline)
        logoURL = c.maybe(.logoURL)
        colour = c.maybe(.colour)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
        licence = c.maybe(.licence)
    }
}

/// A store's own page (GET /api/stores/{slug}): its branding and words, its pages and banners, its record, and what it
/// has live (best placed first).
public struct StorePage: Decodable, Sendable {
    /// One of the store's own pages (opening hours, payment and pick-up): plain text.
    public struct InfoPage: Decodable, Sendable, Hashable, Identifiable {
        public var title: String
        public var body: String
        public var id: String { title }
    }

    /// A banner taking turns above the listings: its picture, what it says, and the category or search it narrows to.
    public struct Promo: Decodable, Sendable, Hashable, Identifiable {
        public var path: String
        public var alt: String
        public var cat: String?
        public var q: String?
        public var url: String?
        public var id: String { path }
    }

    public struct Store: Decodable, Sendable, Hashable {
        public var slug: String
        public var name: String
        public var tagline: String?
        public var colour: String?
        public var abn: String?
        public var licence: String?
        public var phone: String?
        public var website: String?
        public var suburb: String?
        public var state: String?
        /// Its street address and postcode (migration 110), when the business gives them.
        public var street: String?
        public var postcode: String?
        public var about: String?
        public var logoURL: String?
        public var bannerURL: String?
        public var pages: [InfoPage]
        public var promos: [Promo]
        /// Its opening hours (migration 79): each open day's opening and closing ("mon": ["08:30", "17:30"]); a day not
        /// there is closed. On its own state's clock.
        public var hours: [String: [String]]
        /// Whether it takes trade-ins (its listings' trade-in form, migration 79).
        public var tradeIns: Bool
        /// What else it offers (migration 107; the reference site's Dealer Services), while its package includes them: none otherwise.
        public var services: [DealerService]
        /// Where it is on the map (migration 166), once the business has put its pin there.
        public var map: StoreMap?

        enum CodingKeys: String, CodingKey {
            case slug, name, tagline, colour, abn, licence, phone, website, suburb, state, street, postcode, about, pages, promos, hours, services, map
            case logoURL = "logo_url", bannerURL = "banner_url", tradeIns = "trade_ins"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slug = c.or(.slug, "")
            name = c.or(.name, "")
            tagline = c.maybe(.tagline)
            colour = c.maybe(.colour)
            abn = c.maybe(.abn)
            licence = c.maybe(.licence)
            phone = c.maybe(.phone)
            website = c.maybe(.website)
            suburb = c.maybe(.suburb)
            state = c.maybe(.state)
            street = c.maybe(.street)
            postcode = c.maybe(.postcode)
            about = c.maybe(.about)
            logoURL = c.maybe(.logoURL)
            bannerURL = c.maybe(.bannerURL)
            pages = c.or(.pages, [])
            promos = c.or(.promos, [])
            hours = ((try? c.decodeIfPresent([String: [String]?].self, forKey: .hours)) ?? nil)?.compactMapValues { $0 }.filter { $0.value.count == 2 } ?? [:]
            tradeIns = c.or(.tradeIns, false)
            services = c.or(.services, [])
            map = c.maybe(.map)
        }
    }

    /// One of its other locations (migration 109; "Explore our ranges at other locations" on a reference-site dealer's
    /// store page): another store on show that the business has linked with its own, by name, in its own colours, with
    /// where it is and how many listings it has live.
    public struct Location: Decodable, Sendable, Hashable, Identifiable {
        public var slug: String
        public var name: String
        public var logoURL: String?
        public var colour: String?
        public var suburb: String?
        public var state: String?
        public var listings: Int
        public var id: String { slug }

        enum CodingKeys: String, CodingKey { case slug, name, colour, suburb, state, listings, logoURL = "logo_url" }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slug = c.or(.slug, "")
            name = c.or(.name, "")
            logoURL = c.maybe(.logoURL)
            colour = c.maybe(.colour)
            suburb = c.maybe(.suburb)
            state = c.maybe(.state)
            listings = c.or(.listings, 0)
        }
    }

    /// A make it's an authorised dealer for (migration 111; the reference site's "Dealers by Make"), checked by our team on
    /// the maker's own dealer list: the make, its address, and what for, in the marketplace's order.
    public struct Make: Decodable, Sendable, Hashable, Identifiable {
        public var make: String
        public var slug: String
        public var categories: [String]
        public var id: String { slug }

        public init(make: String, slug: String, categories: [String]) {
            self.make = make
            self.slug = slug
            self.categories = categories
        }

        enum CodingKeys: String, CodingKey { case make, slug, categories }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            make = c.or(.make, "")
            slug = c.or(.slug, "")
            categories = c.or(.categories, [])
        }
    }

    public var store: Store
    public var member: String?
    public var idVerified: Bool
    public var since: String?
    public var summary: FeedbackSummary
    public var lots: [CardLot]
    /// Its top picks (migration 108; the "Top picks" on a reference-site dealer's store page): the listings it chose to
    /// show first, still live, in its own order. Each is in `lots` too.
    public var picks: [CardLot]
    /// Its other locations (migration 109), by name: none when it isn't linked with any on show.
    public var locations: [Location]
    /// The makes it's an authorised dealer for (migration 111), A to Z: none until our team has checked one.
    public var makes: [Make]

    enum CodingKeys: String, CodingKey { case store, member, since, summary, lots, picks, locations, makes, idVerified = "id_verified" }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        store = try c.decode(Store.self, forKey: .store)
        member = c.maybe(.member)
        idVerified = c.or(.idVerified, false)
        since = c.maybe(.since)
        summary = c.or(.summary, FeedbackSummary())
        lots = c.or(.lots, [])
        picks = c.or(.picks, [])
        locations = c.or(.locations, [])
        makes = c.or(.makes, [])
    }
}

/// Stores' words (shared.json "words.stores", from src/lib/pageWords.ts' STORES_PAGE and STORE_PAGE): the list's and a
/// store page's, with the sentences that have a name or a number in them written here (held by app.json).
public struct StoreWords: Decodable, Sendable, Hashable {
    public var list: [String: String]
    public var page: [String: String]
    /// The search box shows on a store with this many live (STORE_SEARCH_FROM).
    public var searchFrom: Int
    /// Each banner shows this long before the next (STORE_PROMO_SECONDS).
    public var promoSeconds: Int

    /// The days of the week, Monday first, as a store's opening hours list them (HOURS_DAYS).
    public var days: [Choice<String>]
    /// Its dealer services' tiles (migration 107).
    public var services: ServiceWords?
    /// What a make it's an authorised dealer for can be for, in the marketplace's order (MAKE_CATEGORIES), and each as a
    /// sentence says it (MAKE_KINDS; migration 111).
    public var makeCategories: [String]
    public var makeKinds: [String: String]

    enum CodingKeys: String, CodingKey { case list, page, searchFrom, promoSeconds, days, services, makeCategories, makeKinds }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        list = c.or(.list, [:])
        page = c.or(.page, [:])
        searchFrom = c.or(.searchFrom, 7)
        promoSeconds = c.or(.promoSeconds, 6)
        days = c.or(.days, [])
        services = c.maybe(.services)
        makeCategories = c.or(.makeCategories, [])
        makeKinds = c.or(.makeKinds, [:])
    }

    public subscript(_ key: String) -> String { page[key] ?? "" }

    /// The makes a store is an authorised dealer for, as a sentence (authorisedSentence()): "Authorised dealer for Toyota
    /// (cars and buses) and Isuzu (trucks).", or nothing without one.
    public func authorised(_ makes: [StorePage.Make]) -> String {
        func and(_ items: [String]) -> String {
            items.count < 2 ? items.joined() : "\(items.dropLast().joined(separator: ", ")) and \(items[items.count - 1])"
        }
        let line = and(makes.filter { !$0.make.isEmpty }.map { m in
            let kinds = and(makeCategories.filter { m.categories.contains($0) }.compactMap { makeKinds[$0] })
            return kinds.isEmpty ? m.make : "\(m.make) (\(kinds))"
        })
        return line.isEmpty ? "" : "\(self["authorised"]) \(line)."
    }

    /// "Bea Trucks sells on Tyrebiter."
    public func aboutDefault(_ name: String) -> String { "\(name) sells on Tyrebiter." }
    /// "Selling now (12)." or "Selling now."
    public func selling(_ n: Int) -> String { "Selling now\(n > 0 ? " (\(n))" : "")." }
    /// "All (12)"
    public func all(_ n: Int) -> String { "All (\(n))" }
    /// "Trucks (3)"
    public func category(_ name: String, _ n: Int) -> String { "\(name) (\(n))" }
    /// "2 of 5"
    public func bannerOf(_ i: Int, _ n: Int) -> String { "\(i) of \(n)" }
    /// "Show banner 2 of 5"
    public func showBanner(_ i: Int, _ n: Int) -> String { "Show banner \(i) of \(n)" }
    /// One of its other locations' listings live (migration 109): "12 listings", "1 listing" or "Nothing live right now"
    public func locationCount(_ n: Int) -> String { n == 0 ? "Nothing live right now" : n == 1 ? "1 listing" : "\(n) listings" }
    /// Where one of its other locations is and how many it has live: "Yatala QLD · 12 listings" (storeLocationLine())
    public func locationLine(suburb: String?, state: String?, listings: Int) -> String {
        [[suburb, state].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "), locationCount(listings)]
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
    public func locationLine(_ l: StorePage.Location) -> String { locationLine(suburb: l.suburb, state: l.state, listings: l.listings) }
}

/// A store's lines and its search, the website's own (src/lib/pageWords.ts, stores.ts, abn.ts), held by app.json.
public enum StoreLines {
    /// One day's opening hours in words (hoursLine()): "8:30 am to 5:30 pm", or "Closed".
    public static func hoursLine(_ hours: [String: [String]], day: String) -> String {
        guard let h = hours[day], h.count == 2 else { return "Closed" }
        return "\(Words.enquiryTime(h[0])) to \(Words.enquiryTime(h[1]))"
    }

    /// "51 824 753 556": an ABN's digits in fours after the first two (formatAbn()).
    public static func formatAbn(_ v: String?) -> String {
        let digits = String((v ?? "").filter { !($0.isWhitespace || $0 == "-") })
        guard digits.count == 11, digits.allSatisfy({ $0.isASCII && $0.isNumber }) else { return digits }
        let d = Array(digits)
        return "\(String(d[0..<2])) \(String(d[2..<5])) \(String(d[5..<8])) \(String(d[8..<11]))"
    }

    static func join(_ parts: [String?], _ sep: String) -> String { parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: sep) }

    /// The line under a store's name: where it is, its licence and its ABN (storeMeta()).
    public static func meta(suburb: String?, state: String?, licence: String?, abn: String?) -> String {
        join([join([suburb, state], " "), licence, (abn ?? "").isEmpty ? nil : "ABN \(formatAbn(abn))"], " · ")
    }

    /// A store's address on its page (storeAddress(), migration 110): "12 Example Street, Launceston TAS 7250", or
    /// "Launceston TAS" without a street address; nothing without a place.
    public static func address(street: String?, suburb: String?, state: String?, postcode: String?) -> String {
        let trimmed = { (v: String?) in (v ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        return join([trimmed(street), join([trimmed(suburb), trimmed(state), trimmed(postcode)], " ")], ", ")
    }

    /// A store in the list: where it is and its licence (storePlace()).
    public static func place(suburb: String?, state: String?, licence: String?) -> String {
        join([join([suburb, state], " "), licence], " · ")
    }

    /// Its record: its ID checked, and how long it's been a member (storeRecord()).
    public static func record(idVerified: Bool, since: String?, words: StoreWords) -> String {
        join([idVerified ? words["idVerified"] : nil, Words.sinceLine(since)], " · ")
    }

    /// What a store's search reads of a listing.
    public struct Fields: Sendable, Hashable {
        public var title: String?
        public var make: String?
        public var model: String?
        public var year: String?
        public var subtitle: String?
        public var category: String?

        public init(title: String?, make: String?, model: String?, year: String?, subtitle: String?, category: String?) {
            self.title = title; self.make = make; self.model = model; self.year = year; self.subtitle = subtitle; self.category = category
        }
    }

    /// A store's own listings that match: every word typed is in the title, make, model, year or subtitle, in the
    /// category picked (storeSearch()).
    public static func search<T>(_ lots: [T], text: String, category: String?, fields: (T) -> Fields) -> [T] {
        let words = text.lowercased().split(whereSeparator: { $0.isWhitespace }).map(String.init)
        return lots.filter { lot in
            let l = fields(lot)
            if let category, !category.isEmpty, l.category != category { return false }
            let hay = [l.title, l.make, l.model, l.year, l.subtitle].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ").lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
    }

    /// The categories a store has live, with how many in each, most first (ties in the order they first appear).
    public static func categories<T>(_ lots: [T], fields: (T) -> Fields) -> [(String, Int)] {
        var order: [String] = []
        var n: [String: Int] = [:]
        for lot in lots {
            guard let c = fields(lot).category, !c.isEmpty else { continue }
            if n[c] == nil { order.append(c) }
            n[c, default: 0] += 1
        }
        return order.enumerated().sorted { a, b in n[a.element]! != n[b.element]! ? n[a.element]! > n[b.element]! : a.offset < b.offset }.map { ($0.element, n[$0.element]!) }
    }

    /// The search a store's page starts with, from its link (?cat= and ?q=, as a banner links): a category the
    /// marketplace sells, and the words (storeStart()).
    public static func start(cat: String?, q: String?, sold: [String]) -> (cat: String?, q: String) {
        let c = cat ?? ""
        return (sold.contains(c) ? c : nil, String(String((q ?? "").utf16.prefix(40)) ?? ""))
    }
}

extension CardLot {
    /// What a store's search reads of the listing.
    public var storeFields: StoreLines.Fields {
        StoreLines.Fields(title: title, make: make, model: model, year: year.map(String.init), subtitle: subtitle, category: category)
    }
}

extension TyrebiterAPI {
    /// Every store on show, newest first.
    public func stores() async throws -> [StoreCard] { try JSONDecoder().decode([StoreCard].self, from: try await get("/api/stores")) }

    /// A store's own page (not found unless it's on show).
    public func store(_ slug: String) async throws -> StorePage {
        try JSONDecoder().decode(StorePage.self, from: try await get("/api/stores/\(Self.enc(slug.lowercased()))"))
    }
}
