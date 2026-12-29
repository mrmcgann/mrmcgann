import Foundation
import Testing
@testable import TyrebiterKit

/// A business's pin on the map (migration 166), word for word with the website (tests/fixtures/words/app.json, from
/// src/lib/storeMap.ts). The Android app's tests read the same cases.
struct StoreMapTests {
    static func text(_ j: JSON?, _ key: String) -> String? { j?[key].flatMap { $0.isNull ? nil : $0.jsString } }

    @Test func itsWordsAndWhereAListingIs() throws {
        let words = try #require(try Fixture.shared().words.map)
        #expect(words["title"] == "Where to find us." && words["directions"] == "Get directions" && words["credit"] == "© OpenStreetMap")
        #expect(words["creditHref"] == "https://www.openstreetmap.org/copyright")
        #expect(words.start == 1 && words.steps.count == 4 && words.width == 720 && words.height == 400)
        #expect(words.alt("Westside Trucks") == "Map with a pin on Westside Trucks")
        let cases = MemberWordsTests.list("elsewhereLine")
        #expect(cases.count == 14)
        for c in cases {
            let pin = StorePin(suburb: Self.text(c["pin"], "suburb"), state: Self.text(c["pin"], "state"))
            #expect(words.elsewhere(suburb: Self.text(c["listing"], "suburb"), state: Self.text(c["listing"], "state"), pin: pin) == c["out"]?.string, "\(c)")
        }
        // a pin that came without its address says so rather than nothing
        #expect(words.elsewhere(suburb: "Yatala", state: "QLD", pin: nil) == "This listing is in Yatala, QLD, not at this address. Ask them where you can see it.")
    }

    @Test func aPinAsEveryMapsAppReadsIt() throws {
        let cases = MemberWordsTests.list("pinText")
        #expect(cases.count == 4)
        for c in cases {
            let map = StoreMap(lat: c["lat"]?.number ?? 0, lng: c["lng"]?.number ?? 0)
            #expect(map.pin == c["out"]?.string, "\(c)")
        }
    }

    /// The API's own answers: a store's page, and one of its listings kept somewhere else.
    @Test func aStoreAndItsListingSayWhereItIs() async throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.map)
        let page = try JSONDecoder().decode(StorePage.self, from: try Fixture.api("store.json"))
        let map = try #require(page.store.map)
        #expect(map.pin == "-27.59432,152.92817" && map.steps.count == words.steps.count)
        #expect(map.steps[1].picture(dark: false) == "/api/stores/westside-trucks/map/4b1f0c7de29a-1-light.webp")
        #expect(map.steps[1].picture(dark: true) == "/api/stores/westside-trucks/map/4b1f0c7de29a-1-dark.webp")
        #expect(StoreMap.Step(light: "/a.webp", dark: "").picture(dark: true) == "/a.webp")

        let listing = try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json"))
        let store = try #require(listing.seller?.store)
        #expect(store.pin?.address == "28 Example Road, Wacol QLD 4076" && store.map == map)
        #expect(words.elsewhere(suburb: listing.lot.suburb, state: listing.lot.state, pin: store.pin)
            == "This listing is in Fortitude Valley, QLD, not at this address. Ask them where you can see it.")
        // one that hasn't put its pin on
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-dealer.json")).seller?.store?.map == nil)
        // a map without a place is no map, and never stops the page
        let odd = Data(#"{"slug":"a","name":"A","map":{"lat":null,"lng":153,"steps":[]},"pin":{"suburb":7}}"#.utf8)
        let read = try JSONDecoder().decode(SellerStore.self, from: odd)
        #expect(read.name == "A" && read.map == nil)
    }
}
