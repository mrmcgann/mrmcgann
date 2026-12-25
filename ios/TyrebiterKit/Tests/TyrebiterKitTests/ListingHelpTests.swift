import Foundation
import Testing
@testable import TyrebiterKit

/// Help writing a listing (register section 92): "Write it for me"'s words and what each category's seller can pick, word
/// for word with the website's describeTagsFor(), and the price guide's lines and suggestion, word for word with its
/// priceGuideView() (tests/fixtures/words/app.json); the API's answers and the app config saying it's set up. The Android
/// app's ListingHelpTest reads the same.
struct ListingHelpTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func whatEachCategorysSellerCanPickIsTheWebsites() throws {
        let shared = try Fixture.shared()
        let w = try #require(shared.words.listHelp).describe
        let sold = shared.categories.map(\.key)
        #expect(w["open"] == "Write it for me" && w["use"] == "Use this description" && w.limits.tags == 8 && w.limits.notes == 500)
        #expect(w.said["failed"]?.hasPrefix("We couldn't write a description just now.") == true)
        #expect(Self.list("describeTags").count >= 16)
        for c in Self.list("describeTags") {
            let cat = c["cat"]?.string ?? ""
            let got = w.groups(for: cat, sold: sold).map { g -> JSON in ["key": .string(g.key), "tags": .array(g.tags.map { JSON.string($0.key) })] }
            #expect(JSON.array(got) == c["out"], "\(cat)")
        }
    }

    @Test func pickingKeepsOneConditionAndEightAtMost() throws {
        let shared = try Fixture.shared()
        let w = try #require(shared.words.listHelp).describe
        let sold = shared.categories.map(\.key)
        let groups = w.groups(for: "cars", sold: sold)
        let condition = try #require(groups.first { $0.key == "condition" })
        let history = try #require(groups.first { $0.key == "history" })
        var picked = w.pick("good", in: condition, picked: [])
        picked = w.pick("excellent", in: condition, picked: picked)
        #expect(picked == ["excellent"])
        picked = w.pick("excellent", in: condition, picked: picked)
        #expect(picked.isEmpty)
        for k in ["good", "owner", "service", "serviced", "tyres", "covered", "smoke"] { picked = w.pick(k, in: k == "good" ? condition : history, picked: picked) }
        let use = try #require(groups.first { $0.key == "use" })
        picked = w.pick("family", in: use, picked: picked)
        #expect(picked.count == 8)
        // a ninth changes nothing, but another condition takes the first one's place
        #expect(w.pick("first", in: use, picked: picked) == picked)
        #expect(w.pick("wear", in: condition, picked: picked).contains("wear") && !w.pick("wear", in: condition, picked: picked).contains("good"))
        // what's sent is in the panel's order, only what the category offers
        #expect(w.keys(picked.union(["fishing"]), category: "cars", sold: sold) == ["good", "owner", "service", "serviced", "tyres", "covered", "smoke", "family"])
        // a category and a title first, and short notes
        var form = ListingForm(["category": "cars", "title": "Ute"])
        #expect(w.problem(form, picked: [], notes: "", sold: sold) == w.said["details"])
        form.set("title", "2018 Toyota HiLux SR5")
        #expect(w.problem(form, picked: [], notes: "", sold: sold) == nil)
        #expect(w.problem(form, picked: [], notes: String(repeating: "x", count: 501), sold: sold) == w.said["notes"])
    }

    @Test func theGuidesLinesAreTheWebsites() throws {
        let w = try #require(try Fixture.shared().words.listHelp).guide
        #expect(w["title"] == "Price guide" && w.limits.least == 5)
        #expect(Self.list("priceGuideView").count >= 20)
        for c in Self.list("priceGuideView") {
            var g: PriceGuide?
            if let raw = c["g"], raw != .null { g = try JSONDecoder().decode(PriceGuide.self, from: JSONEncoder().encode(raw)) }
            let got = GuideLines.view(g, sale: c["sale"]?.string ?? "", words: w)
            let out = c["out"]
            #expect(JSON.array(got.lines.map(JSON.string)) == out?["lines"], "\(c)")
            if let use = out?["use"], use != .null {
                #expect(got.use == GuideUse(key: use["key"]?.string ?? "", amount: use["amount"]?.number ?? -1, label: use["label"]?.string ?? ""), "\(c)")
            } else {
                #expect(got.use == nil, "\(c)")
            }
        }
    }

    @Test func theAnswersDecodeAndTheAppConfigSaysWhetherItsSetUp() throws {
        let json = #"{"parts":false,"how":"near","sold":{"n":5,"low":19000,"mid":20000,"high":22000},"auctions":{"sold":5,"start":10000,"closed":7},"for_sale":{"n":5,"low":22000,"high":24000},"search":"/auctions?cat=cars&make=Toyota&model=HiLux","closed":"/auctions?cat=cars&make=Toyota&model=HiLux&view=closed"}"#
        let g = try JSONDecoder().decode(PriceGuide.self, from: Data(json.utf8))
        #expect(g.sold?.mid == 20000 && g.auctions?.start == 10000 && g.forSale?.n == 5 && g.hasSimilar)
        #expect(g.search == "/auctions?cat=cars&make=Toyota&model=HiLux")
        let details = try JSONDecoder().decode(PriceGuide.self, from: Data(#"{"why":"details","parts":true}"#.utf8))
        #expect(details.why == "details" && details.parts && !details.hasSimilar && details.search == nil)
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{},"describe":true}"#.utf8))
        #expect(on.describe)
        let off = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.0.0","android":"1.0.0"},"stores":{}}"#.utf8))
        #expect(!off.describe)
    }
}
