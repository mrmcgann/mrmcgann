import Foundation

/// A saved search: its name (from its filters), the filters as the website's own query, and how many listings are new on
/// it since the member last opened it (migration 153; register section 102), as the reference site's app counts them.
public struct SavedSearch: Decodable, Sendable, Identifiable, Hashable {
    public var id: String
    public var label: String
    public var query: [String: JSON]
    public var createdAt: String?
    /// How many live listings match that went live since they last opened it; nil when they couldn't be counted just now.
    public var newCount: Int?

    enum CodingKeys: String, CodingKey { case id, label, query, createdAt = "created_at", newCount = "new_count" }

    public init(id: String, label: String, query: [String: JSON] = [:], createdAt: String? = nil, newCount: Int? = nil) {
        self.id = id; self.label = label; self.query = query; self.createdAt = createdAt; self.newCount = newCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        label = c.or(.label, "")
        query = c.or(.query, [:])
        createdAt = c.maybe(.createdAt)
        newCount = c.maybe(.newCount)
    }

    /// The search as a link's query ("cat=cars&make=Toyota&max=30000"), its filters in order.
    public var queryString: String {
        query.keys.sorted().compactMap { k -> String? in
            guard let v = query[k], !v.isNull else { return nil }
            let s = v.jsString
            return s.isEmpty ? nil : "\(k)=\(TyrebiterAPI.enc(s))"
        }.joined(separator: "&")
    }

    /// What opens it (savedParams() in src/lib/savedSearches.ts): its filters, newest first while something's new, and which
    /// saved search it is (never sent with the search itself).
    public var openQuery: String {
        [queryString, (newCount ?? 0) > 0 ? "sort=newest" : "", "saved=\(id)"].filter { !$0.isEmpty }.joined(separator: "&")
    }

    /// The saved search a query opens ("…&saved=<id>"), when it's written as ours are.
    public static func id(in query: String) -> String? {
        SearchQuery.read(query, keys: ["saved"])["saved"].flatMap { UUID(uuidString: $0) }?.uuidString.lowercased()
    }

    /// Whether a listing went live after they last looked (isNew()): marked "New listing" in its results.
    public static func isNew(_ published: String?, since: String?) -> Bool {
        guard let at = Words.instant(published), let from = Words.instant(since) else { return false }
        return at > from
    }
}

/// The member opened one of their saved searches (POST /api/saved-searches/{id}/seen): when they looked before, and how
/// many listings are new since. Opened again within half an hour, it's the same visit.
public struct SavedSeen: Decodable, Sendable, Hashable {
    public var id: String
    public var since: String?
    public var newCount: Int?

    enum CodingKeys: String, CodingKey { case id, since, newCount = "new_count" }

    public init(id: String, since: String?, newCount: Int?) { self.id = id; self.since = since; self.newCount = newCount }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.or(.id, "")
        since = c.maybe(.since)
        newCount = c.maybe(.newCount)
    }
}

/// Their words (shared.json's words.saved = SAVED_SEARCH_LIMITS and SAVED_SEARCHES): Discover's row, the count beside each
/// and its results' line, held to the website's by app.json's cases.
public struct SavedWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    public var words: [String: String]

    /// The most a count shows ("99+"), and how many Discover shows.
    public struct Limits: Decodable, Sendable, Hashable {
        public var most: Int
        public var home: Int
    }

    public subscript(_ key: String) -> String { words[key] ?? "" }

    private func said(_ n: Int) -> String { n > limits.most ? "\(limits.most)+" : "\(n)" }

    /// "3 new", "99+ new"; nil when nothing is, or it couldn't be counted just now. (newCount)
    public func count(_ n: Int?) -> String? {
        guard let n, n > 0 else { return nil }
        return Words.fill(self["count"], ["count": said(n)])
    }

    /// "3 new listings since you last looked.", "Nothing new since you last looked."; nil when it couldn't be counted. (newLine)
    public func line(_ n: Int?) -> String? {
        guard let n else { return nil }
        if n <= 0 { return self["none"] }
        return n == 1 ? self["one"] : Words.fill(self["some"], ["count": said(n)])
    }

    /// The ones Discover shows: those with something new first, each lot in the order they're given. (savedFirst)
    public func first(_ list: [SavedSearch]) -> [SavedSearch] {
        let some = list.filter { ($0.newCount ?? 0) > 0 }
        return Array((some + list.filter { ($0.newCount ?? 0) <= 0 }).prefix(limits.home))
    }
}

extension TyrebiterAPI {
    /// Their saved searches, the newest saved first, each with how many listings are new since they last opened it.
    public func savedSearches() async throws -> [SavedSearch] {
        struct Answer: Decodable { let items: [SavedSearch] }
        return try decode(Answer.self, try await call("GET", "/api/saved-searches")).items
    }

    /// They opened one, and its results are on screen.
    public func savedSearchSeen(_ id: String) async throws -> SavedSeen {
        try decode(SavedSeen.self, try await call("POST", "/api/saved-searches/\(TyrebiterAPI.enc(id))/seen", body: [:], once: true))
    }
}
