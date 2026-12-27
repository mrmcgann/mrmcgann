import Foundation
import Testing
@testable import TyrebiterKit

/// Recently viewed (migration 122), the way the reference site keeps them: the API's answer as it's saved, the words the website
/// has, the calls, the website's link, and a look counted as the member (a pass that's run out refreshed first), so it's
/// kept for them.
struct RecentTests {
    static let site = URL(string: "https://tyrebiter.com.au")!

    @Test func theAPIsAnswerReadsAsCardsNewestFirst() throws {
        let kept = try JSONDecoder().decode(RecentlyViewed.self, from: try Fixture.api("recently-viewed.json"))
        #expect(kept.remember && kept.max == 50 && kept.days == 90)
        #expect(kept.items.map(\.title) == ["2009 Toyota Corolla Ascent", "2016 Jayco Starcraft Pop-top", "2019 Quintrex 420 Hornet"])
        #expect(kept.items.allSatisfy { $0.status == "live" })
        // an answer with nothing kept, or that says little, still reads
        let off = try JSONDecoder().decode(RecentlyViewed.self, from: Data(#"{"remember":false,"items":[]}"#.utf8))
        #expect(!off.remember && off.items.isEmpty && off.max == 50 && off.days == 90)
    }

    @Test func theWordsAreTheWebsites() throws {
        let w = try #require(try Fixture.shared().words.recent)
        #expect(w.limits.max == 50 && w.limits.days == 90 && w.limits.home == 4)
        #expect(w.word("title") == "Recently viewed" && w.lookAgain["title"] == "Look again")
        #expect(w.word("remember") == "Remember the listings I look at")
        #expect(w.keepLine(max: 50, days: 90) == "We keep the last 50 you looked at, for 90 days.")
        #expect(w.countLine(1) == "1 listing" && w.countLine(12) == "12 listings")
        #expect(w.word("offAsk").contains("can't undo") && w.word("clearAsk").contains("can't undo"))
    }

    @Test func theCallsAndTheWebsitesLink() async throws {
        let answer = #"{"remember":true,"max":50,"days":90,"items":[]}"#
        let fake = FakeAPI { r in r.token == "a1" ? (200, answer) : (401, #"{"error":"Log in to see the listings you've looked at."}"#) }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        _ = try await api.recentlyViewed()
        _ = try await api.recentlyViewed(open: true, limit: 4)
        _ = try await api.clearRecentlyViewed()
        _ = try await api.rememberViewed(false)
        // migration 149: the switch for ads based on what they look at
        let read = try await api.adsPersonal(false)
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/recently-viewed", "/api/recently-viewed?open=1&limit=4", "/api/recently-viewed", "/api/recently-viewed", "/api/recently-viewed"])
        #expect(sent[2].method == "POST" && sent[2].json?["op"] == "clear")
        #expect(sent[3].json?["op"] == "remember" && sent[3].json?["on"] == .bool(false))
        #expect(sent[4].json?["op"] == "ads" && sent[4].json?["on"] == .bool(false) && read.ads)
        #expect(try JSONDecoder().decode(RecentlyViewed.self, from: Data(#"{"remember":true,"ads":false,"max":50,"days":90,"items":[]}"#.utf8)).ads == false)
        #expect(Route.fromLink("/account/recently-viewed") == .recentlyViewed)
        #expect(Route.recentlyViewed.home == .account)
    }

    @Test func aLookIsCountedAsTheMemberWithAFreshPass() async throws {
        let session = #"{"session":{"access_token":"a2","refresh_token":"r2","expires_at":1766043600}}"#
        let fake = FakeAPI { r in r.path == "/api/auth/refresh" ? (200, session) : (204, "") }
        let now = Date(timeIntervalSince1970: 1_766_040_000)
        // a pass with an hour to go: sent as it is
        let fresh = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1", expiresAt: 1_766_043_600))))
        await fresh.countView(10432, now: now)
        // one that's run out: refreshed first, then sent with the new one
        let stale = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1", expiresAt: 1_766_039_990))))
        await stale.countView(10432, now: now)
        // nobody logged in: counted all the same, as nobody
        let nobody = TyrebiterAPI(site: Self.site, transport: fake)
        await nobody.countView(10432, now: now)
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/lots/10432/view", "/api/auth/refresh", "/api/lots/10432/view", "/api/lots/10432/view"])
        #expect(sent.map(\.token) == ["a1", nil, "a2", nil])
        #expect(await stale.auth.access == "a2")
    }
}
