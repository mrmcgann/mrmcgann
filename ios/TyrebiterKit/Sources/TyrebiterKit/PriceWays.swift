import Foundation

// How an asking price shows (build 14; migration 164; register section 118), as the website's src/lib/priceWays.ts has it: with
// its GST in it, plus GST, or on application for something new.
//
// A price plus GST never shows by itself. Wherever any part of a price is shown, the whole of it is too, just as big (the
// Australian Consumer Law, s 48). So the full price is what's kept (asking_price), and the price before GST is only ever worked
// out from it. Held to the website's by the cases in tests/fixtures/words/app.json, which the Android app's tests read too.

/// An asking price as a listing shows it: "$49,500"; "$45,000 + GST" with the full price to show beside it, just as big
/// (`full`); or "Price on application".
public struct AskingView: Sendable, Hashable {
    public var onApplication: Bool
    public var price: String
    public var full: String?

    /// The one figure to show where there's room for only one: always the full price, or that it's on application.
    public var short: String { full ?? price }
}

/// What an asking price is read from: a card, one of the seller's own listings.
public protocol PricedLot {
    var priceType: String? { get }
    var askingPrice: Double? { get }
    var startPrice: Double? { get }
    var nearOffer: Bool { get }
}

extension PricedLot {
    /// How its asking price shows (askingView()).
    public func askingView(_ words: BuyWords?) -> AskingView {
        PriceWays.view(priceType, asking: askingPrice, start: startPrice, words: words?.priceWays ?? WordSet())
    }

    /// In one line (askingText()): "$49,500 or near offer", "$45,000 + GST ($49,500 including GST)" or "Price on application".
    public func askingText(_ words: BuyWords?, near: Bool = false) -> String {
        PriceWays.text(askingView(words), near: near && nearOffer, words: words?.priceWays ?? WordSet())
    }
}

extension CardLot: PricedLot {}
extension MyListing: PricedLot {}

public enum PriceWays {
    /// The whole price of one before GST, in whole dollars (withGst()): rounded up, so it's never less than the two together.
    public static func withGst(_ before: Double) -> Double { (before * 11 / 10).rounded(.up) }
    /// The price before GST of a whole price (beforeGst()): what "$45,000 + GST" is of $49,500.
    public static func beforeGst(_ full: Double) -> Double { (full * 10 / 11).rounded(.down) }
    /// The whole price a form's price before GST comes to (fullPrice()): while that's still the one the kept price shows, the
    /// kept price stays, to the dollar.
    public static func fullPrice(_ before: Double, kept: Double?) -> Double {
        if let kept, beforeGst(kept) == before { return kept }
        return withGst(before)
    }

    static func plus(_ before: Double, _ words: WordSet) -> String { Words.fill(words["plus"], ["money": Words.money(before)]) }

    /// How an asking price shows (askingView()). A list that has no price_type gives no price for one on application.
    public static func view(_ type: String?, asking: Double?, start: Double?, words: WordSet) -> AskingView {
        let full = asking ?? start ?? 0
        if type == "poa" || (type == nil && !(full > 0)) { return AskingView(onApplication: true, price: words["poa"]) }
        if type == "plus_gst" { return AskingView(onApplication: false, price: plus(beforeGst(full), words), full: Words.money(full)) }
        return AskingView(onApplication: false, price: Words.money(full))
    }

    /// The same in one line (askingText()).
    public static func text(_ v: AskingView, near: Bool, words: WordSet) -> String {
        let price = v.full.map { Words.fill(words["both"], ["plus": v.price, "money": $0]) } ?? v.price
        return near && !v.onApplication ? "\(price) \(words["nearOffer"])" : price
    }

    /// Under Payment options, from a seller registered for GST: how the price on the listing includes it (gstLine()).
    public static func gst(_ status: String?, way: String?, buy: BuyWords?) -> String {
        guard status == "inc", let buy else { return "" }
        return way == "plus_gst" ? buy.priceWays["gstPlus"] : way == "poa" ? buy.priceWays["gstPoa"] : buy.lot["gstInc"]
    }
}

/// The price step's choice (PRICE_STEP): each way with what it means, what sells each way, and its sentences.
public struct PriceStepWords: Decodable, Sendable, Hashable {
    public struct Way: Decodable, Sendable, Hashable, Identifiable {
        public var key: String
        public var label: String
        public var detail: String
        public var id: String { key }
    }

    public var kinds: [Way]
    /// The categories sold plus GST, and with the price on application.
    public var categories: [String: [String]]
    /// The most an asking price can be.
    public var max: Double
    public var words: WordSet

    enum CodingKeys: String, CodingKey { case kinds, categories, max, words }

    public init() { kinds = []; categories = [:]; max = 10_000_000; words = WordSet() }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kinds = c.or(.kinds, [])
        categories = c.or(.categories, [:])
        max = c.or(.max, 10_000_000)
        words = c.or(.words, WordSet())
    }

    func sells(_ way: String, _ category: String) -> Bool { way == "asking" || (categories[way]?.contains(category) ?? false) }

    /// The ways a listing's price can show: its category's, of those its seller has (priceTypesFor()).
    public func ways(_ category: String, has: [String]) -> [String] {
        ["asking", "plus_gst", "poa"].filter { $0 == "asking" || (has.contains($0) && sells($0, category)) }
    }

    /// The way a form's price shows, if its category can: one that can't shows the full price (priceTypeOf()).
    public func way(_ form: ListingForm) -> String {
        let t = form.text("price_type")
        return ["plus_gst", "poa"].contains(t) && sells(t, form.category) ? t : "asking"
    }

    /// Whether to say how a price plus GST comes: a dealer who could show one, once they've said they're registered for GST.
    public func gstHint(_ category: String, has: [String]) -> Bool {
        has.contains("poa") && !has.contains("plus_gst") && sells("plus_gst", category)
    }

    /// "Buyers see $45,000 + GST, and $49,500 including GST.", as the price before GST is typed (priceShows()).
    public func shows(_ before: Double?, kept: Double?, buy: WordSet) -> String? {
        guard let before, before >= 1 else { return nil }
        let full = PriceWays.fullPrice(before, kept: kept)
        return full > max ? nil : Words.fill(words["shows"], ["plus": PriceWays.plus(before, buy), "money": Words.money(full)])
    }

    /// What a sale price of `full` shows as on a listing whose price is plus GST (saleShows()).
    public func saleShows(_ full: Double?, buy: WordSet) -> String? {
        guard let full, full >= 1 else { return nil }
        return Words.fill(words["sale"], ["plus": PriceWays.plus(PriceWays.beforeGst(full), buy)])
    }
}

extension ListingForm {
    /// How its price shows, changed: what they typed goes with it, as the full price or the one before GST (the website's
    /// pickWay()).
    public mutating func pickWay(_ way: String, step: PriceStepWords) {
        let full = Double(text("asking_price")) ?? 0, before = Double(text("price_before_gst")) ?? 0
        let now = step.way(self) == "plus_gst" && before > 0 ? PriceWays.fullPrice(before, kept: full > 0 ? full : nil) : full
        set("price_type", way)
        set("asking_price", now > 0 ? Words.plain(now) : "")
        if way != "plus_gst" { set("price_before_gst", "") } else if now > 0 { set("price_before_gst", Words.plain(PriceWays.beforeGst(now))) }
    }

    /// Before it moves to another category: one that can't show its price the way it does now goes back to the full price.
    public mutating func keepWay(in category: String, step: PriceStepWords) {
        let way = text("price_type")
        if ["plus_gst", "poa"].contains(way) && !step.sells(way, category) { pickWay("asking", step: step) }
    }
}
