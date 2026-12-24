import Foundation
import Testing
@testable import TyrebiterKit

/// Search by photo (register section 82): the words the camera's sheet and the results show (the website's, through
/// shared.json), what the API answers, and the app config saying it's set up. The Android app's PhotoSearchTest reads the
/// same.
struct PhotoSearchTests {
    @Test func theSheetsWordsAreTheWebsites() throws {
        let w = try #require(try Fixture.shared().words.photo)
        #expect(w.limits.side == 1568)
        #expect(w["title"] == "Search with a photo.")
        #expect(w["take"] == "Take a photo" && w["choose"] == "Choose a photo")
        #expect(w["privacy"].hasPrefix("Your photo goes to Anthropic’s Claude"))
        #expect(w["from"] == "From your photo:")
        #expect(w.said["notFound"]?.hasPrefix("We couldn’t tell what’s in that photo.") == true)
    }

    @Test func theAnswerIsASearchToOpen() throws {
        let json = #"{"ok":true,"f":{"cat":"cars","make":"Toyota","type":"ute"},"href":"/auctions?cat=cars&type=ute&make=Toyota","parts":["Toyota","Ute"],"heading":"Toyota for sale","total":4,"widened":"Nothing’s listed that matches all of that right now, so we’ve searched for Toyota, Ute instead."}"#
        let found = try JSONDecoder().decode(PhotoFound.self, from: Data(json.utf8))
        #expect(found.query == "cat=cars&type=ute&make=Toyota")
        #expect(found.line == "Toyota, Ute")
        #expect(found.total == 4 && found.heading == "Toyota for sale")
        #expect(found.widened?.hasSuffix("instead.") == true)
        // its link opens the results here, with the same query the results screen compares
        guard case let .results(query, _) = Route.fromLink(found.href) else { Issue.record("not a search"); return }
        #expect(query == found.query)
        let plain = try JSONDecoder().decode(PhotoFound.self, from: Data(#"{"f":{"cat":"boats"},"href":"/auctions?cat=boats","parts":["Boats & marine"],"heading":"Boats & marine for sale","total":2,"widened":null}"#.utf8))
        #expect(plain.widened == nil && plain.query == "cat=boats")
    }

    @Test func theAppConfigSaysWhetherItsSetUp() throws {
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{},"photoSearch":true}"#.utf8))
        #expect(on.photoSearch)
        let off = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{}}"#.utf8))
        #expect(!off.photoSearch)
    }
}
