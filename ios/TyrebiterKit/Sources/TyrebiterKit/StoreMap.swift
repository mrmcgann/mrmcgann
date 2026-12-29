import Foundation

/// Where a business is (migration 166; src/lib/storeMap.ts, register section 120), as its store's page and each of its
/// listings carry it: its pin, to about a metre, and our own pictures of the map around it, the closest first (none while
/// there's no map to draw from: its address and directions still show). The pictures are our API's, so nobody's told who's
/// looking.
public struct StoreMap: Decodable, Sendable, Hashable {
    /// One picture in both of the app's looks, the pin in its exact middle: a path on the site.
    public struct Step: Decodable, Sendable, Hashable {
        public var light: String
        public var dark: String

        enum CodingKeys: String, CodingKey { case light, dark }

        public init(light: String, dark: String) { self.light = light; self.dark = dark }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            light = c.or(.light, "")
            dark = c.or(.dark, "")
        }

        /// The one for the look the phone's in.
        public func picture(dark night: Bool) -> String { night && !dark.isEmpty ? dark : light }
    }

    public var lat: Double
    public var lng: Double
    public var steps: [Step]

    enum CodingKeys: String, CodingKey { case lat, lng, steps }

    public init(lat: Double, lng: Double, steps: [Step] = []) { self.lat = lat; self.lng = lng; self.steps = steps }

    /// Without both, it isn't a place: nothing's read, and nothing's shown.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lat = try c.decode(Double.self, forKey: .lat)
        lng = try c.decode(Double.self, forKey: .lng)
        steps = c.or(.steps, [])
    }

    /// The pin in words, as every maps app reads it: "-27.74212,153.22877" (pinText()).
    public var pin: String { String(format: "%.5f,%.5f", locale: Locale(identifier: "en_US_POSIX"), lat, lng) }
}

/// A business's pin with the address it's for, as one of its listings carries it (store_pin()).
public struct StorePin: Decodable, Sendable, Hashable {
    public var street: String?
    public var suburb: String?
    public var state: String?
    public var postcode: String?

    enum CodingKeys: String, CodingKey { case street, suburb, state, postcode }

    public init(street: String? = nil, suburb: String? = nil, state: String? = nil, postcode: String? = nil) {
        self.street = street; self.suburb = suburb; self.state = state; self.postcode = postcode
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        street = c.maybe(.street)
        suburb = c.maybe(.suburb)
        state = c.maybe(.state)
        postcode = c.maybe(.postcode)
    }

    /// "28 Example Road, Wacol QLD 4076"
    public var address: String { StoreLines.address(street: street, suburb: suburb, state: state, postcode: postcode) }
}

/// The map's words (shared.json "words.map", from src/lib/storeMap.ts' MAP_WORDS), which step it opens on, and a picture's
/// size in points.
public struct MapWords: Decodable, Sendable, Hashable {
    public var words: [String: String]
    /// What each step shows, for anyone who can't see the map change.
    public var steps: [String]
    public var start: Int
    public var width: Double
    public var height: Double

    enum CodingKeys: String, CodingKey { case words, steps, start, width, height }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = c.or(.words, [:])
        steps = c.or(.steps, [])
        start = c.or(.start, 1)
        width = c.or(.width, 720)
        height = c.or(.height, 400)
    }

    public subscript(_ key: String) -> String { words[key] ?? "" }

    /// "Map with a pin on Westside Trucks"
    public func alt(_ name: String) -> String { Words.fill(self["alt"], ["name": name]) }

    /// What a business's map says about a listing kept somewhere else (elsewhereLine()): a different suburb or state, or
    /// nothing.
    public func elsewhere(suburb: String?, state: String?, pin: StorePin?) -> String {
        func tidy(_ v: String?) -> String { (v ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let s = tidy(suburb), st = tidy(state)
        if s.isEmpty || st.isEmpty { return "" }
        if s.lowercased() == tidy(pin?.suburb).lowercased(), st.uppercased() == tidy(pin?.state).uppercased() { return "" }
        return Words.fill(self["elsewhere"], ["where": "\(s), \(st)"])
    }
}
