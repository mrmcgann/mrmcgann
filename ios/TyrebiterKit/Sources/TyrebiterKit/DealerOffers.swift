import Foundation

// A business's special offer and its finance offer on its listing (migration 163; register section 117; src/lib/listingOffers.ts).
// Every word and sum comes from the API, which makes them from what the business typed (specialView(), financeView()): the app only
// lays them out. An ad for credit has rules of its own (National Credit Code Parts 9 and 10): what it comes to a week, its rate and
// its comparison rate go together, no one of them bigger, with the comparison rate's warning beside them. So an answer without all
// of a finance offer is none of it, and nothing here can show a part.

/// A link out to the business's own website: what it says, and where it goes.
public struct OfferLink: Decodable, Sendable, Hashable {
    public var label: String
    public var href: String
    /// Only an ordinary secure address is ever opened.
    public var url: URL? { href.hasPrefix("https://") ? URL(string: href) : nil }
}

/// "Ask about this offer": what the button says, and what the email to the business starts with.
public struct OfferAsk: Decodable, Sendable, Hashable {
    public var label: String
    public var text: String
}

/// One line of a finance offer: what it is, and how much.
public struct OfferRow: Decodable, Sendable, Hashable, Identifiable {
    public var label: String
    public var value: String
    public var id: String { label }
}

/// Something extra for whoever buys it while it's on (specialView()).
public struct SpecialOfferView: Decodable, Sendable, Hashable {
    public var tag: String
    public var title: String
    public var subtitle: String?
    public var see: String
    public var body: String
    public var until: String
    public var foot: String
    public var link: OfferLink?
    public var ask: OfferAsk?
    public var picture: String?
}

/// A loan from one of the business's lenders, worked out on this listing's price (financeView()).
public struct FinanceOfferView: Decodable, Sendable, Hashable {
    public var tag: String
    public var title: String
    public var subtitle: String?
    /// A week, its rate, and its comparison rate (or that it's for businesses): always the three.
    public var figures: [OfferRow]
    /// What they're worked out on, the comparison rate's warning, and who lends it.
    public var note: String
    public var see: String
    public var about: String
    public var rows: [OfferRow]
    public var conditions: String?
    public var who: [String]
    public var until: String
    public var link: OfferLink?
    /// "Ask about finance", while the business can be emailed about it.
    public var ask: String?
    public var compare: String
}

/// A listing's offers (GET /api/lots/{id}'s offers); a part that can't be read is no offer at all.
public struct DealerOffers: Decodable, Sendable, Hashable {
    public var special: SpecialOfferView?
    public var finance: FinanceOfferView?

    enum CodingKeys: String, CodingKey { case special, finance }

    public init(special: SpecialOfferView? = nil, finance: FinanceOfferView? = nil) {
        self.special = special
        self.finance = finance
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        special = c.maybe(.special)
        let f: FinanceOfferView? = c.maybe(.finance)
        // the three figures and the note under them, or nothing
        finance = f.flatMap { $0.figures.count == 3 && !$0.note.isEmpty ? $0 : nil }
    }
}
