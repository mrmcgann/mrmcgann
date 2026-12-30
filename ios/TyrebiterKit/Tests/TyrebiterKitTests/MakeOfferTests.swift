import Foundation
import Testing
@testable import TyrebiterKit

/// Make an offer, with counter-offers (migration 150): whether a listing takes them and what one can be, the member's side
/// and the seller's, word for word with the website's src/lib/makeOffer.ts (tests/fixtures/words/app.json), and the API's
/// own answers (lot-offers.json, lot-me-offers.json, seller-offers.json and purchase-arranged.json). The Android app's
/// MakeOfferTest reads the same.
struct MakeOfferTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    /// What's there, or nothing for null (JSON's own nil is null, so it's said the long way).
    static func some(_ j: JSON?) -> JSON? {
        guard let j, !j.isNull else { return Optional<JSON>.none }
        return j
    }
    static func num(_ j: JSON?) -> Double? { some(j)?.jsNumber }
    static func decode<T: Decodable>(_ type: T.Type, _ j: JSON?) throws -> T {
        try JSONDecoder().decode(type, from: JSONEncoder().encode(try #require(j)))
    }

    @Test func whetherItTakesOffersAndWhatOneCanBe() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).makeOffer
        #expect(Self.list("takesOffers").count >= 20)
        for c in Self.list("takesOffers") {
            let l = try #require(c["lot"])
            var lot = CardLot(id: 1, title: "x", status: l["status"]?.string ?? "")
            lot.method = l["method"]?.string
            lot.takesOffers = l["takes_offers"]?.bool ?? false
            lot.sellerType = l["seller_type"]?.string
            lot.startsAt = l["starts_at"]?.string
            lot.endsAt = l["ends_at"]?.string
            lot.hasReserve = l["has_reserve"]?.bool ?? false
            lot.reserveMet = l["reserve_met"]?.bool ?? false
            lot.askingPrice = Self.num(l["asking_price"])
            lot.buyNowPrice = Self.num(l["buy_now_price"])
            lot.currentBid = Self.num(l["current_bid"])
            lot.bidCount = Int(Self.num(l["bid_count"]) ?? 0)
            lot.quantity = Int(Self.num(l["quantity"]) ?? 1)
            lot.quantitySold = Int(Self.num(l["quantity_sold"]) ?? 0)
            let now = try #require(Words.instant(c["now"]?.string))
            #expect(MakeOffer.takes(lot, now: now) == (c["out"]?.bool ?? false), "\(c)")
            let r = MakeOffer.range(lot)
            #expect(r.min == Self.num(c["range"]?["min"]) && r.max == Self.num(c["range"]?["max"]), "\(c)")
        }
        for c in Self.list("offerHint") {
            #expect(MakeOffer.hint(min: Self.num(c["min"]) ?? 1, max: Self.num(c["max"]), words: words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("offerMoney") {
            #expect(MakeOffer.money(Self.num(c["amount"]) ?? 0, Int(Self.num(c["quantity"]) ?? 1)) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("offerProblem").count >= 15)
        for c in Self.list("offerProblem") {
            #expect(MakeOffer.problem(c["text"]?.string ?? "", min: Self.num(c["min"]) ?? 1, max: Self.num(c["max"]), words: words) == c["out"]?.string, "\(c)")
        }
        // the limits are the database's, as the website has them
        let limits = try JSONDecoder().decode(JSON.self, from: Fixture.data("ios/Tyrebiter/Resources/shared.json"))["words"]?["buy"]?["makeOffer"]?["limits"]
        #expect(Self.num(limits?["hours"]) == Double(MakeOffer.hours) && Self.num(limits?["most"]) == Double(MakeOffer.most) && Self.num(limits?["priceMax"]) == MakeOffer.priceMax)
    }

    @Test func theBuyersLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).makeOffer
        #expect(words["title"] == "Make an offer" && words.list("ack").count == 3 && words.map("why").count == 13)
        #expect(Self.list("myOfferLines").count >= 30)
        for c in Self.list("myOfferLines") {
            let m = try Self.decode(MyPriceOffer.self, c["m"])
            let zone = shared.zone(c["state"]?.string)
            let got = MakeOffer.mine(m, zone: zone, words: words)
            let want = Self.some(c["out"]).map { MyOfferLines(title: $0["title"]?.string ?? "", line: $0["line"]?.string ?? "", until: $0["until"]?.string,
                                              act: $0["act"]?.string.flatMap(MyOfferLines.Act.init(rawValue:)), again: $0["again"]?.string) }
            #expect(got == want, "\(c)")
            #expect(MakeOffer.watchLine(m.offer, zone: zone, words: words) == c["watch"]?.string, "\(c)")
        }
        #expect(Words.fill(words["takeBackAsk"], ["most": "\(MakeOffer.most)"]) == "Take your offer back? It still counts toward your 7.")
    }

    @Test func theSellersLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.mine).offers
        #expect(words["title"] == "Offers" && words.map("how").count >= 19)
        for c in Self.list("offerDeliveryLine") {
            #expect(MakeOffer.deliveryLine(try Self.some(c["d"]).map { try Self.decode(DeliveryChoice.self, $0) }, shipping: Self.num(c["shipping"])) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("counterProblem") {
            let amount = Self.num(c["amount"]) ?? 0
            #expect(MakeOffer.counterProblem(c["text"]?.string ?? "", amount: amount, max: Self.num(c["max"]), words: words) == c["out"]?.string, "\(c)")
            #expect(MakeOffer.counterHint(amount, max: Self.num(c["max"]), words: words) == c["hint"]?.string, "\(c)")
        }
        #expect(Self.list("sellerOfferLines").count >= 25)
        for c in Self.list("sellerOfferLines") {
            let o = try Self.decode(PriceOffer.self, c["o"])
            let zone = shared.zone(c["state"]?.string)
            let out = c["out"]
            #expect(MakeOffer.seller(o, zone: zone, words: words) == SellerOfferLines(who: out?["who"]?.string ?? "", feedback: out?["feedback"]?.string ?? "",
                                                                                     price: out?["price"]?.string ?? "", how: out?["how"]?.string ?? "", until: out?["until"]?.string ?? ""), "\(c)")
            if let earlier = c["earlier"]?.string { #expect(MakeOffer.earlierLine(o, zone: zone, words: words) == earlier, "\(c)") }
        }
        for c in Self.list("offersNow") {
            #expect(MakeOffer.nowLine(on: c["on"]?.bool ?? false, problem: c["problem"]?.string, words: words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("acceptAsk") {
            let o = try JSONDecoder().decode(PriceOffer.self, from: Data(#"{"amount":\#(Self.num(c["amount"]) ?? 0),"quantity":\#(Int(Self.num(c["quantity"]) ?? 1))}"#.utf8))
            #expect(MakeOffer.acceptAsk(o, left: Int(Self.num(c["left"]) ?? 1), words: words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("offersToAnswer") {
            guard case let .array(rows)? = c["rows"], case let .array(out)? = c["out"] else { continue }
            let got = MakeOffer.toAnswer(try rows.map { r in
                (id: Int64(Self.num(r["id"]) ?? 0), title: r["title"]?.string ?? "", state: r["state"]?.string,
                 offers: try Self.some(r["price_offers"]).map { try Self.decode(ListingOffers.self, $0) })
            }, zone: { shared.zone($0) }, words: words)
            #expect(got.map { "\($0.lot)|\($0.offer.id)|\($0.line)" } == out.map { "\(Int64(Self.num($0["lot"]) ?? 0))|\(Int(Self.num($0["offer"]) ?? 0))|\($0["line"]?.string ?? "")" }, "\(c)")
        }
    }

    @Test func theAnswersDecode() throws {
        struct Me: Decodable { var state: LotMe? }
        struct Mine: Decodable { var listings: [MyListing] }
        let shared = try Fixture.shared()
        let listing = try TyrebiterAPI.parseListing(Fixture.api("lot-offers.json"))
        let now = try #require(Words.instant("2026-12-18T06:00:00Z"))
        #expect(listing.lot.takesOffers && listing.lot.sellerType == "private" && MakeOffer.takes(listing.lot, now: now))
        #expect(!MakeOffer.takes(try TyrebiterAPI.parseListing(Fixture.api("lot-asking.json")).lot, now: now))

        let me = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-offers.json")).state?.priceOffer)
        #expect(me.can && me.left == 6 && me.max == 12000 && me.offer?.counter == 11500)
        let words = try #require(shared.words.buy).makeOffer
        let lines = try #require(MakeOffer.mine(me, zone: shared.zone("QLD"), words: words))
        #expect(lines.act == .answer && lines.line == "The seller would take $11,500." && lines.again == "You can make another offer (6 left).")

        let mine = try JSONDecoder().decode(Mine.self, from: Fixture.api("seller-offers.json")).listings
        let pajero = try #require(mine.first { $0.id == 10820 }?.priceOffers)
        #expect(pajero.on && pajero.can && pajero.open.map(\.status) == ["open", "countered"] && pajero.earlier.map(\.status) == ["declined"])
        let nuts = try #require(mine.first { $0.id == 10821 })
        #expect(nuts.left == 5 && nuts.priceOffers?.open.first?.quantity == 2 && nuts.priceOffers?.open.first?.shipping == 30)
        // sold by an offer: the listing says how, and only the sale for how much
        let bonnet = try #require(mine.first { $0.id == 10822 })
        #expect(bonnet.status == "sold" && bonnet.soldPrice == nil && bonnet.shownPrice == 150 && bonnet.sale?.arrange == false)
        let jazz = try #require(mine.first { $0.id == 10823 })
        #expect(jazz.shownPrice == 6000 && jazz.sale?.arrange == true)

        let purchase = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-arranged.json"))
        #expect(purchase.arrange && purchase.pay == nil && purchase.seller?.mobile == "0491570156")
    }

    @Test func anAuctionSoldByAnOfferNeverSaysForHowMuch() throws {
        let shared = try Fixture.shared()
        let buy = try #require(shared.words.buy)
        var lot = CardLot(id: 1, title: "x", status: "sold", category: "car-parts")
        lot.method = "auction"
        lot.currentBid = 900
        lot.bidCount = 4
        #expect(lot.soldByOffer && lot.shownPrice == nil && lot.priceLabel == buy.soldByOffer["card"])
        lot.soldPrice = 950
        #expect(!lot.soldByOffer && lot.priceLabel == "Sold for" && lot.shownPrice == 950)
        #expect(Words.soldLine(mine: false, price: nil) == "\(buy.soldByOffer["title"]). \(buy.soldByOffer["line"])")
        #expect(Words.watchResult(status: "sold", k: "sold", soldPrice: nil, currentBid: 900, method: "auction") == buy.soldByOffer["short"])
        #expect(Words.watchResult(status: "sold", k: "won", soldPrice: nil, currentBid: 900, method: "classified") == buy.soldByOffer["mine"])
    }

    @Test func theBidsMoveWhatAnOfferCanBe() throws {
        var lot = CardLot(id: 1, title: "x", status: "live", category: "car-parts")
        lot.method = "auction"
        lot.buyNowPrice = 400
        var live = LiveState(id: 1, status: "live", currentBid: 150, bidCount: 2, endsAt: "2026-12-31T09:00:00Z")
        live.buyNowPrice = 400
        live.reserveMet = true
        let now = lot.now(live)
        #expect(MakeOffer.range(lot).min == 1 && MakeOffer.range(now).min == 151 && MakeOffer.range(now).max == 399 && now.reserveMet)
        #expect(lot.now(nil) == lot)
        // never an older copy than the one on the screen, or another listing's
        lot.rev = 3
        live.rev = 2
        #expect(lot.now(live) == lot)
        live.rev = 3
        #expect(lot.now(live).currentBid == 150)
        live.id = 2
        #expect(lot.now(live) == lot)
    }

    @Test func theCallsAreTheApis() async throws {
        let made = #"{"can":false,"min":1,"max":399,"stock":1,"used":1,"left":6,"offer":{"id":7,"amount":250,"quantity":1,"status":"open","ends_at":"2026-12-28T05:42:00Z"}}"#
        let fake = FakeAPI { r in r.path == "/api/seller/price-offer" && r.json?["op"]?.string == "accept" ? (200, #"{"id":7,"invoice_id":"inv-9"}"#) : (200, made) }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake)
        let mine = try await api.makeOffer(901, amount: 250, delivery: ["delivery": "pickup"])
        #expect(mine.left == 6 && mine.offer?.waiting == true)
        try await api.replyToOffer(901, op: "withdraw")
        #expect(try await api.answerOffer(7, op: "accept"))
        #expect(try await !api.answerOffer(7, op: "counter", amount: 320))
        try await api.takeOffers(901, on: false)
        let sent = fake.requests.map { "\($0.path) \($0.json?["op"]?.string ?? "")" }
        #expect(sent == ["/api/price-offer make", "/api/price-offer withdraw", "/api/seller/price-offer accept", "/api/seller/price-offer counter", "/api/seller/price-offer switch"])
        #expect(fake.requests[0].json?["amount"]?.jsNumber == 250 && fake.requests[0].json?["delivery"]?.string == "pickup" && fake.requests[3].json?["amount"]?.jsNumber == 320)
        #expect(fake.requests[4].json?["on"]?.bool == false && fake.requests[4].json?["lotId"]?.jsNumber == 901)
        // a refusal is thrown in the API's words, never swallowed
        let refused = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: FakeAPI { _ in (400, #"{"error":"That offer has run out."}"#) })
        await #expect(throws: (any Error).self) { try await refused.answerOffer(7, op: "accept") }
    }
}
