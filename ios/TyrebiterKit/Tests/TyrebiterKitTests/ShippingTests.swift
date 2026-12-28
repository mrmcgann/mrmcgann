import Foundation
import Testing
@testable import TyrebiterKit

/// Shipping, the reference site's way (migration 90): the lines held to the website's (app.json's shipTotal, shippingCell,
/// shipTo, deliverySent and delivery cases), the shared words, the choice as the buyer makes it, and the listing, the
/// buyer's purchase and the seller's sale as the API sends them (tests/fixtures/api/lot-shipping.json,
/// lot-me-shipping.json, purchase-shipping.json, purchase-shipping-later.json and seller-shipping.json).
struct ShippingTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    /// A choice as a case writes it (its cost a number, or text as the seller typed it).
    static func choice(_ j: JSON?) -> DeliveryChoice? {
        guard let j, !j.isNull else { return nil }
        let cost: Double? = j["cost"].flatMap { $0.isNull ? nil : $0.jsNumber }
        return DeliveryChoice(key: j["key"]?.string ?? "", kind: j["kind"]?.string ?? "", label: j["label"]?.string ?? "", cost: cost, per: j["per"]?.string)
    }

    static func address(_ j: JSON?) -> ShipTo {
        ShipTo(name: j?["name"]?.string ?? "", line1: j?["line1"]?.string ?? "", line2: j?["line2"]?.string, suburb: j?["suburb"]?.string ?? "",
               state: j?["state"]?.string ?? "", postcode: j?["postcode"]?.string ?? "")
    }

    @Test func theLinesAreTheWebsites() throws {
        let words = try #require(try Fixture.shared().words.buy).delivery
        #expect(Self.list("shipTotal").count == 9)
        for c in Self.list("shipTotal") {
            let got = Words.shipTotal(Self.choice(c["choice"]), quantity: Int(c["quantity"]?.jsNumber ?? 1))
            #expect(got == c["out"].flatMap { $0.isNull ? nil : $0.jsNumber }, "\(c)")
        }
        #expect(Self.list("shippingCell").count == 11)
        for c in Self.list("shippingCell") {
            let shipping: Double? = c["shipping"].flatMap { $0.isNull ? nil : $0.jsNumber }
            let got = Words.shippingCell(Self.choice(c["choice"]), shipping: shipping, quantity: Int(c["quantity"]?.jsNumber ?? 1), note: c["note"]?.string, words: words)
            #expect(got == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("shipTo").count == 10)
        for c in Self.list("shipTo") {
            let a = Self.address(c["address"])
            #expect(Words.shipToProblem(a) == c["problem"]?.string, "\(c)")
            let clean = Words.cleanShipTo(a)
            #expect(clean == Self.address(c["clean"]), "\(c)")
            #expect(Words.shipToLine(clean) == c["line"]?.string, "\(c)")
        }
        for c in Self.list("deliverySent") { #expect(Words.deliverySent(c["amount"]?.jsNumber ?? 0) == c["out"]?.string) }
    }

    /// Sending it on time (migration 95): app.json's toSend cases (My listings' "To send": late, then due today, then by
    /// its day; a Buy Now only listing's purchases each once), and where it's up to as the API sends it with a sale.
    @Test func sendingOnTime() throws {
        let cases = Self.list("toSend")
        #expect(cases.count == 3)
        for c in cases {
            let rows = try JSONDecoder().decode([MyListing].self, from: try JSONEncoder().encode(try #require(c["rows"])))
            let got = Words.toSendList(rows).map { "\($0.lot)|\($0.what)|\($0.invoice)|\($0.ref)|\($0.state)|\($0.sendBy)|\($0.courier ?? "")" }
            guard case let .array(want)? = c["out"] else { Issue.record("no out"); continue }
            #expect(got == want.map { "\(Int($0["lot"]?.jsNumber ?? 0))|\($0["what"]?.string ?? "")|\($0["invoice"]?.string ?? "")|\($0["ref"]?.string ?? "")|\($0["state"]?.string ?? "")|\($0["sendBy"]?.string ?? "")|\($0["courier"]?.string ?? "")" }, "\(c)")
        }
        let sale = try JSONDecoder().decode(SellerSale.self, from: Data(#"{"invoice":"i","ref":"TB-1","price":60,"status":"paid","send_by":"2026-12-23","send_state":"late"}"#.utf8))
        #expect(sale.sendState == "late" && Words.sendByLine(sale.sendBy, seller: true, state: sale.sendState)?.hasPrefix("Late: it was due to be sent by Wednesday 23 December.") == true)
        let words = try #require(try Fixture.shared().words.buy).delivery
        #expect(words["contactUs"] == "Contact us")
        #expect(Words.sendByLine("2026-12-23", seller: false, state: "late") == "It was due to be sent by Wednesday 23 December and isn't marked as sent yet. Ask the seller what's happening.")
        #expect(try Fixture.shared().words.mine?.words["toSend"] == "To send")
    }

    /// Problems with a trade (migration 96): app.json's cancelLine, cancelledLine, refundLine and disputeLine cases, the
    /// purchase and the sale as the API sends a cancelled one, and the shared words.
    @Test func problemsWithATrade() throws {
        #expect(Self.list("cancelLine").count == 6)
        for c in Self.list("cancelLine") {
            #expect(Words.cancelLine(from: c["from"]?.string, can: c["can"]?.bool ?? false, seller: c["seller"]?.bool ?? false) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("cancelledLine").count == 14)
        for c in Self.list("cancelledLine") {
            #expect(Words.cancelledLine(day: c["day"]?.string, by: c["by"]?.string, seller: c["seller"]?.bool ?? false, reason: c["reason"]?.string) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("refundLine").count == 6)
        for c in Self.list("refundLine") {
            let total = c["total"].flatMap { $0.isNull ? nil : $0.jsNumber }
            #expect(Words.refundLine(total: total, refundedDay: c["day"]?.string, seller: c["seller"]?.bool ?? false) == c["out"]?.string, "\(c)")
        }
        let words = try #require(try Fixture.shared().words.buy)
        #expect(Self.list("disputeLine").count == 8)
        for c in Self.list("disputeLine") {
            let d = try c["dispute"].flatMap { $0.isNull ? nil : try JSONDecoder().decode(DisputeSummary.self, from: try JSONEncoder().encode($0)) }
            #expect(Words.disputeLine(d, seller: c["seller"]?.bool ?? false, words: words.dispute) == c["out"]?.string, "\(c)")
        }
        #expect(words.cancel["button"] == "Cancel the sale" && words.cancel["confirmLead"].contains("{total}") && words.dispute["file"] == "File a dispute report")
        #expect(words.dispute.reasons.count == 6 && words.dispute.outcomes.count == 5)
        let p = try JSONDecoder().decode(PurchaseDetail.self, from: Data(#"""
            {"purchase":{"id":"i","ref":"TB-1","lot_id":7,"status":"cancelled","price":60},"lot":{"title":"Horn"},
             "contacts":{"status":"cancelled","cancelled_by":"buyer","cancelled_day":"2027-01-12","refund_due":75,"refunded_day":null,"can_cancel":false,
              "dispute":{"id":41,"status":"open","reason":"no_refund","day":"2027-01-15","closed_day":null},"dispute_until":"2099-01-01T00:00:00+10:00"}}
            """#.utf8))
        #expect(p.cancelledBy == "buyer" && p.refundDue == 75 && p.dispute?.id == 41 && p.dispute?.open == true && !p.canFileDispute())
        let s = try JSONDecoder().decode(SellerSale.self, from: Data(#"{"invoice":"i","ref":"TB-1","price":60,"status":"paid","send_state":"late","cancel_from":"2027-01-12","can_cancel":true}"#.utf8))
        #expect(s.canCancel && s.cancelFrom == "2027-01-12" && !s.cancelled)
    }

    /// Delivery times and sending it (migration 93): app.json's dispatch, arrive, sendBy, tracking and shipTimes cases, the
    /// courier's and tracking number's checks in the shared words, and a choice's days and estimated delivery as the API sends them.
    @Test func deliveryTimes() throws {
        #expect(Self.list("dispatch").count == 7)
        for c in Self.list("dispatch") {
            let got = Words.dispatchLine(handling: c["handling"].flatMap { $0.isNull ? nil : $0.jsNumber }, cutoff: c["cutoff"]?.string, zone: c["zone"]?.string ?? "")
            #expect(got == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("arrive").count == 5)
        for c in Self.list("arrive") {
            var arrive: [String?]? = nil
            if case let .array(a)? = c["arrive"] { arrive = a.map { $0.isNull ? nil : $0.string } }
            #expect(Words.arriveLine(arrive) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("sendBy").count == 11)
        for c in Self.list("sendBy") { #expect(Words.sendByLine(c["day"]?.string, seller: c["seller"] == true, state: c["state"]?.string) == c["out"]?.string, "\(c)") }
        for c in Self.list("tracking") { #expect(Words.trackingLine(courier: c["courier"]?.string, number: c["number"]?.string) == c["out"]?.string, "\(c)") }
        for c in Self.list("shipTimes") { #expect(Words.shipTimeLabel(c["key"]?.string) == c["label"]?.string, "\(c)") }
        let words = try #require(try Fixture.shared().words.buy).delivery
        #expect(Words.sentProblem(courier: "Aus Post!!", number: "", words: words) == "Give the courier's name in up to 40 letters and numbers.")
        #expect(Words.sentProblem(courier: "Australia Post", number: "33 ABC 1234", words: words) == nil)
        #expect(Words.sentProblem(courier: "", number: String(repeating: "A", count: 41), words: words) == "Give the tracking number in up to 40 letters and numbers.")
        let choice = try JSONDecoder().decode(DeliveryChoice.self, from: Data(#"{"key":"ship:0","kind":"ship","label":"Courier","cost":15,"days":[2,5],"arrive":["2026-12-29","2027-01-04"]}"#.utf8))
        #expect(choice.days == [2, 5] && Words.arriveLine(choice.arrive) == "Estimated delivery: Tuesday 29 December to Monday 4 January")
    }

    @Test func byDestination() throws {
        // where a shipping option delivers to, in words, for every one (migration 94)
        for c in Self.list("costText") { #expect(Words.costText(c["cost"]?.number) == c["out"]?.string, "\(c)") }
        #expect(Self.list("shipPlace").count == 13)
        for c in Self.list("shipPlace") {
            let code = c["code"].flatMap { $0.isNull ? nil : $0.string }
            #expect(Words.shipPlace(code) == c["place"]?.string && Words.shipDestName(code) == c["name"]?.string && Words.destOnly(code) == c["only"]?.string, "\(c)")
        }
        for c in Self.list("reach") {
            let ch = c["choice"]
            #expect(Words.reachProblem(kind: ch?["kind"]?.string, to: ch?["to"]?.string, state: c["state"]?.string) == c["out"]?.string, "\(c)")
        }
        // a search result's shipping lines for where the buyer's delivering to
        #expect(Self.list("cardShipping").count == 18)
        for c in Self.list("cardShipping") {
            let l = c["lot"]
            var shipping: [ShipOption] = []
            if case let .array(a)? = l?["shipping"] {
                shipping = a.map { ShipOption(label: $0["label"]?.string ?? "", cost: $0["cost"] ?? .null, to: $0["to"].flatMap { $0.isNull ? nil : $0.jsString }) }
            }
            var times: [String?] = []
            if case let .array(a)? = l?["ship_times"] { times = a.map { $0.string } }
            let got = l == nil || l == .null ? nil : Words.cardShipping(status: l?["status"]?.string, pickup: l?["pickup"]?.string, shipFree: l?["ship_free"] == true,
                                                          shipping: shipping, shipArrange: l?["ship_arrange"] == true,
                                                          shipHandling: l?["ship_handling"].flatMap { $0.isNull ? nil : $0.jsNumber }, shipTimes: times,
                                                          state: c["state"]?.string)
            let want = c["out"].flatMap { $0.isNull ? nil : CardShipping(line: $0["line"]?.string ?? "", eta: $0["eta"]?.string, free: $0["free"] == true) }
            #expect(got == want, "\(c)")
        }
        // a card carries what it needs, and the choice where it goes; an address must fit an option for one state
        let card = try JSONDecoder().decode(CardLot.self, from: Data(#"{"id":7,"title":"Wiper blade","status":"live","category":"car-parts","pickup":"allowed","shipping":[{"label":"Courier","cost":15,"to":"AU"},{"label":"Brisbane metro","cost":8,"to":"QLD"}],"ship_handling":2,"ship_times":["2-5","1-2"]}"#.utf8))
        #expect(Words.cardShipping(card, state: "QLD") == CardShipping(line: "$8 shipping to Queensland", eta: "Expected delivery in 3–4 business days", free: false))
        #expect(Words.cardShipping(card, state: nil)?.line == "Shipping from $8")
        let choice = try JSONDecoder().decode(DeliveryChoice.self, from: Data(#"{"key":"ship:1","kind":"ship","label":"Brisbane metro","cost":8,"to":"QLD"}"#.utf8))
        #expect(choice.to == "QLD")
        let words = try #require(try Fixture.shared().words.buy)
        var d = DeliveryDraft()
        d.key = "ship:1"
        d.address = ShipTo(name: "Mel Ship", line1: "3 Example Rd", suburb: "Newtown", state: "NSW", postcode: "2042")
        #expect(d.problem([choice], words: words.delivery) == "That shipping option only delivers to Queensland.")
        d.address.state = "QLD"
        #expect(d.problem([choice], words: words.delivery) == nil)
        #expect(words.deliverTo["label"] == "Delivering to" && words.cardShip["available"] == "Shipping available" && words.shipDests.first == "AU" && words.shipDests.count == 9)
    }

    @Test func theSharedWords() throws {
        let words = try Fixture.shared().words
        let buy = try #require(words.buy)
        #expect(buy.delivery["title"] == "How do you want to get it?" && buy.delivery["total"] == "Total to pay the seller" && !buy.delivery["addressNote"].isEmpty)
        #expect(buy.ship["free"] == "Free shipping Australia-wide" && buy.ship["freeTag"] == "Free shipping")
        let sell = try #require(words.sell)
        #expect(sell.shipModes.map(\.value) == ["free", "costs", "later", "none"] && sell.shipPers.map(\.value) == ["item", "order"] && sell.shipMax == 10)
        #expect(sell.blank["ship_free"] == false && sell.blank["ship_per"]?.string == "item")
        #expect(sell.step("delivery") == "Shipping & payment")
    }

    @Test func theSellersFormChoosesOneWay() {
        var f = ListingForm(["ship_free": false, "ship_arrange": false, "shipping": .array([])])
        #expect(f.shipMode == "none")
        f.setShipMode("costs")
        #expect(f.shipMode == "costs" && f.shipping.count == 1)
        f.setShipMode("free")
        #expect(f.shipMode == "free" && f.shipping.isEmpty && !f.flag("ship_arrange"))
        f.setShipMode("later")
        #expect(f.shipMode == "later" && !f.flag("ship_free"))
    }

    @Test func theBuyersChoice() {
        let choices = [DeliveryChoice(key: "pickup", kind: "pickup", label: "Pick-up from Eagle Farm, QLD", cost: 0),
                       DeliveryChoice(key: "ship:0", kind: "ship", label: "Courier Australia-wide", cost: 25, per: "item")]
        let words = WordSet(text: ["chooseFirst": "Choose how you want to get it."])
        var d = DeliveryDraft()
        d.start(choices, last: ShipTo(name: "Mel Hollis", line1: "12 Example St", suburb: "Paddington", state: "QLD", postcode: "4064"))
        #expect(d.key == nil && d.problem(choices, words: words) == "Choose how you want to get it.")
        d.key = "ship:0"
        #expect(d.problem(choices, words: words) == nil)
        #expect(d.body(choices)["delivery"] == "ship:0" && d.body(choices)["shipTo"]?["suburb"] == "Paddington")
        d.address.postcode = "40"
        #expect(d.problem(choices, words: words) == "Add the 4-digit postcode.")
        d.key = "pickup"
        #expect(d.problem(choices, words: words) == nil && d.body(choices)["shipTo"] == nil)
        var one = DeliveryDraft()
        one.start([choices[0]], last: nil)
        #expect(one.key == "pickup")
    }

    @Test func asTheAPISendsIt() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-shipping.json"))
        #expect(l.delivery.map(\.key) == ["pickup", "ship:0", "ship:1", "later"] && l.delivery[1].per == "item" && l.delivery[2].cost == 8.5 && l.delivery[3].cost == nil)
        #expect(!l.trade.shipFree && l.trade.shipPer == "item")
        let lines = Words.deliveryLines(pickup: l.trade.pickup, shipping: l.trade.shipping, shipArrange: l.trade.shipArrange, shipFree: l.trade.shipFree,
                                        shipPer: l.trade.shipPer, method: "buynow", quantity: Double(l.lot.quantity), suburb: l.lot.suburb, state: l.lot.state)
        #expect(lines == ["Pick-up from Eagle Farm, QLD", "Courier Australia-wide: $25 each", "Brisbane metro: $8.50 each",
                          "Shipping arranged after the sale: the seller sends you the cost"])
        struct Me: Decodable { var state: LotMe? }
        let me = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-shipping.json")).state)
        #expect(me.shipTo?.suburb == "Paddington")

        let words = try #require(try Fixture.shared().words.buy).delivery
        let p = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-shipping.json"))
        #expect(p.delivery?.kind == "ship" && p.shipping == 75 && p.total == 942 && p.toPay == 942 && p.shipTo?.postcode == "4064" && p.choices.isEmpty)
        #expect(Words.shippingCell(p.delivery, shipping: p.shipping, quantity: p.purchase.quantity, note: p.shipNote, words: words) == "$75 ($25 each)")
        #expect(Words.purchasePay(p.who, price: p.toPay, by: nil) == "Pay Hal Pickering $942.")
        let later = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-shipping-later.json"))
        #expect(later.delivery?.kind == "later" && later.shipping == 35.5 && later.shipNote == "Courier, tracked" && later.total == 613.5)
        #expect(Words.shippingCell(later.delivery, shipping: later.shipping, quantity: later.purchase.quantity, note: later.shipNote, words: words) == "$35.50 (Courier, tracked)")

        struct Answer: Decodable { var listings: [MyListing]? }
        let mine = try #require(try JSONDecoder().decode(Answer.self, from: Fixture.api("seller-shipping.json")).listings?.first)
        #expect(mine.sales.count == 2)
        let laterSale = try #require(mine.sales.first?.sale)
        #expect(laterSale.shipsLater && laterSale.shipping == 35.5 && laterSale.total == 613.5 && Words.shipToLine(laterSale.shipTo) == "Mel Hollis, 12 Example St, Paddington QLD 4064")
        let courier = try #require(mine.sales.last?.sale)
        #expect(courier.delivery?.label == "Courier Australia-wide" && courier.total == 942 && !courier.shipsLater)
    }

    @Test func buyingWithAWayToGetIt() async throws {
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("POST", "/api/buy-now"): return (200, #"{"invoiceId":"00000000-0000-4000-8000-0000000000d3"}"#)
            case ("POST", "/api/purchase"), ("POST", "/api/seller/sale"): return (200, #"{"ok":true}"#)
            default: return (404, "{}")
            }
        }
        let api = SignInTests.api(fake)
        let choices = [DeliveryChoice(key: "ship:0", kind: "ship", label: "Courier Australia-wide", cost: 25, per: "item")]
        var d = DeliveryDraft()
        d.start(choices, last: ShipTo(name: "Mel Hollis", line1: "12 Example St", suburb: "Paddington", state: "qld", postcode: "4064"))
        _ = try await api.buyNow(10770, quantity: 3, delivery: d.body(choices))
        let sent = try #require(fake.requests.first { $0.path == "/api/buy-now" }?.json)
        #expect(sent["delivery"] == "ship:0" && sent["quantity"] == 3 && sent["shipTo"]?["state"] == "QLD")
        try await api.chooseDelivery("inv-4", body: ["delivery": "later"])
        #expect(fake.requests.last?.json?["action"] == "delivery" && fake.requests.last?.json?["invoiceId"] == "inv-4")
        try await api.sendShipping("inv-4", amount: 35.5, note: "Courier, tracked")
        #expect(fake.requests.last?.json?["action"] == "shipping" && fake.requests.last?.json?["amount"] == 35.5)
    }

    /// Combined shipping, a shipping template's (migration 92): its line on the listing, offered only with another
    /// purchase from the seller on its way, sent without an address, and a purchase sent with it (lot-combine.json,
    /// lot-me-combine.json, purchase-combine.json).
    @Test func combinedShipping() throws {
        let words = try #require(try Fixture.shared().words.buy).delivery
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-combine.json"))
        #expect(l.delivery.map(\.key) == ["pickup", "ship:0", "ship:1", "combine", "later"] && l.trade.shipCombine == 2)
        let combine = try #require(l.delivery.first { $0.kind == "combine" })
        #expect(combine.label == "Combine with another item you've bought from this seller" && combine.per == "item")
        let lines = Words.deliveryLines(pickup: l.trade.pickup, shipping: l.trade.shipping, shipArrange: l.trade.shipArrange, shipFree: l.trade.shipFree,
                                        shipPer: l.trade.shipPer, method: "buynow", quantity: Double(l.lot.quantity), suburb: l.lot.suburb, state: l.lot.state,
                                        shipCombine: l.trade.shipCombine)
        #expect(lines[3] == "Combined shipping, with another item from this seller: $2 each")
        #expect(Words.shippingCell(combine, shipping: Words.shipTotal(combine, quantity: 3), quantity: 3, words: words) == "$6 ($2 each)")

        // only with another purchase on its way: why not, or what it goes with; never an address
        #expect(Words.combineWith(nil, words: words) == "Only once you've bought another item from this seller that's being sent to you and isn't paid for yet.")
        struct Me: Decodable { var state: LotMe? }
        let me = try #require(try JSONDecoder().decode(Me.self, from: Fixture.api("lot-me-combine.json")).state)
        let with = try #require(me.combine)
        #expect(with.ref == "TB-10432" && Words.combineWith(with, words: words) == "It's sent with your Narva spotlights, pair (TB-10432), to Mel Hollis, 12 Example St, Paddington QLD 4064.")
        var d = DeliveryDraft()
        d.start(l.delivery, last: nil)
        d.key = "combine"
        #expect(d.problem(l.delivery, words: words, combine: nil) == words["combineOnly"])
        #expect(d.problem(l.delivery, words: words, combine: with) == nil)
        #expect(d.body(l.delivery) == ["delivery": "combine"])

        // a purchase sent with it
        let p = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-combine.json"))
        #expect(p.delivery?.kind == "combine" && p.delivery?.with == "TB-10432" && p.delivery?.withTitle == "Narva spotlights, pair" && p.shipping == 6 && p.total == 873)
        #expect(Words.shippingCell(p.delivery, shipping: p.shipping, quantity: p.purchase.quantity, note: p.shipNote, words: words) == "$6 ($2 each)")
    }
}
