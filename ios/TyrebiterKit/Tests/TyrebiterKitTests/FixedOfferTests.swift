import Foundation
import Testing
@testable import TyrebiterKit

/// Fixed Price Offers (migration 131): the member's offer and the seller's, decoded as the API gives them, and their lines
/// word for word with the website's fixedOfferLines(), fixedOfferWatchLine() and fixedOfferSentLines()
/// (tests/fixtures/words/app.json). The Android app's FixedOfferTest reads the same.
struct FixedOfferTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func theMembersLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).fixedOffer
        #expect(words["title"] == "A Fixed Price Offer for you" && words["decline"] == "No thanks")
        #expect(Self.list("fixedOfferLines").count >= 10)
        for c in Self.list("fixedOfferLines") {
            let o = try JSONDecoder().decode(FixedOfferView.self, from: JSONEncoder().encode(try #require(c["o"])))
            let got = FixedOffers.lines(o, zone: shared.zone(o.state), words: words)
            let out = c["out"]
            let want = FixedOfferLines(line: out?["line"]?.string ?? "", until: out?["until"]?.string ?? "", note: out?["note"]?.string ?? "",
                                       done: out?["done"]?.string, open: out?["open"]?.bool ?? false)
            #expect(got == want, "\(c)")
            #expect(FixedOffers.watchLine(o, zone: shared.zone(o.state), words: words) == c["watch"]?.string, "\(c)")
        }
    }

    @Test func theSellersLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.mine).fixedOffer
        #expect(FixedOffers.dayLabel(1, words: words) == "1 day" && FixedOffers.dayLabel(7, words: words) == "7 days")
        #expect(words.list("rules").count == 3)
        #expect(Self.list("fixedOfferSentLines").count >= 9)
        for c in Self.list("fixedOfferSentLines") {
            let o = try JSONDecoder().decode(FixedOfferDoc.self, from: JSONEncoder().encode(try #require(c["o"])))
            let got = FixedOffers.sentLines(o, zone: shared.zone(c["state"]?.string), buyOnly: c["buyOnly"]?.bool ?? false, words: words)
            #expect(got == FixedSentLines(sent: c["out"]?["sent"]?.string ?? "", progress: c["out"]?["progress"]?.string ?? ""), "\(c)")
        }
    }

    @Test func theAnswersDecode() throws {
        struct Me: Decodable { var state: LotMe? }
        let json = #"{"state":{"my_max":null,"is_seller":false,"watched":true,"fixed_offer":{"price":180,"left":1,"quantity":1,"buy_only":false,"ends_at":"2026-12-28T05:42:00Z","status":"open","mine":"sent","bought":null,"invoice_id":null,"state":"QLD","seller":"Fern131"},"fixed_ask":null}}"#
        let me = try #require(try JSONDecoder().decode(Me.self, from: Data(json.utf8)).state)
        let o = try #require(me.fixedOffer)
        #expect(o.price == 180 && o.isOpen && o.seller == "Fern131" && me.fixedAsk == nil)
        let brief = try JSONDecoder().decode(FixedOfferBrief.self, from: Data(#"{"can":true,"reach":3,"asks":1,"offer":null}"#.utf8))
        #expect(brief.shown && brief.reach == 3)
        #expect(!(try JSONDecoder().decode(FixedOfferBrief.self, from: Data(#"{"can":true,"reach":0,"asks":0,"offer":null}"#.utf8))).shown)
        let view = try JSONDecoder().decode(FixedOfferSendView.self, from: Data(#"{"can":true,"problem":null,"until":"2027-02-06T09:00:00Z","left":1,"state":"QLD","prices":{"highest_bid":200,"buy_now":null,"start":40},"bidders":[{"key":"Kiad Nomlet","top":200,"highest":true}],"watchers":1,"asks":0}"#.utf8))
        #expect(view.suggested == 200 && view.bidders.first?.highest == true && view.watchers == 1)
        #expect(FixedOffers.priceProblem("180") == nil && FixedOffers.priceProblem("$1,250") == nil)
        #expect(FixedOffers.priceProblem("179.5") != nil && FixedOffers.priceProblem("") != nil && FixedOffers.priceProblem("0") != nil)
    }
}
