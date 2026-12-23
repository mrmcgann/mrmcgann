import Foundation
import Testing
@testable import TyrebiterKit

/// Searching near a place (migration 123), word for word with the website (tests/fixtures/words/app.json, from
/// src/lib/places.ts): the search's place in words, what a suggestion says, how far a listing is on its card, and
/// "Nearest first" only while a search is near a place. The Android app's tests read the same cases.
struct PlacesTests {
    static func near() throws -> NearWords { try #require(try SearchTests.words().near) }

    @Test func theWordsCameAcross() throws {
        let near = try Self.near()
        #expect(near.within.map(\.value) == ["10", "25", "50", "100", "250", "500"])
        #expect(near.within.first?.label == "Within 10 km")
        #expect(near.defaultWithin == "50" && near.sort == "near")
        #expect(near["title"] == "Near a suburb or postcode")
        #expect(near["placeholder"] == "Suburb or postcode")
        #expect(near["clear"] == "Search everywhere")
        #expect(near.within("75") == "50" && near.within("250") == "250" && near.within(nil) == "50")
    }

    @Test func theLinesAreTheWebsites() throws {
        let near = try Self.near()
        #expect(MemberWordsTests.list("nearLine").count >= 4)
        for c in MemberWordsTests.list("nearLine") {
            #expect(near.line(c["near"]?.string ?? "", within: c["within"]?.string) == c["out"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("placeLine") {
            let p = try JSONDecoder().decode(Place.self, from: try JSONEncoder().encode(c["p"]))
            #expect(near.line(p) == c["out"]?.string, "\(c)")
        }
        #expect(MemberWordsTests.list("distanceLine").count >= 10)
        for c in MemberWordsTests.list("distanceLine") { #expect(near.distance(c["km"]?.number) == c["out"]?.string, "\(c)") }
        // "Nearest first" only with a place to be near
        let search = try SearchTests.words()
        #expect(!search.sorts("cars").contains { $0.value == "near" })
        #expect(search.sorts("cars", near: true).last == FilterOption(value: "near", label: "Nearest first"))
    }

    @Test func placesAndCardsReadAsTheAPIWritesThem() throws {
        let places = try JSONDecoder().decode([Place].self, from: Data("""
            [{"name": null, "label": "4350", "state": "QLD", "postcode": "4350"}, {"name": "Toowoomba", "label": "Toowoomba, QLD 4350", "state": "QLD", "postcode": "4350"}]
            """.utf8))
        #expect(places.map(\.label) == ["4350", "Toowoomba, QLD 4350"])
        #expect(places[0].name == nil && places[1].name == "Toowoomba")
        let card = try JSONDecoder().decode(CardLot.self, from: Data(#"{"id": 1, "title": "Ute", "status": "live", "suburb": "Highfields", "state": "QLD", "distance": 11}"#.utf8))
        #expect(card.distance == 11)
        #expect(try Self.near().distance(card.distance) == "11 km away")
        #expect(try JSONDecoder().decode(CardLot.self, from: Data(#"{"id": 1, "title": "Ute", "status": "live"}"#.utf8)).distance == nil)
    }
}
