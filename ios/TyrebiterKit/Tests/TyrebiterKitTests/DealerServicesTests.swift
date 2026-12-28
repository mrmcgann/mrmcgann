import Foundation
import Testing
@testable import TyrebiterKit

/// Dealer services (migration 107; the reference site's Dealer Services), word for word with the website: the six in the reference
/// site's order, the tiles as serviceTiles() makes them (tests/fixtures/words/app.json), and a branded listing's and a
/// store page's services as the API sends them (tests/fixtures/api). The Android app's tests read the same cases.
struct DealerServicesTests {
    @Test func theTilesTheWebsitesWay() throws {
        let words = try #require(try Fixture.shared().words.stores?.services)
        #expect(words.kinds.map(\.key) == ["workshop", "parts", "trade_ins", "finance", "warranties", "insurance"])
        #expect(words.kinds.map(\.name) == ["Workshop & servicing", "Parts & accessories", "Trade-ins", "Finance", "Warranties", "Insurance"])
        #expect(words.title == "Dealer services" && words.view == "View" && words.askThem == "Ask them about it" && words.linkMax == 200)
        #expect(words.ask("finance") == "Ask about finance" && words.askText("trade-ins") == "Hi, I'd like to ask about trade-ins.")
        #expect(words.warranty.hasPrefix("You don't need a warranty"))
        let cases = MemberWordsTests.list("serviceTiles")
        #expect(cases.count == 10 && words.licence("MVRL 12345") == "Repairer licence MVRL 12345")
        for c in cases {
            let list: [DealerService] = {
                guard case let .array(a)? = c["list"] else { return [] }
                return a.map { DealerService(kind: $0["kind"]?.string ?? "", link: $0["link"]?.string, licence: $0["licence"]?.string) }
            }()
            let want: [String] = { if case let .array(a)? = c["out"] { return a.map { "\($0["key"]?.string ?? ""):\($0["link"]?.string ?? "-"):\($0["licence"]?.string ?? "-")" } }; return [] }()
            #expect(words.tiles(list).map { "\($0.key):\($0.link ?? "-"):\($0.licence ?? "-")" } == want, "\(c)")
        }
    }

    @Test func aBrandedListingAndAStorePageCarryThem() throws {
        let listing = try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json"))
        let store = try #require(listing.seller?.store)
        #expect(store.branded && store.services.map(\.kind) == ["workshop", "parts", "trade_ins", "finance"])
        #expect(store.services.first?.link == "https://westsidetrucks.example/service" && store.services[2].link == nil)
        let words = try #require(try Fixture.shared().words.stores?.services)
        #expect(words.tiles(store.services).map(\.link) == ["https://westsidetrucks.example/service", "https://westsidetrucks.example/parts", nil, nil])
        let page = try JSONDecoder().decode(StorePage.self, from: try Fixture.api("store.json"))
        #expect(page.store.services.map(\.kind) == ["workshop", "parts", "trade_ins", "finance"])
        // a listing whose store has none (or isn't branded): none
        let spin = try TyrebiterAPI.parseListing(try Fixture.api("lot-spin.json"))
        #expect(spin.seller?.store?.services.isEmpty == true)
        let dealer = try TyrebiterAPI.parseListing(try Fixture.api("lot-dealer.json"))
        #expect(dealer.seller?.store?.services.isEmpty == true)
    }
}
