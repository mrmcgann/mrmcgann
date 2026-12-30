import Foundation

/// A place to search near (migration 123; src/lib/places.ts): a suburb as the suggestions give it ("Toowoomba, QLD
/// 4350", what a search near it sends as `near`), or a postcode in full on its own (no name, label "4350").
public struct Place: Decodable, Sendable, Hashable, Identifiable {
    public var name: String?
    public var state: String
    public var postcode: String
    public var label: String
    public var id: String { label }

    public init(name: String?, state: String, postcode: String, label: String) {
        self.name = name
        self.state = state
        self.postcode = postcode
        self.label = label
    }
}

/// Near a suburb or postcode, in the filter sheet's Location (shared.json words.search.near, from src/lib/places.ts):
/// the distances, the one used when none is chosen (eBay's 50 km), the order "Nearest first" is, and the words, each
/// line with its blank ({pc}, {km}, {near}). The lines are the website's, held by app.json's nearLine, placeLine and
/// distanceLine cases. Pick-up near me's words are `me` (NEAR_ME, migration 125).
public struct NearWords: Decodable, Sendable, Hashable {
    public var within: [FilterOption]
    public var defaultWithin: String
    public var sort: String
    public var words: [String: String]
    /// Pick-up near me's ("button" -> "Pick-up near me", "off", "failed", "none"…).
    public var me: [String: String]

    enum CodingKeys: String, CodingKey { case within, defaultWithin = "default", sort, words, me }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw: [[String]] = c.or(.within, [])
        within = raw.compactMap { $0.count == 2 ? FilterOption(value: $0[0], label: $0[1]) : nil }
        defaultWithin = c.or(.defaultWithin, "50")
        sort = c.or(.sort, "near")
        words = c.or(.words, [:])
        me = c.or(.me, [:])
    }

    /// One of its words ("placeholder" -> "Suburb or postcode").
    public subscript(_ key: String) -> String { words[key] ?? "" }

    /// One of Pick-up near me's words ("finding" -> "Finding where you are…").
    public func me(_ key: String) -> String { me[key] ?? "" }

    /// nearMeRound(): a coordinate as it's sent, two decimal places (about a kilometre), halves away from zero; the
    /// multiplication's the website's, so the cases in app.json come out the same.
    public static func round(_ x: Double) -> Double {
        guard x.isFinite else { return .nan }
        let r = (abs(x) * 100).rounded() / 100
        return x < 0 ? -r : r
    }

    /// nearWithin(): the distance chosen, or the one used when none is.
    public func within(_ w: String?) -> String { within.contains { $0.value == w } ? (w ?? defaultWithin) : defaultWithin }

    /// nearLine(): "Within 50 km of Toowoomba, QLD 4350".
    public func line(_ near: String, within w: String?) -> String { Words.fill(self["line"], ["km": within(w), "near": near]) }

    /// placeLine(): what a suggestion says, the suburb as it's written or "Postcode 4350".
    public func line(_ p: Place) -> String { p.name != nil ? p.label : Words.fill(self["postcode"], ["pc": p.postcode]) }

    /// distanceLine(): how far a listing is on its card, "12 km away" or "Under 1 km away"; nothing without a distance.
    public func distance(_ km: Double?) -> String {
        guard let km, km.isFinite, km >= 0 else { return "" }
        return km < 1 ? self["under"] : Words.fill(self["away"], ["km": Words.grouped(Int64((km + 0.5).rounded(.down)))])
    }
}

extension TyrebiterAPI {
    /// The suburbs and postcodes to pick as someone types (GET /api/places: a postcode typed in full first, as itself).
    public func places(_ typed: String) async throws -> [Place] {
        try JSONDecoder().decode([Place].self, from: try await get("/api/places?q=\(Self.enc(String(typed.prefix(80))))", once: true))
    }

    /// Pick-up near me (POST /api/places/nearest, migration 125): the suburb nearest where the phone is, the point rounded
    /// to about a kilometre first and sent with no sign-in, so nobody's name is on it; the API's words when there isn't one
    /// (a phone overseas) or it can't be read. Sent just the once, as we tell people it is.
    public func nearestPlace(lat: Double, lng: Double) async throws -> Place {
        let (data, status) = try await raw("POST", "/api/places/nearest",
                                           body: ["lat": .number(NearWords.round(lat)), "lng": .number(NearWords.round(lng))], token: nil, once: true)
        guard (200..<300).contains(status) else { throw APIFailure.from(data, status: status) }
        return try decode(Place.self, data)
    }
}
