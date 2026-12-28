import Foundation
import Testing
@testable import TyrebiterKit

/// Background checks on vehicle listings (migrations 157 and 159): the lines buyers and sellers read, word for word with
/// the website's (tests/fixtures/words/app.json's "background", "sellerBackground", "offerCheck", "planCheck",
/// "serviceWays", "recordDay" and "registrationLine"), the API's answers that carry one, and buying another, which is never
/// free. The Android app's BackgroundTest reads the same.
struct BackgroundTests {
    private func words() throws -> BackgroundWords { try #require(try Fixture.shared().words.background) }

    private func read<T: Decodable>(_ type: T.Type, _ json: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(json)) }

    @Test func whatBuyersRead() throws {
        let w = try words()
        let cases = MemberWordsTests.list("background")
        #expect(cases.count >= 16)
        for c in cases {
            let b = try read(Background.self, c["b"])
            let rows: [JSON] = if case let .array(a) = c["rows"] { a } else { [] }
            let mine = w.rows(b)
            #expect(mine.count == rows.count)
            for (row, want) in zip(mine, rows) {
                #expect(row.key == want["key"]?.string && row.label == want["label"]?.string && row.look.rawValue == want["look"]?.string, "\(row)")
                #expect(row.text == want["text"]?.string, "\(row)")
                #expect(row.help == want["help"]?.string, "\(row)")
            }
            #expect(w.whyNot(b) == c["why"]?.string, "\(b)")
            #expect(w.foot(b) == strings(c["foot"]), "\(b)")
            #expect(w.foot(b, sale: true) == strings(c["footSale"]), "\(b)")
            #expect(w.brief(of: b) == c["brief"]?.string, "\(b)")
            #expect(w.look(of: b).rawValue == c["look"]?.string, "\(b)")
        }
        #expect(w.rows(nil).isEmpty && w.whyNot(nil) == nil && w.foot(nil).isEmpty && w.brief(of: nil).isEmpty && w.look(of: nil) == .none)
        #expect(w.covers("cars") && w.covers("trailers") && !w.covers("boats") && !w.covers("car-parts") && !w.covers(nil))
        #expect(w["ppsrLink"] == "https://www.ppsr.gov.au" && w["title"] == "Background check" && !w.identity("vinHint").isEmpty && !w.sale("lead").isEmpty && !w.offer("seller").isEmpty)
    }

    @Test func whatItsSellerCanDo() throws {
        let w = try words()
        let cases = MemberWordsTests.list("sellerBackground")
        #expect(cases.count >= 18)
        for c in cases {
            let s = try read(SellerBackground.self, c["b"])
            let lines: [JSON] = if case let .array(a) = c["lines"] { a } else { [] }
            #expect(w.lines(s) == lines.map { SellerBackgroundLine(key: $0["key"]?.string ?? "?", text: $0["text"]?.string ?? "?") }, "\(s)")
            #expect(BackgroundWords.needsLook(s) == c["act"]?.bool, "\(s)")
            let check = c["check"]
            #expect(w.another(s) == AnotherCheck(go: check?["go"]?.string, price: check?["price"]?.number, why: check?["why"]?.string), "\(s)")
        }
        #expect(w.lines(nil).isEmpty && !BackgroundWords.needsLook(nil) && w.another(nil).go == nil)
    }

    @Test func whatsSaidBesideAnOffer() throws {
        let w = try words(), cases = MemberWordsTests.list("offerCheck")
        #expect(cases.count >= 60)
        for c in cases {
            let b = try read(Background.self, c["b"]), side = try #require(OfferSide(rawValue: c["who"]?.string ?? ""))
            #expect(w.offerLine(b, side) == c["out"]?.string, "\(b) \(side)")
        }
        #expect(w.offerLine(nil, .buyer) == nil)
    }

    @Test func whatAListingsPriceDoesAboutIt() throws {
        let w = try words(), cases = MemberWordsTests.list("planCheck")
        #expect(cases.count >= 7)
        for c in cases {
            var p: PlanChecks?
            if let given = c["p"], !given.isNull { p = try read(PlanChecks.self, given) }
            #expect(w.planLine(p, price: c["price"]?.number) == c["out"]?.string, "\(c)")
        }
    }

    @Test func whatCanPayForAnother() throws {
        let pay = try #require(try Fixture.shared().words.services), cases = MemberWordsTests.list("serviceWays")
        #expect(cases.count >= 60)
        func way(_ k: String?) -> PlanPay? { ["account": .account, "balance": .balance, "card": .newCard][k ?? ""] }
        for c in cases {
            let ways = try read(ServiceWays.self, c["w"]), due = try #require(c["due"]?.number)
            let chosen = ways.way(due, picked: way(c["picked"]?.string))
            #expect(chosen == way(c["way"]?.string), "\(c)")
            for k in ["account", "balance", "card"] { #expect(ways.can(due, way(k)!) == c["can"]?[k]?.bool, "\(k) \(c)") }
            #expect(pay.go(due, chosen) == c["go"]?.string, "\(c)")
        }
        // the card used last, unless it's run out; every way there is, cards only while they can be taken here
        let cards = try JSONDecoder().decode(ServiceWays.self, from: Data(#"{"balance":1,"ready":true,"cards":[{"id":5,"name":"Visa ending in 1111","exp_month":1,"exp_year":2026,"state":"expired"},{"id":6,"name":"Visa ending in 4242","exp_month":1,"exp_year":2030,"state":"ok"}]}"#.utf8))
        #expect(cards.way(6.6, picked: nil) == .saved(card: 6))
        #expect(cards.all(byCard: true) == [.balance, .saved(card: 6), .newCard] && cards.all(byCard: false) == [.balance])
    }

    @Test func theDaysAndItsRegistration() {
        for c in MemberWordsTests.list("recordDay") { #expect(BackgroundWords.day(c["when"]?.string) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("registrationLine") {
            #expect(Words.registrationLine(c["registration"]?.string, state: c["rego_state"]?.string, until: c["rego_expiry"]?.string) == c["out"]?.string, "\(c)")
        }
    }

    @Test func thePlanPickersPackagesAndExtras() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        let basic = try #require(sell.packages.first { $0.key == "basic" }), premium = try #require(sell.packages.first { $0.key == "premium" })
        // nothing said on anything but a vehicle, or while they're off
        #expect(sell.does(basic, checks: nil) == basic.does && sell.offered(checks: nil).map(\.key) == ["subtitle", "highlight", "feature"])
        #expect(sell.does(basic, checks: PlanChecks(owing: true)).last == basic.check && sell.does(premium, checks: PlanChecks(owing: true)).last == premium.check && basic.check != premium.check)
        #expect(sell.offered(checks: PlanChecks(owing: true)).map(\.key) == ["subtitle", "highlight", "feature", "owing"])
        // money owing can't be read: every package's is the same, and it isn't offered
        #expect(sell.does(premium, checks: PlanChecks(owing: false)).last == basic.check && sell.offered(checks: PlanChecks(owing: false)).count == 3)
        let v = try JSONDecoder().decode(PlanView.self, from: Data(#"{"lotId":7,"background":{"owing":true}}"#.utf8))
        #expect(v.checks?.owing == true)
        #expect(try JSONDecoder().decode(PlanView.self, from: Data(#"{"lotId":7,"background":null}"#.utf8)).checks == nil)
    }

    @Test func theApisAnswersCarryIt() throws {
        let listing = try TyrebiterAPI.parseListing(Fixture.api("lot-background.json"))
        let b = try #require(listing.background)
        #expect(b.state == "done" && !b.isStolen && b.recheck)
        #expect(listing.report == 24.95 && listing.inspect && listing.lot.postcode != nil)
        #expect(try words().rows(b).map(\.key) == ["stolen", "written", "registered", "owing"])
        #expect(listing.facts.regoPlate != nil)
        // a part has none, and an answer from before them reads as before
        #expect(try TyrebiterAPI.parseListing(Fixture.api("lot-buynow.json")).background == nil)
        struct Mine: Decodable { var listings: [MyListing] }
        let mine = try JSONDecoder().decode(Mine.self, from: Fixture.api("seller-background.json")).listings
        #expect(mine.contains { $0.background?.check.state == "done" } && mine.contains { $0.background?.canAddOwing == true })
        // another check can be bought for each, but the one with nothing to look up
        #expect(try mine.map { try words().another($0.background).price } == [6.6, 6.6, 6.6, 6.6, nil, 6.6])
        let plan = try JSONDecoder().decode(PlanView.self, from: Fixture.api("plan-background.json"))
        // listed already, so there's nothing to say about its price
        #expect(plan.checks?.owing == true && plan.checks?.price == 6.6 && plan.checks?.pays == nil)
        #expect(try words().planLine(plan.checks) == nil)
        let sale = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-background.json"))
        #expect(sale.background?.vin?.count == 17 && sale.background?.check.state == "done")
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"background":{"on":true,"owing":true}}"#.utf8))
        #expect(on.background && !AppConfig().background)
        #expect(try !JSONDecoder().decode(AppConfig.self, from: Data(#"{"background":null}"#.utf8)).background)
    }

    @Test func buyingAnother() async throws {
        let site = URL(string: "https://tyrebiter.example")!, said = String(decoding: try Fixture.api("service-check.json"), as: UTF8.self)
        let api = FakeAPI { _ in (200, said) }, client = TyrebiterAPI(site: site, transport: api)
        let bought = try await client.buyCheck(10834, how: .balance)
        #expect(bought.ok && bought.background?.checking == true && bought.sale?.ref == "VS-00012" && bought.sale?.amount == 6.6)
        // while it's on its way there's nothing to buy, and what's said is that it's being checked
        let w = try words()
        #expect(w.another(bought.background).go == nil && w.whyNot(bought.background?.check) == w["waiting"])
        #expect(api.requests.last?.json == ["kind": "check", "lotId": 10834, "method": "balance"] && api.requests.last?.path == "/api/services" && api.requests.last?.method == "POST")
        // each way to pay as the API reads it: a new card in Stripe's sheet, a saved one, a business's account
        let sheet = FakeAPI { _ in (200, #"{"clientSecret":"pi_1_secret","intentId":"pi_1"}"#) }, by = TyrebiterAPI(site: site, transport: sheet)
        let card = try await by.buyCheck(12, how: .newCard)
        #expect(!card.ok && card.clientSecret == "pi_1_secret" && card.intentId == "pi_1")
        #expect(sheet.requests.last?.json == ["kind": "check", "lotId": 12, "method": "card", "app": true])
        _ = try await by.buyCheck(12, how: .saved(card: 6))
        #expect(sheet.requests.last?.json == ["kind": "check", "lotId": 12, "method": "card", "card": 6, "app": true])
        _ = try await by.buyCheck(12, how: .account)
        #expect(sheet.requests.last?.json == ["kind": "check", "lotId": 12, "method": "account"])
        _ = try await client.confirmService("pi_1")
        #expect(api.requests.last?.json == ["intentId": "pi_1"] && api.requests.last?.path == "/api/services/confirm")
        let ways = FakeAPI { _ in (200, #"{"account":null,"autopay":{"on":true,"room":500},"balance":80,"cards":[],"ready":true}"#) }
        #expect(try await TyrebiterAPI(site: site, transport: ways).serviceWays().spendable == 580)
        // a second payment for one that's paid for goes straight back, and says so for good
        let back = FakeAPI { _ in (409, #"{"error":"It had been paid for already, so we've given that payment straight back.","code":"given_back"}"#) }
        do {
            _ = try await TyrebiterAPI(site: site, transport: back).confirmService("pi_2")
            Issue.record("it should have been refused")
        } catch let e as APIFailure { #expect(e.code == "given_back") }
    }

    private func strings(_ j: JSON?) -> [String] { if case let .array(a) = j { a.compactMap(\.string) } else { [] } }
}
