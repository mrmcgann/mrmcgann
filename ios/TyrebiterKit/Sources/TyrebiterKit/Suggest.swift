import Foundation

/// Listings you might like (migration 134; src/lib/suggestWords.ts), the way the reference site's home page has "Recommended for
/// You": live listings like the ones the member looked at, watched and bid on, and their saved searches asked for, worked
/// out by the API for them alone (GET /api/suggestions), never one they've looked at, watch or are selling, and never paid
/// for. Their switch is on Recently viewed (RecentlyViewed.suggest, suggestListings(_:)).
public struct Suggestions: Decodable, Sendable, Equatable {
    /// The member's switch: off, none are worked out.
    public var on: Bool
    /// The listings, the most alike first, as cards.
    public var items: [CardLot]

    enum CodingKeys: String, CodingKey { case on, items }

    public init(on: Bool, items: [CardLot]) {
        self.on = on
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        on = c.or(.on, true)
        items = c.or(.items, [])
    }
}

/// Listings you might like's words (shared.json's words.suggest = SUGGEST_LIMITS, SUGGESTIONS and SUGGEST_SWITCH):
/// Discover's row and the switch on Recently viewed.
public struct SuggestWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// The row's heading ("title"), what they're picked from ("lede") and the way to the switch ("about").
    public var row: [String: String]
    /// The switch's name ("title"), what it does ("hint") and what's said while it's off ("off").
    public var `switch`: [String: String]

    /// How many Discover asks for, how many similar listings a listing carries, the most there can be, and how many of a
    /// member's interests are looked at.
    public struct Limits: Decodable, Sendable, Hashable {
        public var home: Int
        public var similar: Int
        public var max: Int
        public var seeds: Int
    }
}

extension TyrebiterAPI {
    /// The member's, the most alike first (at most `limit`, 24 at most): nothing while their switch is off.
    public func suggestions(limit: Int = 8) async throws -> Suggestions {
        try decode(Suggestions.self, try await call("GET", "/api/suggestions?limit=\(limit)"))
    }
}
