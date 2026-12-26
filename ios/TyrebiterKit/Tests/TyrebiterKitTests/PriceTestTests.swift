import Foundation
import Testing
@testable import TyrebiterKit

/// Price tests (migration 145): the plan picker's line about a member's test prices and the usual price beside one, word
/// for word with the website's (tests/fixtures/words/app.json's priceTestLine and usualLine cases), and the plan picker's
/// answer with the usual prices and what it says. The Android app's PriceTestTest reads the same.
struct PriceTestTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    static func saw(_ j: JSON?) throws -> PriceTestSaw? {
        guard let j, !j.isNull else { return nil }
        return try JSONDecoder().decode(PriceTestSaw.self, from: JSONEncoder().encode(j))
    }

    @Test func theLinesAreTheWebsites() throws {
        let words = try #require(try Fixture.shared().words.sell).priceTest
        #expect(Self.list("priceTestLine").count == 5)
        for c in Self.list("priceTestLine") {
            #expect(PriceTestLines.line(try Self.saw(c["t"]), words: words) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("usualLine").count == 7)
        for c in Self.list("usualLine") {
            let price = try #require(c["price"]?.number)
            #expect(PriceTestLines.usual(price: price, usual: c["usual"]?.number, words: words) == c["out"]?.string, "\(c)")
        }
        #expect(words["why"] == "Why is my price different?")
        #expect(PriceTestLines.helpAnchor(words) == "h-selling")
    }

    @Test func thePlanPickerHasTheUsualPricesAndWhatItSays() throws {
        let json = #"""
        {"lotId":7,"band":0,"packagePrices":{"basic":19,"standard":29,"premium":69},"extraPrices":{"subtitle":5,"highlight":9,"feature":19},
         "usualPackagePrices":{"basic":19,"standard":39,"premium":69},"usualExtraPrices":{"subtitle":5,"highlight":9,"feature":29},
         "test":{"lower":true,"higher":false,"until":null,"untilWords":null,"told":null,"toldWords":null}}
        """#
        let v = try JSONDecoder().decode(PlanView.self, from: Data(json.utf8))
        #expect(v.packagePrices["standard"] == 29 && v.usualPackagePrices?["standard"] == 39)
        #expect(v.extraPrices["feature"] == 19 && v.usualExtraPrices?["feature"] == 29)
        #expect(v.test == PriceTestSaw(lower: true))
        let words = try #require(try Fixture.shared().words.sell).priceTest
        #expect(PriceTestLines.usual(price: v.packagePrices["standard"] ?? 0, usual: v.usualPackagePrices?["standard"], words: words) == "Usually $39")
        #expect(PriceTestLines.usual(price: v.packagePrices["basic"] ?? 0, usual: v.usualPackagePrices?["basic"], words: words) == nil)
        // everyone else: no usual prices and nothing to say
        let other = try JSONDecoder().decode(PlanView.self, from: Data(#"{"lotId":7,"usualPackagePrices":null,"usualExtraPrices":null,"test":null}"#.utf8))
        #expect(other.usualPackagePrices == nil && other.usualExtraPrices == nil && other.test == nil)
    }
}
