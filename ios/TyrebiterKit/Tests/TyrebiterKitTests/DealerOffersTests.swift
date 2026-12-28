import Foundation
import Testing
@testable import TyrebiterKit

/// A business's special offer and finance offer on its listing (migration 163): the API's answer (tests/fixtures/api/lot-dealer-offers.json),
/// said in its words, and never a finance offer without all of it. The Android app's DealerOffersTest reads the same.
struct DealerOffersTests {
    private func offers() throws -> DealerOffers { try #require(try TyrebiterAPI.parseListing(Fixture.api("lot-dealer-offers.json")).offers) }

    @Test func aSpecialOffer() throws {
        let o = try #require(try offers().special)
        #expect(o.tag == "Special offer" && o.title == "Free towbar, fitted" && o.see == "See the offer ›")
        #expect(o.until == "On until the end of Thursday 28 January (Brisbane time)." && o.foot.hasPrefix("Offered by Westside Trucks, which has to honour it"))
        #expect(o.ask?.text == "Hi, I'd like to know more about your offer: Free towbar, fitted." && o.picture == nil)
        #expect(o.link?.url?.host == "westsidetrucks.example")
    }

    @Test func aFinanceOfferHasItsThreeFiguresAndTheirNoteOrIsNone() throws {
        let w = try #require(try Fixture.shared().words.finance)
        let f = try #require(try offers().finance)
        #expect(f.figures.map(\.label) == ["Repayments", "Interest rate", "Comparison rate"] && f.figures.map(\.value) == ["$114 a week*", "7.99% p.a.", "9.25% p.a.*"])
        // the law's warning beside the comparison rate, word for word
        #expect(f.note.contains(w.warning) && f.note.contains("Comparison rate for a secured loan of $30,000 over 5 years."))
        #expect(f.rows.count == 11 && f.rows.last?.value == "Saltbush Motor Finance, Australian credit licence 123456")
        #expect(f.ask == "Ask about finance" && f.compare == "Compare other lenders" && f.who.count == 2)
        // without one of its figures, or its note, there's no offer to show
        let all = try #require(try JSONSerialization.jsonObject(with: Fixture.api("lot-dealer-offers.json")) as? [String: Any])
        let given = try #require((all["offers"] as? [String: Any])?["finance"] as? [String: Any])
        func read(_ finance: [String: Any]) throws -> DealerOffers {
            try JSONDecoder().decode(DealerOffers.self, from: JSONSerialization.data(withJSONObject: ["special": NSNull(), "finance": finance]))
        }
        #expect(try read(given).finance == f)
        var two = given
        two["figures"] = (given["figures"] as? [[String: Any]]).map { Array($0.prefix(2)) }
        #expect(try read(two).finance == nil)
        var bare = given
        bare["note"] = ""
        #expect(try read(bare).finance == nil)
        bare["note"] = nil
        #expect(try read(bare).finance == nil)
    }

    @Test func aListingWithNoneAndALinkThatIsntSecure() throws {
        #expect(try TyrebiterAPI.parseListing(Fixture.api("lot-branded.json")).offers == nil)
        #expect(OfferLink(label: "See it", href: "http://westsidetrucks.example").url == nil)
        #expect(OfferLink(label: "See it", href: "javascript:alert(1)").url == nil)
    }

    @Test func askingAboutFinance() throws {
        let buy = try #require(try Fixture.shared().words.buy)
        #expect(buy.enquiryKinds.last?.value == "finance" && buy.enquiryKinds.last?.label == "Finance")
        #expect(!buy.enquiry["financeLead"].isEmpty && !buy.enquiry["sendFinance"].isEmpty && !buy.enquiry["sentFinance"].isEmpty)
    }
}
