import Foundation

/// Search by photo (register section 82; src/lib/photoSearch.ts), the way the reference site's app's search by photo works: the
/// app redraws the photo as a JPEG (where and when it was taken stays on the phone; the API takes anything left off too),
/// sends it once to POST /api/lots/search/photo, and opens the search it became; the API reads it with Claude and keeps
/// nothing. The words are the website's (shared.json's words.photo).
public struct PhotoWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// The sheet's and the results' words, by key ("title", "take", "choose", "privacy", "from", "notQuite").
    public var words: [String: String]
    /// What the API says when it doesn't work, by key ("notFound", "failed", "notImage").
    public var said: [String: String]

    /// The longest side a photo is redrawn to before it's sent.
    public struct Limits: Decodable, Sendable, Hashable {
        public var side: Int
        public var upload: Int

        public init(side: Int = 1568, upload: Int = 8_000_000) {
            self.side = side
            self.upload = upload
        }
    }

    public init(limits: Limits = Limits(), words: [String: String] = [:], said: [String: String] = [:]) {
        self.limits = limits
        self.words = words
        self.said = said
    }

    public subscript(key: String) -> String { words[key] ?? "" }
}

/// What the API answers: the search the photo became (its filters, its address on the website, its words and heading),
/// how many it finds, and the line when it had to be wider to find anything.
public struct PhotoFound: Decodable, Sendable, Equatable {
    public var f: [String: String]
    public var href: String
    public var parts: [String]
    public var heading: String
    public var total: Int
    public var widened: String?

    enum CodingKeys: String, CodingKey { case f, href, parts, heading, total, widened }

    public init(f: [String: String], href: String, parts: [String], heading: String, total: Int, widened: String? = nil) {
        self.f = f
        self.href = href
        self.parts = parts
        self.heading = heading
        self.total = total
        self.widened = widened
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        f = c.or(.f, [:])
        href = c.or(.href, "/auctions")
        parts = c.or(.parts, [])
        heading = c.or(.heading, "")
        total = c.or(.total, 0)
        widened = (c.maybe(.widened) as String?).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// The search's own query, as the results screen takes it ("cat=cars&make=Toyota&model=HiLux": the website's order).
    public var query: String {
        guard let q = href.firstIndex(of: "?") else { return "" }
        return String(href[href.index(after: q)...])
    }

    /// The results' line: "Toyota HiLux, Ute".
    public var line: String { parts.joined(separator: ", ") }
}

extension TyrebiterAPI {
    /// Searches with a photo (a JPEG the app has redrawn): the search it became, or what went wrong in the API's words.
    public func photoSearch(jpeg: Data) async throws -> PhotoFound {
        let boundary = "tyrebiter-\(UUID().uuidString)"
        var body = Data()
        func line(_ s: String) { body.append(Data(s.utf8)) }
        line("--\(boundary)\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n")
        body.append(jpeg)
        line("\r\n--\(boundary)--\r\n")
        let data = try await call("POST", "/api/lots/search/photo", data: body, contentType: "multipart/form-data; boundary=\(boundary)")
        return try decode(PhotoFound.self, data)
    }
}
