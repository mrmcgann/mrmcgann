import Foundation
import Testing
@testable import TyrebiterKit

/// Listings you might like (migration 134), the way the reference site's home page has "Recommended for You": the API's answer as
/// it's saved, the words the website has, the calls, and the switch on Recently viewed.
struct SuggestTests {
    static let site = URL(string: "https://tyrebiter.com.au")!

    @Test func theAPIsAnswerReadsAsCardsTheMostAlikeFirst() throws {
        let found = try JSONDecoder().decode(Suggestions.self, from: try Fixture.api("suggestions.json"))
        #expect(found.on)
        #expect(found.items.map(\.title) == ["2006 Holden Commodore VE Omega", "2012 Mazda2 Neo", "2015 Hyundai i30 Active", "2017 Ford Ranger XLT 3.2"])
        #expect(found.items.allSatisfy { $0.status == "live" })
        // off, or saying little, still reads
        let off = try JSONDecoder().decode(Suggestions.self, from: Data(#"{"on":false,"items":[]}"#.utf8))
        #expect(!off.on && off.items.isEmpty)
        #expect(try JSONDecoder().decode(Suggestions.self, from: Data("{}".utf8)).on)
        // Recently viewed carries the switch
        let kept = try JSONDecoder().decode(RecentlyViewed.self, from: try Fixture.api("recently-viewed.json"))
        #expect(kept.suggest)
        #expect(!(try JSONDecoder().decode(RecentlyViewed.self, from: Data(#"{"remember":true,"suggest":false,"items":[]}"#.utf8))).suggest)
        // and whether they come by email each week (migration 135): off until they turn it on
        #expect(!kept.suggestEmail)
        #expect(try JSONDecoder().decode(RecentlyViewed.self, from: Data(#"{"remember":true,"suggest_email":true,"items":[]}"#.utf8)).suggestEmail)
    }

    @Test func theWordsAreTheWebsites() throws {
        let w = try #require(try Fixture.shared().words.suggest)
        #expect(w.limits.home == 8 && w.limits.similar == 8 && w.limits.max == 24 && w.limits.seeds == 12)
        #expect(w.row["title"] == "Listings you might like" && w.row["about"] == "About these")
        #expect(w.row["lede"]?.contains("saved searches") == true)
        #expect(w.switch["title"] == "Suggest listings I might like")
        #expect(w.switch["hint"]?.contains("nobody can pay to be in them") == true)
        #expect(w.switch["off"]?.isEmpty == false)
        #expect(w.switch["email"] == "Email me new ones each week")
        #expect(w.switch["emailHint"]?.contains("Saturday") == true)
        // by email they're off until chosen, as the newsletter is (the alert settings' row, email only)
        #expect(!Words.alertOn(nil, kind: "suggestions", channel: "email", marketplace: true))
        #expect(Words.alertOn(["suggestions": ["email": true]], kind: "suggestions", channel: "email", marketplace: true))
        let alerts = try #require(try Fixture.shared().words.alerts)
        #expect(alerts.emailOnly.contains("suggestions") && alerts.rows.contains { $0.value == "suggestions" })
    }

    @Test func theCalls() async throws {
        let answer = #"{"on":true,"items":[]}"#
        let kept = #"{"remember":true,"suggest":false,"max":50,"days":90,"items":[]}"#
        let fake = FakeAPI { r in
            if r.token != "a1" { return (401, #"{"error":"Log in to see listings you might like."}"#) }
            return r.path.hasPrefix("/api/suggestions") ? (200, answer) : (200, kept)
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        #expect(try await api.suggestions().on)
        _ = try await api.suggestions(limit: 4)
        #expect(!(try await api.suggestListings(false)).suggest)
        _ = try await api.suggestEmails(true)
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/suggestions?limit=8", "/api/suggestions?limit=4", "/api/recently-viewed", "/api/recently-viewed"])
        #expect(sent[0].method == "GET")
        #expect(sent[2].method == "POST" && sent[2].json?["op"] == "suggest" && sent[2].json?["on"] == .bool(false))
        #expect(sent[3].method == "POST" && sent[3].json?["op"] == "suggest-email" && sent[3].json?["on"] == .bool(true))
    }
}
