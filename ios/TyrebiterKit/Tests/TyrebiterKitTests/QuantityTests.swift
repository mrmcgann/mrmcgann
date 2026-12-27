import Foundation
import Testing
@testable import TyrebiterKit

/// Buy Now only listings with a quantity (migration 89; the reference site's multiple-quantity listings, for parts and
/// accessories): the lines held to the website's (app.json's buyOnly cases, and the selling ones in MineTests and
/// SellingTests), the shared words, and the listing, the buyer's side and the seller's sales as the API sends them
/// (tests/fixtures/api/lot-buynow.json, live-buynow.json, lot-me-buynow.json and seller-buynow.json).
struct QuantityTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func int(_ j: JSON?) -> Int { Int(j?.jsNumber ?? 0) }

    @Test func theBoxsLinesAreTheWebsites() {
        #expect(Self.list("buyOnly").count == 4)
        for c in Self.list("buyOnly") {
            let q = Self.int(c["q"]), total = c["total"]?.jsNumber ?? 0
            #expect(Words.buyOnlyTitle(q, total) == c["title"]?.string, "\(c)")
            #expect(Words.buyOnlyLead("Bosch alternator 12V 90A", q) == c["lead"]?.string, "\(c)")
            #expect(Words.availableLine(q) == c["available"]?.string && Words.soldCountLine(q) == c["sold"]?.string, "\(c)")
            #expect(Words.boughtLine(q) == c["bought"]?.string && Words.saleWhat("Bosch alternator 12V 90A", q) == c["what"]?.string, "\(c)")
            #expect(Words.purchaseBoughtSome("rory_qld", quantity: q, each: total / Double(q), price: total) == c["boughtSome"]?.string, "\(c)")
        }
        #expect(SellingTests.list("closesBuy").count == 1)
        for c in SellingTests.list("closesBuy") { #expect(Words.closesBuy(c["when"]?.string ?? "") == c["out"]?.string) }
    }

    @Test func theSharedWords() throws {
        let words = try Fixture.shared().words
        let buy = try #require(words.buy)
        #expect(buy.buyOnly["label"] == "Buy Now" && buy.buyOnly["soldOut"] == "Sold out." && !buy.buyOnly["confirm"].isEmpty && !buy.buyOnly["own"].isEmpty)
        let sell = try #require(words.sell)
        #expect(sell.saleKinds.map(\.key) == ["auction", "classified", "buynow"] && sell.quantityMax == 1000)
        #expect(sell.saleKinds(parts: true).map(\.key) == ["auction", "buynow"] && sell.saleKinds(parts: false).map(\.key) == ["auction", "classified"])
        let shared = try Fixture.shared()
        #expect(shared.category("car-parts")?.parts == true && shared.category("car-stereos")?.parts == true && shared.category("cars")?.parts == false)
        #expect(!sell.list["buyOnlyPrice"].isEmpty && !sell.list["quantity"].isEmpty && !sell.list["quantityHint"].isEmpty && !sell.list["quantityHintLive"].isEmpty)
        let mine = try #require(words.mine)
        #expect(!mine.editNoteBuy.isEmpty && mine.edit["edit_sold"]?.hasPrefix("One has sold") == true)
        #expect(mine.words["buyOnly"] == "Buy Now" && mine.words["quantity"] == "Quantity" && !mine.words["saleCancelled"].isEmpty && !mine.words["noneBought"].isEmpty)
        #expect(!mine.sale["tellHintSome"].isEmpty)
        // the blank form starts with one
        #expect(sell.blank["quantity"]?.string == "1")
    }

    @Test func aBuyNowOnlyListingAsTheAPISendsIt() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-buynow.json"))
        #expect(l.lot.isBuyOnly && !l.lot.isAsking && l.lot.quantity == 12 && l.lot.quantitySold == 2 && l.lot.left == 10)
        #expect(l.lot.price == 289 && l.lot.shownPrice == 289 && l.lot.buyNow == nil && l.lot.reserveLabel == nil)
        #expect(l.lot.priceLabel == "Buy Now · 10 available")
        // the box's copy of it, before the first from the edge, and the edge's own
        var box = BidBox(live: LiveState(l.lot, l.trade), startPrice: l.lot.startPrice ?? 0)
        #expect(box.live.quantity == 12 && box.live.left == 10)
        let live = try JSONDecoder().decode(LiveState.self, from: Fixture.api("live-buynow.json"))
        #expect(live.quantity == 12 && live.quantitySold == 2 && live.status == "live")
        // what's sold never goes backwards from an older copy
        var more = live
        more.quantitySold = 5
        more.rev = live.rev + 1
        #expect(box.apply(more) && box.live.left == 7)
        #expect(!box.apply(live) && box.live.quantitySold == 5)
        // sold out: the card says so
        var gone = l.lot
        gone.status = "sold"
        gone.quantitySold = 12
        #expect(gone.left == 0 && gone.priceLabel == "Sold out")
    }

    @Test func theBuyersSideAndTheSellersSales() throws {
        struct Me: Decodable { var state: LotMe? }
        let me = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-buynow.json")).state)
        #expect(me.purchases.count == 1 && me.bought == 2 && me.invoiceId == me.purchases.first?.id)

        struct Answer: Decodable { var listings: [MyListing]? }
        let mine = try #require(try JSONDecoder().decode(Answer.self, from: Fixture.api("seller-buynow.json")).listings?.first)
        #expect(mine.buyOnly && mine.quantity == 12 && mine.quantitySold == 2 && mine.left == 10 && mine.shownPrice == 289)
        #expect(mine.editState(now: try #require(Words.instant("2026-12-18T06:00:00Z"))) == "sold")
        let sale = try #require(mine.sales.first)
        #expect(mine.sales.count == 1 && sale.quantity == 2 && sale.price == 578 && sale.status == "deposit_paid")
        #expect(Words.saleLine(sale.quantity, sale.price, sale.at) == "2 for $578 · 18 Dec")
        let contact = try #require(sale.sale)
        #expect(contact.buyOnly && contact.quantity == 2 && contact.unitPrice == 289 && contact.buyer?.name == "Nate Hollis" && !contact.paid)
        #expect(Words.soldSome(contact.quantity, contact.price, contact.dueAt) == "2 sold for $578. Your buyer pays you directly by Monday 21 December.")
    }

    @Test func buyingHowMany() async throws {
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("POST", "/api/buy-now"): return (200, #"{"invoiceId":"00000000-0000-4000-8000-0000000000c3"}"#)
            default: return (404, "{}")
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.test")!, transport: fake)
        let id = try await api.buyNow(10760, quantity: 3)
        #expect(id == "00000000-0000-4000-8000-0000000000c3")
        let sent = try #require(fake.requests.last?.json)
        #expect(sent["lotId"]?.jsNumber == 10760 && sent["quantity"]?.jsNumber == 3)
        _ = try await api.buyNow(10716)
        #expect(fake.requests.last?.json?["quantity"]?.jsNumber == 1)
    }
}
