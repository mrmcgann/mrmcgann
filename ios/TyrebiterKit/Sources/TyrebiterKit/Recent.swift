import Foundation

/// Recently viewed (migration 122; src/lib/recentWords.ts), the way the reference site keeps them in its account pages: the listings a
/// member looked at while logged in, newest first, the same on the website and in this app (GET and POST
/// /api/recently-viewed), with the reference site's switch, "Remember my recent listings", that forgets them all when it's off.
/// Never their own listings.
public struct RecentlyViewed: Decodable, Sendable, Equatable {
    /// the reference site's switch: off, nothing's kept.
    public var remember: Bool
    /// The switch for Listings you might like (migration 134), which are made from them: off, none are worked out.
    public var suggest: Bool
    /// Whether they come by email each week too (migration 135): off until the member turns it on.
    public var suggestEmail: Bool
    /// "Show me ads based on what I look at" (migration 149): on until they turn it off.
    public var ads: Bool
    /// How many are kept (the newest), and for how many days.
    public var max: Int
    public var days: Int
    /// The listings, newest look first, as cards (closed ones too, as their cards say).
    public var items: [CardLot]

    enum CodingKeys: String, CodingKey { case remember, suggest, suggestEmail = "suggest_email", ads, max, days, items }

    public init(remember: Bool, suggest: Bool = true, suggestEmail: Bool = false, ads: Bool = true, max: Int, days: Int, items: [CardLot]) {
        self.remember = remember
        self.suggest = suggest
        self.suggestEmail = suggestEmail
        self.ads = ads
        self.max = max
        self.days = days
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        remember = c.or(.remember, true)
        suggest = c.or(.suggest, true)
        suggestEmail = c.or(.suggestEmail, false)
        ads = c.or(.ads, true)
        max = c.or(.max, 50)
        days = c.or(.days, 90)
        items = c.or(.items, [])
    }
}

/// Recently viewed's words (shared.json's words.recent = RECENT_LIMITS, RECENT_PAGE and LOOK_AGAIN): the screen's, and
/// Discover's Look again.
public struct RecentWords: Decodable, Sendable, Hashable {
    public var limits: Limits
    /// The screen's words: its title and lede, the switch, clearing them all and what's asked first, by key.
    public var page: [String: String]
    /// Look again's heading ("title") and its link to the rest ("all").
    public var lookAgain: [String: String]

    /// What's kept (the newest `max`, for `days`), and how many Discover's Look again shows.
    public struct Limits: Decodable, Sendable, Hashable {
        public var max: Int
        public var days: Int
        public var home: Int
    }

    /// One of the screen's words ("clearAsk").
    public func word(_ key: String) -> String { page[key] ?? "" }

    /// "We keep the last 50 you looked at, for 90 days." (recentKeepLine)
    public func keepLine(max: Int, days: Int) -> String { Words.fill(page["keep"] ?? "", ["max": "\(max)", "days": "\(days)"]) }

    /// "12 listings", "1 listing" (recentCountLine)
    public func countLine(_ n: Int) -> String { n == 1 ? page["countOne"] ?? "" : Words.fill(page["count"] ?? "", ["n": "\(n)"]) }
}

extension TyrebiterAPI {
    /// What's kept for the member, newest first; `open` only those still for sale (Discover's Look again), at most `limit`.
    public func recentlyViewed(open: Bool = false, limit: Int? = nil) async throws -> RecentlyViewed {
        var q: [String] = []
        if open { q.append("open=1") }
        if let limit { q.append("limit=\(limit)") }
        return try decode(RecentlyViewed.self, try await call("GET", "/api/recently-viewed" + (q.isEmpty ? "" : "?" + q.joined(separator: "&"))))
    }

    /// Every one of them cleared: what's kept now (nothing).
    public func clearRecentlyViewed() async throws -> RecentlyViewed {
        try decode(RecentlyViewed.self, try await call("POST", "/api/recently-viewed", body: ["op": "clear"]))
    }

    /// the reference site's switch: off forgets them all at once and keeps no more until it's on again.
    public func rememberViewed(_ on: Bool) async throws -> RecentlyViewed {
        try decode(RecentlyViewed.self, try await call("POST", "/api/recently-viewed", body: ["op": "remember", "on": .bool(on)]))
    }

    /// Listings you might like's switch (migration 134): either way at once, and what's kept stays as it is.
    public func suggestListings(_ on: Bool) async throws -> RecentlyViewed {
        try decode(RecentlyViewed.self, try await call("POST", "/api/recently-viewed", body: ["op": "suggest", "on": .bool(on)]))
    }

    /// Getting them by email each week (migration 135): the alert settings' 'suggestions' row, turned on or off from here
    /// (the API records that it was said in the iPhone app).
    public func suggestEmails(_ on: Bool) async throws -> RecentlyViewed {
        try decode(RecentlyViewed.self, try await call("POST", "/api/recently-viewed", body: ["op": "suggest-email", "on": .bool(on)]))
    }

    /// "Show me ads based on what I look at" (migration 149): off, no business's Deal Booster is shown to them for where
    /// they live or what they looked at.
    public func adsPersonal(_ on: Bool) async throws -> RecentlyViewed {
        try decode(RecentlyViewed.self, try await call("POST", "/api/recently-viewed", body: ["op": "ads", "on": .bool(on)]))
    }
}
