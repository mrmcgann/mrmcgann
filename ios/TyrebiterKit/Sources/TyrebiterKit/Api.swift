import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum APIError: Error, Equatable, Sendable {
    /// The listing (or page) isn't there: taken down, or never was.
    case notFound
    case http(Int)
}

/// How the app reaches the API: the network in the app, saved answers in the tests.
public protocol Transport: Sendable {
    func get(_ url: URL, token: String?) async throws -> (Data, Int)
}

public struct URLSessionTransport: Transport {
    public init() {}

    public func get(_ url: URL, token: String?) async throws -> (Data, Int) {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return try await withCheckedThrowingContinuation { done in
            URLSession.shared.dataTask(with: request) { data, response, error in
                if let error { done.resume(throwing: error); return }
                done.resume(returning: (data ?? Data(), (response as? HTTPURLResponse)?.statusCode ?? 0))
            }.resume()
        }
    }
}

/// The Tyrebiter API: one contract for the website, this app and the Android app. Public reads are cached at the edge
/// (Fastly) for a few seconds; a member's own calls send their token.
public struct TyrebiterAPI: Sendable {
    public let site: URL
    let transport: any Transport

    public init(site: URL, transport: any Transport = URLSessionTransport()) {
        self.site = site
        self.transport = transport
    }

    func get(_ path: String) async throws -> Data {
        guard let url = URL(string: site.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else { throw APIError.http(0) }
        let (data, status) = try await transport.get(url, token: nil)
        if status == 404 { throw APIError.notFound }
        guard (200..<300).contains(status) else { throw APIError.http(status) }
        return data
    }

    public func home() async throws -> Home { try Self.parseHome(try await get("/api/home")) }

    /// One page of results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending").
    public func search(_ query: String, page: Int = 1) async throws -> SearchPage {
        let q = query.trimmingCharacters(in: CharacterSet(charactersIn: "?&"))
        return try JSONDecoder().decode(SearchPage.self, from: try await get("/api/lots/search?\(q.isEmpty ? "" : q + "&")page=\(page)"))
    }

    public func lot(_ id: Int64) async throws -> Listing { try Self.parseListing(try await get("/api/lots/\(id)")) }

    public static func parseHome(_ data: Data) throws -> Home { try JSONDecoder().decode(Home.self, from: data) }

    /// The listing object carries the page's facts as well as the card's: read both from the same JSON.
    public static func parseListing(_ data: Data) throws -> Listing {
        struct Bundle: Decodable {
            var lot: CardLot
            var photos: [Photo]?
            var seller: SellerCard?
            var similar: [CardLot]?
            var watchers: Int?
        }
        struct Facts: Decodable { var lot: ListingFacts }
        let b = try JSONDecoder().decode(Bundle.self, from: data)
        let f = try JSONDecoder().decode(Facts.self, from: data)
        return Listing(lot: b.lot, facts: f.lot, photos: b.photos ?? [], seller: b.seller, similar: b.similar ?? [], watchers: b.watchers ?? 0)
    }

    /// A query parameter, encoded the way the website's links are ("hilux under 30k" -> "hilux+under+30k").
    public static func enc(_ s: String) -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._* ")
        return (s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s).replacingOccurrences(of: " ", with: "+")
    }
}
