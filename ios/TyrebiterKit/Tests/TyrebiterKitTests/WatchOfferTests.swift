import Foundation
import Testing
@testable import TyrebiterKit

/// A business's offer to the members watching its listing (migration 84), on the listing for a member who got it: the
/// API's own answer (tests/fixtures/api/lot-me-offer.json, the member's side of lot-branded.json's listing) and its lines,
/// word for word with the website's watchOfferLines() (tests/fixtures/words/app.json). The Android app's WatchOfferTest
/// reads the same.
struct WatchOfferTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func theMemberWhoGotItSeesItOnTheListing() throws {
        struct Me: Decodable { var state: LotMe? }
        let me = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-offer.json")).state)
        let o = try #require(me.watchOffer)
        #expect(o.id == 7 && o.store == "Westside Trucks" && o.slug == "westside-trucks" && o.kind == "discount")
        #expect(o.price == 30500 && o.was == 32500 && o.asking == 32500 && o.extra == nil && o.state == "QLD")
        #expect(o.lastDay == "2026-12-21" && o.endsAt == "2026-12-22T00:00:00+10:00" && me.watched && !me.isSeller)
        // it goes with the listing it's on
        let listing = try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json"))
        #expect(listing.lot.id == 10716 && listing.lot.price == o.asking && listing.seller?.store?.slug == o.slug && listing.seller?.store?.name == o.store)
        // a member's side without one (saved before migration 84 had any to give, or for a member who didn't get it)
        let none = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-shipping.json")).state)
        #expect(none.watchOffer == nil)

        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).watchOffer
        let lines = Words.watchOfferLines(o, city: shared.zone(o.state).name, words: words)
        #expect(lines.title == "Your offer from Westside Trucks")
        #expect(lines.price == "$30,500" && lines.off == "$2,000 off the asking price" && lines.extra == nil)
        #expect(lines.ends == "Until the end of Monday 21 December (Brisbane time).")
        #expect(lines.ask == "Hi, I'd like to take up your offer: $30,500. What's the next step?")
    }

    @Test func theLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).watchOffer
        #expect(words["price"] == "Your price" && words["extra"] == "With it, at the asking price" && words["ask"] == "Ask about this offer")
        #expect(words["note"] == "For the members watching this listing. It ends early if the listing comes down.")
        #expect(Self.list("watchOfferLines").count >= 10)
        for c in Self.list("watchOfferLines") {
            let o = try JSONDecoder().decode(WatchOffer.self, from: JSONEncoder().encode(try #require(c["o"])))
            let got = Words.watchOfferLines(o, city: shared.zone(o.state).name, words: words)
            let out = c["out"]
            let want = WatchOfferLines(title: out?["title"]?.string ?? "", price: out?["price"]?.string, off: out?["off"]?.string,
                                       extra: out?["extra"]?.string, extraLabel: out?["extraLabel"]?.string ?? "", ends: out?["ends"]?.string ?? "", ask: out?["ask"]?.string ?? "")
            #expect(got == want, "\(c)")
        }
    }
}
