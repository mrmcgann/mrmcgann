import Foundation
import Testing
@testable import TyrebiterKit

/// Stores and compare, word for word with the website (tests/fixtures/words/app.json, from src/lib/pageWords.ts,
/// stores.ts, abn.ts, compare.ts and compareRows.ts). The Android app's tests read the same cases.
struct StoresCompareTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func strings(_ j: JSON?) -> [String] {
        if case let .array(a) = j { return a.compactMap(\.string) }
        return []
    }
    static func fields(_ l: JSON) -> StoreLines.Fields {
        func s(_ k: String) -> String? { l[k].flatMap { $0.isNull ? nil : $0.jsString } }
        return StoreLines.Fields(title: s("title"), make: s("make"), model: s("model"), year: s("year"), subtitle: s("subtitle"), category: s("category"))
    }

    @Test func aStoresLines() throws {
        let words = try #require(try Fixture.shared().words.stores)
        #expect(words["about"] == "About" && words.list["heading"] == "Stores." && words.searchFrom == 7 && words.promoSeconds == 6)
        #expect(Self.list("storeLines").count == 4)
        for c in Self.list("storeLines") {
            let s = c["store"]
            func v(_ k: String) -> String? { s?[k].flatMap { $0.isNull ? nil : $0.jsString } }
            #expect(StoreLines.meta(suburb: v("suburb"), state: v("state"), licence: v("licence"), abn: v("abn")) == c["meta"]?.string, "\(c)")
            #expect(StoreLines.place(suburb: v("suburb"), state: v("state"), licence: v("licence")) == c["place"]?.string, "\(c)")
            #expect(StoreLines.record(idVerified: s?["id_verified"] == true, since: v("since"), words: words) == c["record"]?.string, "\(c)")
        }
        for c in Self.list("formatAbn") { #expect(StoreLines.formatAbn(c["v"]?.string) == c["out"]?.string, "\(c)") }
        for c in Self.list("storeWords") {
            if let name = c["name"]?.string { #expect(words.aboutDefault(name) == c["aboutDefault"]?.string); continue }
            let n = Int(c["n"]?.number ?? 0)
            #expect(words.selling(n) == c["selling"]?.string)
            #expect(words.all(n) == c["all"]?.string)
            #expect(words.category("Trucks", n) == c["category"]?.string)
            #expect(words.bannerOf(n + 1, 5) == c["bannerOf"]?.string)
            #expect(words.showBanner(n + 1, 5) == c["showBanner"]?.string)
            #expect(words.locationCount(n) == c["locationCount"]?.string)
        }
        // one of a store's other locations (migration 109): where it is and how many it has live
        #expect(Self.list("storeLocationLine").count == 5)
        for c in Self.list("storeLocationLine") {
            func v(_ k: String) -> String? { c[k].flatMap { $0.isNull ? nil : $0.jsString } }
            #expect(words.locationLine(suburb: v("suburb"), state: v("state"), listings: Int(c["listings"]?.number ?? 0)) == c["out"]?.string, "\(c)")
        }
        // the makes it's an authorised dealer for (migration 111), as a sentence
        #expect(Self.list("storeAuthorised").count == 7)
        for c in Self.list("storeAuthorised") {
            let makes: [StorePage.Make] = {
                guard case let .array(a)? = c["makes"] else { return [] }
                return a.map { StorePage.Make(make: $0["make"]?.string ?? "", slug: $0["slug"]?.string ?? "", categories: Self.strings($0["categories"])) }
            }()
            #expect(words.authorised(makes) == c["out"]?.string, "\(c)")
        }
        // a store's address on its page (migration 110): its street, suburb, state and postcode
        #expect(Self.list("storeAddress").count == 7)
        for c in Self.list("storeAddress") {
            func v(_ k: String) -> String? { c[k].flatMap { $0.isNull ? nil : $0.jsString } }
            #expect(StoreLines.address(street: v("street"), suburb: v("suburb"), state: v("state"), postcode: v("postcode")) == c["out"]?.string, "\(c)")
        }
    }

    @Test func searchingAStore() throws {
        let s = MemberWordsTests.cases["storeSearch"]
        guard case let .array(lots)? = s?["lots"] else { Issue.record("no lots"); return }
        let cats = StoreLines.categories(lots, fields: Self.fields).map { "\($0.0):\($0.1)" }
        let want: [String] = {
            if case let .array(a)? = s?["categories"] {
                return a.compactMap { p in
                    guard case let .array(pair) = p, pair.count == 2 else { return nil }
                    return "\(pair[0].jsString):\(pair[1].jsString)"
                }
            }
            return []
        }()
        #expect(cats == want)
        guard case let .array(cases)? = s?["cases"] else { Issue.record("no cases"); return }
        #expect(cases.count >= 8)
        for c in cases {
            let got = StoreLines.search(lots, text: c["text"]?.string ?? "", category: c["cat"]?.string, fields: Self.fields).map { Int($0["id"]?.number ?? 0) }
            let out: [Int] = { if case let .array(a)? = c["out"] { return a.compactMap { $0.number.map { Int($0) } } }; return [] }()
            #expect(got == out, "\(c)")
        }
        let sold = try Fixture.shared().categories.map(\.key)
        for c in Self.list("storeStart") {
            let p = c["params"]
            let got = StoreLines.start(cat: p?["cat"]?.string, q: p?["q"]?.string, sold: sold)
            #expect(got.cat == c["out"]?["cat"]?.string && got.q == c["out"]?["q"]?.string, "\(c)")
        }
    }

    @Test func comparesTheWebsitesWay() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.compare)
        #expect(words["tick"] == "Compare" && words.max == 4 && words.page["heading"] == "Compare." && words.sellerTypes["private"] == "Private seller")
        for c in Self.list("comparePicks") {
            let got = Compare.cleanPicks(c["v"])
            let want: [ComparePick] = { if case let .array(a)? = c["out"] { return a.map { ComparePick(id: Int64($0["id"]?.number ?? 0), title: $0["title"]?.string ?? "") } }; return [] }()
            #expect(got == want, "\(c)")
        }
        for c in Self.list("compareIds") {
            let want: [Int64] = { if case let .array(a)? = c["out"] { return a.compactMap { $0.number.map { Int64($0) } } }; return [] }()
            #expect(Compare.ids(c["v"]?.string) == want, "\(c)")
        }
        for c in Self.list("compareWords") {
            if let title = c["title"]?.string { #expect(words.tickLabel(title) == c["tickLabel"]?.string) }
            if let n = c["n"]?.number { #expect(words.tray(Int(n)) == c["tray"]?.string) }
        }
        #expect(Self.list("compareRows").count >= 5)
        for c in Self.list("compareRows") {
            guard case let .array(lots)? = c["lots"], case let .array(rows)? = c["rows"] else { Issue.record("bad case"); continue }
            let got = Compare.rows(lots, when: { "at \($0)" }, words: words, shared: shared)
            let want = rows.map { r -> Compare.Row in
                let cells: [String?] = { if case let .array(a)? = r["cells"] { return a.map { $0.isNull ? nil : $0.string } }; return [] }()
                return Compare.Row(label: r["label"]?.string ?? "", cells: cells)
            }
            #expect(got == want, "\(lots.map { $0["id"]?.number ?? 0 })")
        }
    }

    /// The API's own answers (tests/fixtures/api: stores.json, store.json and compare.json), as the app reads them.
    @Test func readsTheAPIsStoresAndCompare() async throws {
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: SavedAnswers(answers: [
            "/api/stores": (try Fixture.api("stores.json"), 200),
            "/api/stores/westside-trucks": (try Fixture.api("store.json"), 200),
            "/api/lots/cards?ids=10599,10432,10633": (try Fixture.api("compare.json"), 200),
        ]))
        let shared = try Fixture.shared()
        let words = try #require(shared.words.stores)

        let stores = try await api.stores()
        #expect(stores.map(\.slug) == ["westside-trucks"] && stores[0].name == "Westside Trucks" && stores[0].logoURL != nil)
        #expect(StoreLines.place(suburb: stores[0].suburb, state: stores[0].state, licence: stores[0].licence) == "Wacol QLD")

        let page = try await api.store("Westside-Trucks")
        #expect(page.store.name == "Westside Trucks" && page.member == "westsidetrucks" && page.idVerified)
        #expect(StoreLines.meta(suburb: page.store.suburb, state: page.store.state, licence: page.store.licence, abn: page.store.abn) == "Wacol QLD · ABN 51 824 753 556")
        #expect(StoreLines.record(idVerified: page.idVerified, since: page.since, words: words) == "ID verified · Member since Monday, 2 March 2026")
        #expect(page.store.pages.map(\.title) == ["Opening hours", "Payment and pick-up"])
        #expect(page.store.promos.map(\.q) == ["tipper", "prime mover"] && page.store.promos.allSatisfy { $0.url != nil })
        // its opening hours, Monday first, and that it takes trade-ins (migration 79)
        #expect(page.store.tradeIns && words.days.map(\.value) == ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] && words.days.first?.label == "Monday")
        #expect(words.days.map { StoreLines.hoursLine(page.store.hours, day: $0.value) } == Array(repeating: "8:30 am to 5:30 pm", count: 5) + ["9:00 am to 1:00 pm", "Closed"])
        #expect(words["hours"] == "Opening hours" && words["tradeIns"] == "Trade-ins welcome" && words["hoursZone"] == "{city} time")
        // seven live: the search box shows, with its two categories
        #expect(page.lots.count == 7 && page.lots.count >= words.searchFrom)
        #expect(StoreLines.categories(page.lots) { $0.storeFields }.map { "\($0.0) \($0.1)" } == ["trucks 6", "cars 1"])
        #expect(StoreLines.search(page.lots, text: "tipper", category: nil) { $0.storeFields }.map(\.id) == [10588, 10702])
        // each card carries the store's name and logo, for under the listing on a card elsewhere (the store's own page leaves it off)
        #expect(page.lots.allSatisfy { $0.store == CardStore(name: "Westside Trucks", logoURL: page.store.logoURL) } && page.store.logoURL != nil)
        // its top picks (migration 108): the two it chose, in its own order, each still among everything it has live
        #expect(page.picks.map(\.id) == [10590, 10704] && page.picks.allSatisfy { p in page.lots.contains { $0.id == p.id } })
        #expect(words["topPicks"] == "Top picks.")
        // its other locations (migration 109): the stores on show it's linked with, by name, each with its logo's address or none
        #expect(page.locations.map(\.slug) == ["westside-trucks-toowoomba", "westside-trucks-yatala"] && page.locations[0].logoURL != nil && page.locations[1].logoURL == nil)
        #expect(page.locations.map { words.locationLine($0) } == ["Toowoomba QLD · 4 listings", "Yatala QLD · 12 listings"] && page.locations[0].colour == "#0E7490")
        #expect(words["locations"] == "Explore our ranges at other locations.")
        // its street address and postcode (migration 110)
        #expect(StoreLines.address(street: page.store.street, suburb: page.store.suburb, state: page.store.state, postcode: page.store.postcode) == "28 Example Road, Wacol QLD 4076")
        // the makes it's an authorised dealer for (migration 111), checked on the makers' own dealer lists
        #expect(page.makes.map(\.slug) == ["isuzu", "mitsubishi-fuso"] && page.makes[1].categories == ["buses", "trucks"])
        #expect(words.authorised(page.makes) == "Authorised dealer for Isuzu (trucks) and Mitsubishi Fuso (buses and trucks).")
        // a store that isn't on show
        await #expect(throws: APIError.notFound) { try await api.store("nobody-here") }

        let compare = try await api.compareCards([10599, 10432, 10633])
        #expect(compare.cards.map(\.id) == [10599, 10432, 10633] && compare.facts.count == 3)
        // the store's listing carries it; a seller without a store on show, nothing
        #expect(compare.cards.map { $0.store?.name } == ["Westside Trucks", nil, nil])
        // the website's own rows for these three (marketCompareRows())
        let rows = Compare.rows(compare.facts, when: { "at \($0)" }, words: try #require(shared.words.compare), shared: shared)
        #expect(rows.first == Compare.Row(label: "Price", cells: ["$5,000 (starting price)", "$500 (starting price)", "$1,000 (starting price)"]))
        #expect(rows.dropFirst().first == Compare.Row(label: "Buy Now", cells: ["No", "No", "$8,900"]))
        #expect(rows.first { $0.label == "Type" }?.cells == ["Ute", "Cars", "Cars"])
        #expect(rows.first { $0.label == "Status" }?.cells == ["Closes at 2026-12-24T18:00:00+10:00", "Closes at 2026-12-20T19:00:00+10:00", "Closes at 2026-12-22T18:00:00+10:00"])
        #expect(rows.count == 16)
    }

    @Test func linksToStoresAndCompare() {
        #expect(Route.fromLink("/stores") == .stores)
        #expect(Route.fromLink("/stores/Bea-Trucks?cat=trailers#listings") == .store(slug: "bea-trucks", cat: "trailers", q: nil))
        #expect(Route.fromLink("https://tyrebiter.com.au/stores/bea-trucks?q=tipper%20hire") == .store(slug: "bea-trucks", cat: nil, q: "tipper hire"))
        #expect(Route.fromLink("/compare?ids=3,1,3,x") == .compare(ids: [3, 1]))
    }
}
