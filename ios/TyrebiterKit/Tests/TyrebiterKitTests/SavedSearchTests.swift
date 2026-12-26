import Foundation
import Testing
@testable import TyrebiterKit

/// Saved searches that say how many listings are new (migration 153; register section 102): the API's answers as they're
/// saved, the counts, lines and order the website has (tests/fixtures/words/app.json's savedCounts, savedNew, savedFirst
/// and savedParams cases), what opens one, and the calls. The Android app's SavedSearchTest reads the same.
struct SavedSearchTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func each(_ j: JSON?) -> [JSON] { if case let .array(a)? = j { a } else { [] } }
    static func pairs(_ j: JSON?) -> [String: String] { if case let .object(o)? = j { o.compactMapValues(\.string) } else { [:] } }

    @Test func theCountsAndLinesAreTheWebsites() throws {
        let w = try #require(try Fixture.shared().words.saved)
        #expect(w.limits.most == 99 && w.limits.home == 6)
        #expect(Self.list("savedCounts").count == 8)
        for c in Self.list("savedCounts") {
            let n = c["n"]?.number.map(Int.init)
            #expect(w.count(n) == c["count"]?.string, "\(c)")
            #expect(w.line(n) == c["line"]?.string, "\(c)")
        }
        // the listing's new, never what's for sale
        #expect(w["tag"] == "New listing" && w["title"] == "Your saved searches" && w["results"] == "Your saved search.")
    }

    @Test func whatsNewIsWhatWentLiveSinceTheyLooked() throws {
        #expect(Self.list("savedNew").count == 8)
        for c in Self.list("savedNew") {
            #expect(SavedSearch.isNew(c["published"]?.string, since: c["since"]?.string) == c["out"]?.bool, "\(c)")
        }
    }

    @Test func thoseWithSomethingNewComeFirst() throws {
        let w = try #require(try Fixture.shared().words.saved)
        #expect(Self.list("savedFirst").count == 6)
        for c in Self.list("savedFirst") {
            let list = Self.each(c["counts"]).enumerated().map { SavedSearch(id: "\($0.offset)", label: "", newCount: $0.element.number.map(Int.init)) }
            #expect(w.first(list).map(\.id) == Self.each(c["out"]).compactMap { $0.number.map { "\(Int($0))" } }, "\(c)")
        }
    }

    @Test func oneOpensAsTheWebsiteOpensIt() throws {
        #expect(Self.list("savedParams").count == 5)
        for c in Self.list("savedParams") {
            let s = try JSONDecoder().decode(SavedSearch.self, from: JSONEncoder().encode(c))
            let out = Self.pairs(c["out"])
            #expect(!out.isEmpty && SearchQuery.read(s.openQuery, keys: Array(out.keys)) == out, "\(c)")
            #expect(s.openQuery.split(separator: "&").count == out.count)
            // which one it is, read back from the query; the search itself never carries it
            #expect(SavedSearch.id(in: s.openQuery) == s.id)
            #expect(!SearchQuery.write(SearchQuery.read(s.openQuery, keys: ["cat", "make", "sort"]), keys: ["cat", "make", "sort"]).contains("saved"))
        }
        #expect(SavedSearch.id(in: "cat=cars&saved=everything") == nil && SavedSearch.id(in: "cat=cars") == nil)
    }

    @Test func theAPIsAnswersReadAsTheySayThem() throws {
        struct Answer: Decodable { let items: [SavedSearch] }
        let items = try JSONDecoder().decode(Answer.self, from: try Fixture.api("saved-searches.json")).items
        #expect(items.count == 7 && items.map(\.newCount) == [0, 0, 0, 5, 0, 5, 2])
        #expect(items.last?.label == "Toyota HiLux" && items.last?.queryString == "cat=cars&make=Toyota&model=HiLux")
        #expect(SearchQuery.read(items[3].openQuery, keys: ["near", "within", "pickup", "sort", "saved"])
            == ["near": "Toowoomba, QLD 4350", "within": "100", "pickup": "1", "sort": "newest", "saved": items[3].id])
        let w = try #require(try Fixture.shared().words.saved)
        #expect(w.first(items).map(\.label) == ["Within 100 km of Toowoomba, QLD 4350 · Pick-up available", "Cars · Under $30,000 · QLD", "Toyota HiLux", "Horse floats", "Caravans & motorhomes · Sleeps 4+", "Motorbikes · LAMS approved"])
        // the watchlist's say the same
        #expect(try JSONDecoder().decode(Watchlist.self, from: try Fixture.api("watchlist.json")).searches.map(\.newCount) == [3])
        // when a listing went live is on its card
        #expect(try JSONDecoder().decode(SearchPage.self, from: try Fixture.api("search.json")).lots.allSatisfy { Words.instant($0.publishedAt) != nil })
    }

    @Test func anAlertAboutNewMatchesOpensThem() {
        #expect(Route.fromLink("/watchlist#searches") == .savedSearches && Route.fromLink("https://tyrebiter.com.au/watchlist#searches") == .savedSearches)
        #expect(Route.fromLink("/watchlist") == .watchlists && Route.fromLink("/watchlist#sellers") == .watchlists)
        #expect(Route.savedSearches.home == .watchlists)
    }

    @Test func theCalls() async throws {
        let id = "5a7ed5ea-0000-4000-8000-000000000001"
        let seen = #"{"ok":true,"id":"\#(id)","label":"Toyota HiLux","since":"2026-12-26T06:40:58.835703+10:00","new_count":2}"#
        let fake = FakeAPI { r in r.method == "GET" ? (200, #"{"items":[{"id":"\#(id)","label":"Toyota HiLux","query":{"cat":"cars"},"new_count":null}]}"#) : (200, seen) }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        let mine = try await api.savedSearches()
        let look = try await api.savedSearchSeen(id)
        #expect(mine.map(\.label) == ["Toyota HiLux"] && mine[0].newCount == nil)
        #expect(look == SavedSeen(id: id, since: "2026-12-26T06:40:58.835703+10:00", newCount: 2))
        #expect(fake.requests.map(\.path) == ["/api/saved-searches", "/api/saved-searches/\(id)/seen"])
        #expect(fake.requests.map(\.method) == ["GET", "POST"] && fake.requests.allSatisfy { $0.token == "a1" })
    }
}
