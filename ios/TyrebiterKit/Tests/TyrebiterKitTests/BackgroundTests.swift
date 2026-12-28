import Foundation
import Testing
@testable import TyrebiterKit

/// Background checks on vehicle listings (migration 157): the lines buyers and sellers read, word for word with the
/// website's (tests/fixtures/words/app.json's "background", "sellerBackground", "recordDay" and "registrationLine"), and
/// the API's answers that carry one. The Android app's BackgroundTest reads the same.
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
            let now = try #require(Words.instant(c["now"]?.string))
            let lines: [JSON] = if case let .array(a) = c["lines"] { a } else { [] }
            #expect(w.lines(s) == lines.map { SellerBackgroundLine(key: $0["key"]?.string ?? "?", text: $0["text"]?.string ?? "?") }, "\(s)")
            #expect(BackgroundWords.needsLook(s) == c["act"]?.bool, "\(s)")
            let again = w.canAsk(s, now: now)
            #expect(again.can == c["again"]?["can"]?.bool && again.why == c["again"]?["why"]?.string, "\(s)")
        }
        #expect(w.lines(nil).isEmpty && !BackgroundWords.needsLook(nil) && !w.canAsk(nil).can)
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
        #expect(b.state == "done" && !b.isStolen && b.isChecked)
        #expect(try words().rows(b).map(\.key) == ["stolen", "written", "registered", "owing"])
        #expect(listing.facts.regoPlate != nil)
        // a part has none, and an answer from before them reads as before
        #expect(try TyrebiterAPI.parseListing(Fixture.api("lot-buynow.json")).background == nil)
        struct Mine: Decodable { var listings: [MyListing] }
        let mine = try JSONDecoder().decode(Mine.self, from: Fixture.api("seller-background.json")).listings
        #expect(mine.contains { $0.background?.check.state == "done" } && mine.contains { $0.background?.canAddOwing == true })
        let sale = try JSONDecoder().decode(PurchaseDetail.self, from: Fixture.api("purchase-background.json"))
        #expect(sale.background?.vin?.count == 17 && sale.background?.check.state == "done")
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"background":{"on":true,"owing":true}}"#.utf8))
        #expect(on.background && !AppConfig().background)
        #expect(try !JSONDecoder().decode(AppConfig.self, from: Data(#"{"background":null}"#.utf8)).background)
    }

    @Test func askingForItAgain() async throws {
        let api = FakeAPI { r in
            (200, r.path.hasSuffix("/background") ? #"{"state":"done","stolen":false,"owing":null,"checking":true,"again_left":2,"open":true}"# : "null")
        }
        let client = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: api)
        let s = try #require(try await client.checkAgain(12))
        #expect(s.checking && s.againLeft == 2 && s.check.stolen == false)
        #expect(api.requests.last?.json?["lotId"]?.number == 12 && api.requests.last?.method == "POST")
    }

    private func strings(_ j: JSON?) -> [String] { if case let .array(a) = j { a.compactMap(\.string) } else { [] } }
}
