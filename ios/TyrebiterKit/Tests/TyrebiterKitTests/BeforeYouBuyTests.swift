import Foundation
import Testing
@testable import TyrebiterKit

/// Before you buy (migration 160): who can look at a listing and where they work, workshops near a place, and the vehicle
/// history reports a member has bought, word for word with the website's (tests/fixtures/words/app.json's "partnersFor",
/// "bookingPartners", "nearState", "reportGo", "workshopAway" and "workshopsFound"), and the API's answers. The Android
/// app's BeforeYouBuyTest reads the same.
struct BeforeYouBuyTests {
    private let site = URL(string: "https://tyrebiter.example")!
    private func words() throws -> BeforeYouBuyWords { try #require(try Fixture.shared().words.beforeYouBuy) }
    private func read<T: Decodable>(_ type: T.Type, _ json: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(json)) }
    private func strings(_ j: JSON?) -> [String] { if case let .array(a) = j { a.compactMap(\.string) } else { [] } }
    private func partners() throws -> [Partner] {
        struct Answer: Decodable { var partners: [Partner] }
        return try JSONDecoder().decode(Answer.self, from: Fixture.api("partners.json")).partners
    }

    @Test func whoCanLookAtIt() throws {
        let w = try words(), names = try #require(try Fixture.shared().words.background)
        let booking = MemberWordsTests.list("bookingPartners"), all = try booking.map { try read(Partner.self, $0["p"]) }
        #expect(booking.count >= 5)
        for c in MemberWordsTests.list("partnersFor") {
            let mine = BeforeYouBuyWords.partners(all, kind: try #require(c["kind"]?.string), state: c["state"]?.string, category: c["category"]?.string)
            #expect(mine.map(\.slug) == strings(c["out"]), "\(c)")
        }
        for (c, p) in zip(booking, all) {
            #expect(w.places(p) { names.place($0) } == c["places"]?.string, "\(c)")
            #expect(w.from(p) == c["from"]?.string, "\(c)")
            let facts: [JSON] = if case let .array(a) = c["facts"] { a } else { [] }
            #expect(w.facts(p) == facts.map { BeforeYouBuyWords.Fact(label: $0["label"]?.string ?? "?", value: $0["value"]?.string ?? "?") }, "\(c)")
        }
        #expect(BeforeYouBuyWords.partners(nil, kind: "inspection").isEmpty)
        #expect(BeforeYouBuyWords.link(Partner(kind: "inspection", slug: "sample-inspector-a", name: "A"), from: "inspections", lot: 12) == "/go/sample-inspector-a?lot=12&src=inspections")
        #expect(BeforeYouBuyWords.link(Partner(kind: "mechanic", slug: "sample-mechanics", name: "M"), from: "mechanics") == "/go/sample-mechanics?src=mechanics")
    }

    @Test func workshopsNearAPlace() throws {
        let w = try words()
        for c in MemberWordsTests.list("workshopAway") { #expect(w.away(c["km"]?.number ?? -1) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("workshopsFound") {
            #expect(w.found(Int(c["n"]?.number ?? -1), km: Int(c["km"]?.number ?? -1), near: c["place"]?.string ?? "") == c["out"]?.string, "\(c)")
        }
        for c in MemberWordsTests.list("nearState") { #expect(BeforeYouBuyWords.state(c["near"]?.string) == c["out"]?.string, "\(c)") }
        for c in MemberWordsTests.list("reportGo") { #expect(w.reportGo(c["price"]?.number ?? -1) == c["out"]?.string, "\(c)") }
        #expect(w.steps.count == 3 && w.steps.allSatisfy { !$0.title.isEmpty && !$0.text.isEmpty })
        #expect([w.note, w.mechanicNote].allSatisfy { $0.contains("we may be paid a commission") } && w.waitSeconds == 20 && w.features.count == 6)
        // every one of the screens' words is there
        #expect(["title", "lede", "ask", "auction", "where", "whereAll", "who", "noneAny", "off", "report", "reportGo", "mechanic"].allSatisfy { !w.inspections[$0].isEmpty })
        #expect(["title", "lede", "online", "onTyrebiter", "unknown", "store", "workshop", "off", "note"].allSatisfy { !w.mechanics[$0].isEmpty })
        #expect(["book", "find", "leaving", "example", "sponsored", "price", "report"].allSatisfy { !w.card[$0].isEmpty })
        #expect(["title", "mine", "mineLede", "empty", "emptyGo", "waiting", "slow", "failed", "pdf", "certificate", "invoice", "listing", "notFound"].allSatisfy { !w.reports[$0].isEmpty })
        #expect(["title", "inspection", "inspectionLine", "inspectionGo", "report", "reportLine"].allSatisfy { !w.rows[$0].isEmpty })
    }

    @Test func theApisAnswers() async throws {
        let shops = String(decoding: try Fixture.api("mechanics.json"), as: UTF8.self), api = FakeAPI { _ in (200, shops) }
        let found = try await TyrebiterAPI(site: site, transport: api).workshops(near: "Toowoomba, QLD 4350", within: "50")
        #expect(api.requests.last?.path == "/api/mechanics?near=Toowoomba%2C+QLD+4350&within=50")
        #expect(found.workshops?.map(\.slug) == ["range-autos", "highfields-mechanical"] && found.within == 50 && found.workshops?.last?.licence == "MVRL 12345")
        let nowhere = FakeAPI { _ in (200, #"{"within":null,"workshops":null}"#) }
        #expect(try await TyrebiterAPI(site: site, transport: nowhere).workshops(near: "Nowhere").workshops == nil)
        let all = try partners()
        // (one with nowhere to book is never shown)
        #expect(BeforeYouBuyWords.partners(all, kind: "inspection", state: "TAS", category: "cars").map(\.slug) == ["sample-inspector-a"])
        #expect(BeforeYouBuyWords.partners(all, kind: "inspection", state: "QLD", category: "trucks").map(\.slug) == ["sample-inspector-b"])
        #expect(BeforeYouBuyWords.partners(all, kind: "mechanic").map(\.slug) == ["sample-mechanics"])
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"vehicle":{"check":6.6,"report":24.95,"inspections":true,"mechanics":false}}"#.utf8))
        #expect(on.vehicle == AppConfig.Vehicle(check: 6.6, report: 24.95, inspections: true) && AppConfig().vehicle == nil)
        #expect(try JSONDecoder().decode(Profile.self, from: Data(#"{"reports":true}"#.utf8)).reports)
    }

    @Test func theReportsTheyveBought() async throws {
        let w = try words(), list = String(decoding: try Fixture.api("reports.json"), as: UTF8.self), doc = String(decoding: try Fixture.api("report.json"), as: UTF8.self)
        let api = FakeAPI { r in (200, r.path == "/api/reports" ? list : doc) }, client = TyrebiterAPI(site: site, transport: api)
        let mine = try await client.reports()
        #expect(mine.map(\.status) == ["waiting", "ready", "failed"] && mine.last?.sale?.refunded == true)
        #expect(mine.allSatisfy { !(w.reports.map("status")[$0.status] ?? "").isEmpty })
        let one = try await client.report("r1")
        #expect(one.status == "ready" && one.certificate && !one.foot.isEmpty && one.sale?.ref == "VS-00014" && one.lot == 10830 && api.requests.last?.path == "/api/reports/r1")
        #expect(one.sections.map(\.key) == ["stolen", "written", "owing", "registered", "km", "listings", "vehicle"])
        #expect(one.sections.map(\.look) == [.ok, .note, .ok, .ok, .ok, .none, .none] && one.sections.allSatisfy { !$0.title.isEmpty && !$0.says.isEmpty })
        // back from Stripe's page: the payment's recorded, and the report it bought
        let paid = FakeAPI { _ in (200, #"{"ok":true,"paid":true,"report":{"id":"abc","status":"ready"},"sale":{}}"#) }
        #expect(try await TyrebiterAPI(site: site, transport: paid).confirmReport(session: "cs_test_1") == "abc")
        #expect(paid.requests.last?.json == ["sessionId": "cs_test_1"] && paid.requests.last?.path == "/api/services/confirm")
        let check = FakeAPI { _ in (200, #"{"ok":true,"paid":true,"background":null}"#) }
        #expect(try await TyrebiterAPI(site: site, transport: check).confirmReport(session: "cs_test_2") == nil)
        _ = try await client.reportPDF("r1"); _ = try await client.reportCertificate("r1"); _ = try await client.serviceInvoice(14)
        #expect(api.requests.suffix(3).map(\.path) == ["/api/reports/r1/pdf", "/api/reports/r1/certificate", "/api/services/14/invoice"])
    }

    @Test func theWebsitesPagesOpenHere() {
        #expect(Route.fromLink("/account/reports") == .reports())
        #expect(Route.fromLink("https://tyrebiter.com.au/account/reports?session=cs_test_1") == .reports(session: "cs_test_1"))
        #expect(Route.fromLink("/account/reports?session=nope") == .reports())
        #expect(Route.fromLink("/account/reports/0f1e") == .report(id: "0f1e"))
        #expect(Route.fromLink("/inspections?lot=12") == .inspections(lot: 12) && Route.fromLink("/inspections") == .inspections())
        #expect(Route.fromLink("/mechanics?near=Toowoomba,%20QLD%204350&within=25") == .mechanics(near: "Toowoomba, QLD 4350", within: "25"))
        #expect(Route.fromLink("/mechanics") == .mechanics())
        // a history report is bought on the website, so its page is never the app's
        #expect(Route.fromLink("/history-report?lot=12") == nil)
        #expect(Route.report(id: "a").home == .account && Route.report(id: "a").menu == .reports())
        #expect(Route.mechanics().beside && Route.mechanics(near: "4350").menu == .mechanics() && !Route.inspections().beside)
    }
}
