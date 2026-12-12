import Foundation

/// One of the categories on Discover, in Trade Me Motors' order (Resources/shared.json, exported from the shared rules).
public struct Category: Decodable, Sendable, Hashable, Identifiable {
    public var key: String
    public var label: String
    public var short: String
    public var backdrop: String
    public var silhouette: String
    /// Car parts and stereos: listed free, sold with a success fee, described by condition and kind.
    public var parts: Bool
    public var kinds: [String: String]
    public var id: String { key }

    enum CodingKeys: String, CodingKey { case key, label, short, backdrop, silhouette, parts, kinds }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        short = try c.decode(String.self, forKey: .short)
        backdrop = try c.decode(String.self, forKey: .backdrop)
        silhouette = try c.decode(String.self, forKey: .silhouette)
        parts = try c.decodeIfPresent(Bool.self, forKey: .parts) ?? false
        kinds = try c.decodeIfPresent([String: String].self, forKey: .kinds) ?? [:]
    }
}

/// A state's clock, and the name we give it ("Perth time").
public struct Zone: Decodable, Sendable, Hashable {
    public var tz: String
    public var name: String

    public init(tz: String, name: String) { self.tz = tz; self.name = name }
}

public struct SharedWords: Decodable, Sendable, Hashable {
    public var pickup: [String: String]
    public var pay: [String: String]
    public var authFree: String
    public var featured: String

    enum CodingKeys: String, CodingKey { case pickup, pay, authFree, featured }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pickup = try c.decodeIfPresent([String: String].self, forKey: .pickup) ?? [:]
        pay = try c.decodeIfPresent([String: String].self, forKey: .pay) ?? [:]
        authFree = try c.decodeIfPresent(String.self, forKey: .authFree) ?? ""
        featured = try c.decodeIfPresent(String.self, forKey: .featured) ?? "Featured"
    }
}

/// What the app shares with the website (exported from src/lib by api/tools/export-shared.mjs): categories, clocks, words.
public struct Shared: Decodable, Sendable {
    public var categories: [Category]
    public var zones: [String: Zone]
    public var words: SharedWords

    public static func load(_ data: Data) throws -> Shared { try JSONDecoder().decode(Shared.self, from: data) }

    public func category(_ key: String?) -> Category? { categories.first { $0.key == key } }

    /// A kind's label ("ute" -> "Ute"), as the website's kindLabel(): the category's own kinds, else the kind as it is.
    public func kindLabel(_ category: String?, _ kind: String?) -> String? {
        guard let kind, !kind.isEmpty else { return nil }
        if let cat = self.category(category) { return cat.kinds[kind] ?? kind }
        for cat in categories { if let label = cat.kinds[kind] { return label } }
        return kind
    }

    /// A state's clock: Queensland's when the state is unknown.
    public func zone(_ state: String?) -> Zone {
        zones[state?.uppercased() ?? ""] ?? zones["QLD"] ?? Zone(tz: "Australia/Brisbane", name: "Brisbane")
    }
}
