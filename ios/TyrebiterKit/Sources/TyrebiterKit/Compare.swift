import Foundation

/// A listing picked to compare: its number and title (kept on the phone only, as the website keeps them in the browser).
public struct ComparePick: Codable, Sendable, Hashable, Identifiable {
    public var id: Int64
    public var title: String

    public init(id: Int64, title: String) { self.id = id; self.title = title }
}

/// Compare's words (shared.json "words.compare", from src/lib/compare.ts and pageWords.ts' COMPARE_PAGE), how many can be
/// compared, each kind of seller and every category's name.
public struct CompareWords: Decodable, Sendable, Hashable {
    public var text: [String: String]
    public var page: [String: String]
    public var max: Int
    public var sellerTypes: [String: String]
    public var categories: [String: String]

    enum CodingKeys: String, CodingKey { case page, max, sellerTypes, categories }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        page = c.or(.page, [:])
        max = c.or(.max, 4)
        sellerTypes = c.or(.sellerTypes, [:])
        categories = c.or(.categories, [:])
        // the tick's and the tray's words are the rest of the object's text
        text = ((try? decoder.singleValueContainer().decode([String: JSON].self)) ?? [:]).compactMapValues(\.string)
    }

    public subscript(_ key: String) -> String { text[key] ?? "" }

    /// "Compare 2018 Toyota HiLux SR5" (the tick's label for a screen reader).
    public func tickLabel(_ title: String) -> String { "Compare \(title)" }

    /// The tray's line after the count: "to compare", or "to compare: pick one more" with one picked.
    public func tray(_ n: Int) -> String { "to compare\(n == 1 ? ": pick one more" : "")" }
}

/// Compare, the website's way (src/lib/compare.ts and compareRows.ts): the picks cleaned, the listings from a link, and
/// the rows of the compare screen, held to the website's by tests/fixtures/words/app.json.
public enum Compare {
    /// The picks kept on the phone, cleaned: whole listing numbers, each once, at most `max` (cleanPicks()).
    public static func cleanPicks(_ v: JSON?, max: Int = 4) -> [ComparePick] {
        guard case let .array(list)? = v else { return [] }
        var seen = Set<Int64>()
        var out: [ComparePick] = []
        for p in list {
            guard case let .number(n)? = p["id"], n.isFinite, n == n.rounded(), n > 0, n < 9_007_199_254_740_992 else { continue }
            let id = Int64(n)
            if seen.contains(id) { continue }
            seen.insert(id)
            let t = p["title"]
            out.append(ComparePick(id: id, title: t == nil || t == .null ? "" : t!.jsString))
            if out.count == max { break }
        }
        return out
    }

    /// The listings a link names (?ids=1,2,3): whole numbers, each once, at most `max` (compareIds()).
    public static func ids(_ raw: String?, max: Int = 4) -> [Int64] {
        var out: [Int64] = []
        for part in (raw ?? "").split(separator: ",", omittingEmptySubsequences: false) {
            let n = JSON.string(String(part)).jsNumber
            guard n.isFinite, n == n.rounded(), n > 0, n < 9_007_199_254_740_992 else { continue }
            let id = Int64(n)
            if !out.contains(id) { out.append(id) }
        }
        return Array(out.prefix(max))
    }

    public struct Row: Sendable, Hashable, Identifiable {
        public var label: String
        public var cells: [String?]
        public var id: String { label }

        public init(label: String, cells: [String?]) { self.label = label; self.cells = cells }
    }

    // Number(v) || 0
    static func n(_ v: JSON?) -> Double {
        guard let v else { return 0 }
        let x = v.jsNumber
        return x.isNaN ? 0 : x
    }

    // JavaScript's truthiness
    static func truthy(_ v: JSON?) -> Bool {
        switch v {
        case nil, .null?: return false
        case let .bool(b)?: return b
        case let .number(x)?: return x != 0 && !x.isNaN
        case let .string(s)?: return !s.isEmpty
        case .array?, .object?: return true
        }
    }

    // a value as text when it's there and not empty (l.fuel || null)
    static func text(_ v: JSON?) -> String? { truthy(v) ? v!.jsString : nil }

    /// A number as JavaScript's toLocaleString("en-AU") writes it: grouped, and up to three decimals.
    static func local(_ x: Double) -> String {
        let s = Words.localeNumber(x, digits: 3)
        guard s.contains(".") else { return s }
        var t = Substring(s)
        while t.hasSuffix("0") { t = t.dropLast() }
        if t.hasSuffix(".") { t = t.dropLast() }
        return String(t)
    }

    /// What it costs now: its sale price (one sold by an offer keeps it private), the current bid, the price bidding starts at, or its asking price (comparePrice()).
    public static func price(_ l: JSON, buy: BuyWords?) -> String {
        if l["status"]?.string == "sold" { return n(l["sold_price"]) > 0 ? "\(Words.money(n(l["sold_price"]))) (sold)" : "Sold" }
        if l["method"]?.string == "classified" {
            // plus GST, the full price is beside it; on application, there's none (migration 164)
            let words = buy?.priceWays ?? WordSet()
            func amount(_ k: String) -> Double? { l[k].flatMap { $0 == .null ? nil : n($0) } }
            let v = PriceWays.view(l["price_type"]?.string, asking: amount("asking_price"), start: amount("start_price"), words: words)
            if v.onApplication { return v.price }
            return "\(PriceWays.text(v, near: false, words: words)) (asking\(truthy(l["near_offer"]) ? ", or near offer" : ""))"
        }
        return n(l["bid_count"]) > 0 ? "\(Words.money(n(l["current_bid"]))) (current bid)"
            : "\(Words.money(Swift.max(n(l["current_bid"]), n(l["start_price"])))) (starting price)"
    }

    /// How it's selling: when it closes (in the reader's own time, `when`), or what happened (compareStatus()).
    public static func status(_ l: JSON, when: (String) -> String) -> String {
        let status = l["status"]?.string
        if status == "live" && l["method"]?.string == "classified" { return "For sale: contact the seller" }
        if status == "live" { return truthy(l["ends_at"]) ? "Closes \(when(l["ends_at"]!.jsString))" : "Open" }
        return ["sold": "Sold", "referred": "Waiting on the seller", "offers": "Taking offers", "scheduled": "Starting soon"][status ?? ""] ?? "Closed"
    }

    /// The compare screen's rows (marketCompareRows()): the price, Buy Now while it's open, no buyer fees, how it's
    /// selling, the reserve and bids, the facts the sellers gave, how it gets to the buyer and how they pay. A row nobody's
    /// listing has is left out.
    public static func rows(_ lots: [JSON], when: (String) -> String, words: CompareWords, shared: Shared) -> [Row] {
        let pay = shared.words.pay
        func buyNowOpen(_ l: JSON) -> Bool { l["status"]?.string == "live" && n(l["buy_now_price"]) > 0 && n(l["current_bid"]) < n(l["buy_now_price"]) }
        func delivery(_ l: JSON) -> String {
            var shipping: [ShipOption] = []
            if case let .array(a)? = l["shipping"] {
                shipping = a.map { ShipOption(label: $0["label"].map { $0.isNull ? "" : $0.jsString } ?? "", cost: $0["cost"] ?? .null,
                                              to: $0["to"].flatMap { $0.isNull ? nil : $0.jsString }) }
            }
            return Words.deliveryLines(pickup: l["pickup"]?.string, shipping: shipping, shipArrange: truthy(l["ship_arrange"]),
                                       shipFree: truthy(l["ship_free"]), shipPer: l["ship_per"]?.string, method: l["method"]?.string,
                                       quantity: l["quantity"].flatMap { $0.isNull ? nil : $0.jsNumber },
                                       suburb: l["suburb"]?.string, state: l["state"]?.string,
                                       shipCombine: l["ship_combine"].flatMap { $0.isNull ? nil : $0.jsNumber }).joined(separator: ". ")
        }
        func payment(_ l: JSON) -> String {
            var methods: [String] = []
            if case let .array(a)? = l["pay_methods"] { methods = a.compactMap(\.string) }
            return Words.paymentLines(methods, note: l["pay_note"]?.string, labels: pay).joined(separator: ", ")
        }
        func type(_ l: JSON) -> String? {
            let cat = l["category"]?.string
            if let kind = shared.kindLabel(cat, l["kind"]?.string), !kind.isEmpty { return kind }
            return cat.flatMap { words.categories[$0] }
        }
        func odometer(_ l: JSON) -> String? {
            if let o = l["odometer"], o != .null { return "\(local(n(o))) km" }
            if let h = l["hours"], h != .null { return "\(local(n(h))) hrs" }
            return nil
        }
        func engine(_ l: JSON) -> String? {
            let parts = [text(l["engine"]), truthy(l["engine_cc"]) ? "\(local(n(l["engine_cc"]))) cc" : nil].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        }
        func place(_ l: JSON) -> String? {
            let p = [text(l["suburb"]), text(l["state"])].compactMap { $0 }.joined(separator: ", ")
            return p.isEmpty ? nil : p
        }
        var rows: [Row] = [Row(label: "Price", cells: lots.map { price($0, buy: shared.words.buy) })]
        if lots.contains(where: buyNowOpen) {
            rows.append(Row(label: "Buy Now", cells: lots.map { buyNowOpen($0) ? Words.money(n($0["buy_now_price"])) : "No" }))
        }
        rows += [
            Row(label: "Buyer fees", cells: lots.map { _ in "None" }),
            Row(label: "Status", cells: lots.map { status($0, when: when) }),
            Row(label: "Reserve", cells: lots.map { l in
                l["method"]?.string == "classified" ? "None (asking price)" : !truthy(l["has_reserve"]) ? "No reserve" : truthy(l["reserve_met"]) ? "Reserve met" : "Reserve not met"
            }),
            Row(label: "Bids", cells: lots.map { l in l["method"]?.string == "classified" ? "No bidding" : Words.plain(n(l["bid_count"])) }),
        ]
        // new, a demonstrator or used (migration 168), once one of them isn't used
        if let said = shared.words.condition, lots.contains(where: { ["new", "demo"].contains($0["condition"]?.string) }) {
            rows.append(Row(label: said.label, cells: lots.map { l in said.word(l["condition"]?.string ?? "used") }))
        }
        rows += [
            Row(label: "Year", cells: lots.map { truthy($0["year"]) ? $0["year"]!.jsString : nil }),
            Row(label: "Type", cells: lots.map(type)),
            Row(label: "Odometer", cells: lots.map(odometer)),
            Row(label: "Transmission", cells: lots.map { text($0["transmission"]) }),
            Row(label: "Fuel", cells: lots.map { text($0["fuel"]) }),
            Row(label: "Drive", cells: lots.map { text($0["drive"]) }),
            Row(label: "Engine", cells: lots.map(engine)),
        ]
        // a row when any of them is rated (migration 158)
        if let rated = shared.words.carRatings, lots.contains(where: { truthy($0["safety"]) }) {
            rows.append(Row(label: rated["safety"], cells: lots.map { l in rated.cell(l["safety"]?.number.map(Int.init), l["safety_top"]?.number.map(Int.init)) }))
        }
        rows += [
            Row(label: "Seller", cells: lots.map { l in truthy(l["seller_type"]) ? words.sellerTypes[l["seller_type"]!.jsString] : nil }),
            Row(label: "Location", cells: lots.map(place)),
            Row(label: "Pick-up and shipping", cells: lots.map(delivery)),
            Row(label: "Payment", cells: lots.map(payment)),
        ]
        return rows.filter { $0.cells.contains { $0 != nil && $0 != "" } }
    }
}

extension TyrebiterAPI {
    /// The listings to compare, as cards with every fact (GET /api/lots/cards?ids=): a draft or one that's gone isn't there.
    public func compareCards(_ ids: [Int64]) async throws -> (cards: [CardLot], facts: [JSON]) {
        guard !ids.isEmpty else { return ([], []) }
        let data = try await get("/api/lots/cards?ids=\(ids.map(String.init).joined(separator: ","))")
        struct Cards: Decodable { var lots: [CardLot]? }
        let facts: [JSON] = {
            if case let .array(a)? = (try? JSONDecoder().decode(JSON.self, from: data))?["lots"] { return a }
            return []
        }()
        return ((try JSONDecoder().decode(Cards.self, from: data)).lots ?? [], facts)
    }
}
