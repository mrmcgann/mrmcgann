import Foundation
import Testing
@testable import TyrebiterKit

/// A category from a listing's title (register section 105): what the API answers, what it fills in on the next step
/// (the website's fillFromTitle() and offerTitle(), word for word: tests/fixtures/words/app.json), and the words both apps
/// ship with. The Android app's TitleIdeasTest reads the same.
struct TitleIdeasTests {
    static func list(_ key: String) -> [JSON] { SellingTests.list(key) }
    static func fill(_ j: JSON?) -> [String: String] {
        var out: [String: String] = [:]
        for k in TitleSays.fills { if let v = j?[k]?.string { out[k] = v } }
        return out
    }

    @Test func whatTheAPISaysAboutATitle() async throws {
        let answer = String(decoding: try Fixture.api("listing-category.json"), as: UTF8.self)
        let fake = FakeAPI { _ in (200, answer) }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake)
        let says = try await api.titleCategory("2018 Toyota HiLux canopy")
        #expect(says.title == "2018 Toyota HiLux canopy")
        #expect(says.ideas == [CategoryIdea(category: "car-parts", kind: "exterior"), CategoryIdea(category: "cars", kind: "ute")])
        #expect(says.year == "2018" && says.make == "Toyota" && says.model == "HiLux")
        #expect(fake.requests.last?.path == "/api/listings/category" && fake.requests.last?.json == ["title": "2018 Toyota HiLux canopy"])
        // a title that says nothing
        let none = try JSONDecoder().decode(TitleSays.self, from: Data(#"{"ideas":[],"year":"","make":"","model":""}"#.utf8))
        #expect(none == TitleSays())
    }

    @Test func whatItFillsInIsTheWebsites() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        #expect(Self.list("fillFromTitle").count >= 9)
        for c in Self.list("fillFromTitle") {
            var form = ListingForm()
            for k in ["category", "year", "make", "model"] { if let v = c["form"]?[k]?.string { form.set(k, v) } }
            let s = Self.fill(c["says"])
            let says = TitleSays(year: s["year"] ?? "", make: s["make"] ?? "", model: s["model"] ?? "")
            let filled = form.fill(from: says, before: Self.fill(c["before"]), asks: Set((sell.fields[form.category] ?? []).map(\.key)))
            #expect(filled == Self.fill(c["filled"]), "\(c)")
            for k in TitleSays.fills { #expect(form.text(k) == c["out"]?[k]?.string, "\(k) \(c)") }
            #expect(form.filledIn(filled) == c["shown"]?.bool, "\(c)")
        }
    }

    @Test func aTitleIsOnlyOfferedWhileTheirsLeavesSomethingOut() {
        #expect(Self.list("offerTitle").count >= 12)
        for c in Self.list("offerTitle") {
            let f = c["form"]
            let t = { (k: String) in f?[k]?.string ?? "" }
            let got = Words.offerTitle(t("title"), year: t("year"), make: t("make"), model: t("model"), variant: t("variant"), parts: t("category") == "car-parts")
            #expect(got == c["out"]?.string, "\(c)")
        }
    }

    @Test func theWordsTheAppShipsWith() throws {
        let shared = try Fixture.shared()
        let sell = try #require(shared.words.sell)
        #expect(sell.list["whatHint"] == "The one buyers see in search. Type it and we'll suggest a category.")
        #expect(sell.list["ideas"] == "Suggested categories" && sell.list["orChoose"] == "Or choose a category" && sell.list["chooseOther"] == "Choose a different category")
        #expect(sell.list["fromTitle"] == "We've filled in what your title says. Check it's right.")
        // a ute's own picture, and one for every kind it names
        #expect(sell.kindArt["ute"] == "ute" && sell.kindArt["van"] == "van")
        for k in sell.kindArt.keys { #expect(sell.kinds["cars"]?.contains { $0.value == k } == true) }
    }
}
