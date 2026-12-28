import Foundation
import Testing
@testable import TyrebiterKit

/// How an asking price shows (migration 164; register section 118): plus GST never by itself, the full price always beside it,
/// and nothing at all for one on application. Word for word with the website's src/lib/priceWays.ts
/// (tests/fixtures/words/app.json), and read from the API's own answers. The Android app's PriceWaysTest reads the same.
struct PriceWaysTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func strings(_ j: JSON?) -> [String] { if case let .array(a)? = j { return a.compactMap(\.string) }; return [] }

    @Test func thePricesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.buy).priceWays
        let step = try #require(shared.words.sell).priceStep
        #expect(Self.list("askingView").count >= 10 && Self.list("gst").count >= 12 && Self.list("beforeGst").count >= 7 && Self.list("priceTypes").count >= 60)
        for c in Self.list("askingView") {
            let l = try #require(c["l"]), out = try #require(c["out"])
            let v = PriceWays.view(l["price_type"]?.string, asking: l["asking_price"]?.number, start: l["start_price"]?.number, words: words)
            #expect(v == AskingView(onApplication: out["poa"] == true, price: out["price"]?.string ?? "", full: out["full"]?.string), "\(c)")
            #expect(v.short == c["short"]?.string, "\(c)")
            #expect(PriceWays.text(v, near: false, words: words) == c["text"]?.string, "\(c)")
            #expect(PriceWays.text(v, near: l["near_offer"] == true, words: words) == c["near"]?.string, "\(c)")
        }
        for c in Self.list("gst") {
            let before = try #require(c["before"]?.number)
            #expect(PriceWays.fullPrice(before, kept: c["kept"]?.number) == c["out"]?.number, "\(c)")
            #expect(step.shows(before, kept: c["kept"]?.number, buy: words) == c["shows"]?.string, "\(c)")
        }
        for c in Self.list("beforeGst") {
            #expect(PriceWays.beforeGst(try #require(c["full"]?.number)) == c["out"]?.number, "\(c)")
            #expect(step.saleShows(c["full"]?.number, buy: words) == c["sale"]?.string, "\(c)")
        }
        #expect(Self.list("gstLine").count >= 6)
        for c in Self.list("gstLine") {
            let l = try #require(c["l"])
            #expect(PriceWays.gst(l["gst_status"]?.string, way: l["price_type"]?.string, buy: shared.words.buy) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("priceTypes") {
            #expect(step.ways(c["cat"]?.string ?? "", has: Self.strings(c["ways"])) == Self.strings(c["out"]), "\(c)")
        }
    }

    /// The rule the law asks for, over every dollar a price before GST is likely to be: the full price is never less than the
    /// price before it and its GST, never a dollar more, and always says the price before GST that was typed.
    @Test func theFullPriceIsNeverLessThanItsParts() {
        for n in Array(1...3000) + stride(from: 3001, through: 9_000_000, by: 7919) {
            let before = Double(n), full = PriceWays.withGst(before)
            #expect(full * 10 >= before * 11 && full * 10 < before * 11 + 10 && PriceWays.beforeGst(full) == before)
        }
    }

    @Test func readsTheAPIsListings() async throws {
        let shared = try Fixture.shared()
        let buy = shared.words.buy
        let truck = try TyrebiterAPI.parseListing(try Fixture.api("lot-plus-gst.json"))
        #expect(truck.lot.askingView(buy) == AskingView(onApplication: false, price: "$65,000 + GST", full: "$71,500"))
        #expect(truck.lot.askingText(buy, near: true) == "$65,000 + GST ($71,500 including GST) or near offer")
        // everything worked out from a price goes by the full one: its repayments, and the sum a search sorts by
        #expect(truck.lot.price == 71500 && truck.finance?.amount == 71500)

        let made = try TyrebiterAPI.parseListing(try Fixture.api("lot-on-application.json"))
        #expect(made.lot.askingView(buy) == AskingView(onApplication: true, price: "Price on application", full: nil))
        #expect(made.lot.askingText(buy, near: true) == "Price on application" && made.finance == nil)
        #expect(made.more.contains { $0.askingView(buy).full == "$60,500" })

        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: SavedAnswers(answers: ["/api/lots/search?how=classified&page=1": (try Fixture.api("search-price-ways.json"), 200)]))
        let page = try await api.search("how=classified")
        #expect(page.lots.map { $0.askingView(buy).short }.sorted() == ["$32,500", "$52,990", "$57,990", "$60,500", "$71,500", "Price on application"])
        let trailer = try #require(page.lots.first { $0.id == 10718 })
        #expect(trailer.sale(now: Words.instant("2026-12-29T02:00:00Z")!)?.was == "Was $66,000 including GST")
    }

    @Test func aDealerChoosesHowItShows() throws {
        let sell = try #require(Fixture.shared().words.sell)
        let step = sell.priceStep
        let draft = try JSONDecoder().decode(ListingDraft.self, from: Data(#"{"id":1,"form":{"category":"trucks","sale":"classified","asking_price":"49500"},"priceWays":["asking","plus_gst","poa"]}"#.utf8))
        #expect(draft.priceWays == ["asking", "plus_gst", "poa"])
        #expect(try JSONDecoder().decode(ListingDraft.self, from: Data(#"{"id":1,"form":{}}"#.utf8)).priceWays == ["asking"])
        #expect(step.kinds.map(\.key) == ["asking", "plus_gst", "poa"] && step.kinds.allSatisfy { !$0.label.isEmpty && !$0.detail.isEmpty })

        // what they typed goes with it, whichever way
        var form = draft.form
        form.pickWay("plus_gst", step: step)
        #expect(form.text("price_before_gst") == "45000" && step.way(form) == "plus_gst")
        form.set("price_before_gst", "52000")
        form.pickWay("asking", step: step)
        #expect(form.text("asking_price") == "57200" && form.text("price_before_gst") == "" && step.way(form) == "asking")
        form.pickWay("poa", step: step)
        #expect(step.way(form) == "poa" && form.text("asking_price") == "57200")
        // a boat can be on application and never plus GST; a car is neither
        form.keepWay(in: "boats", step: step)
        #expect(form.text("price_type") == "poa")
        form.pickWay("plus_gst", step: step)
        form.keepWay(in: "cars", step: step)
        #expect(form.text("price_type") == "asking" && form.text("asking_price") == "57200")
        // and a dealer who could show one, but hasn't said they're registered for GST, is told where
        #expect(step.gstHint("trucks", has: ["asking", "poa"]) && !step.gstHint("boats", has: ["asking", "poa"]) && !step.gstHint("trucks", has: ["asking"]))
        #expect(!step.gstHint("trucks", has: ["asking", "plus_gst", "poa"]))
    }

    /// Lowest or highest price first, one with no price is last.
    @Test func theWatchlistPutsOneWithNoPriceLast() throws {
        let items = try JSONDecoder().decode([WatchItem].self, from: Data("""
        [{"id":1,"title":"a","status":"live","method":"classified","price_type":"poa","watched":true},
         {"id":2,"title":"b","status":"live","method":"classified","price_type":"plus_gst","asking_price":49500,"watched":true},
         {"id":3,"title":"c","status":"live","method":"classified","asking_price":60000,"watched":true}]
        """.utf8))
        let board = WatchBoard(items: items, userId: "u", now: Date())
        #expect(board.live("all", sort: "low").map(\.id) == [2, 3, 1] && board.live("all", sort: "high").map(\.id) == [3, 2, 1])
    }
}
