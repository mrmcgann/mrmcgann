import Foundation
import Testing
@testable import TyrebiterKit

/// Search, word for word with the website (tests/fixtures/words/app.json, from src/lib/search.ts and appConfig.ts): the
/// filter groups each category shows, the makes and models in their order, the counts and words, the years, and the
/// version check; and the API's own answer for a search (tests/fixtures/api/search.json). The Android app's tests read
/// the same cases.
struct SearchTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func strings(_ j: JSON?) -> [String] {
        if case let .array(a) = j { return a.compactMap(\.string) }
        return []
    }
    static func filters(_ j: JSON?) -> [String: String] {
        if case let .object(o) = j { return o.compactMapValues(\.string) }
        return [:]
    }
    static func facets(_ j: JSON?) throws -> Facets? {
        guard let j, !j.isNull else { return nil }
        return try JSONDecoder().decode(Facets.self, from: try JSONEncoder().encode(j))
    }
    static func words() throws -> SearchWords { try #require(try Fixture.shared().words.search) }

    @Test func theWordsAndChoicesCameAcross() throws {
        let search = try Self.words()
        #expect(["q", "cat", "make", "model", "sort"].allSatisfy(search.keys.contains))
        #expect(search.sorts.first?.label == "Featured first")
        #expect(search.prices.first == FilterOption(value: "1000", label: "$1,000"))
        #expect(search.stateName("QLD") == "Queensland")
        #expect(search["anyMake"] == "Any make")
        #expect(search.save["save"] == "Save this search")
        #expect(search.takes("make") == ["make", "model"])
        #expect(search.takes("max") == ["max"])
        #expect(search.categoryClears.contains("km") && search.categoryClears.contains("type"))
        let update = try #require(try Fixture.shared().words.update)
        #expect(update.title == "Time for an update.")
        #expect(update.button == "Update Tyrebiter")
    }

    @Test func partsAndGearShowTheirOwnDetails() throws {
        let shared = try Fixture.shared()
        #expect(Self.list("partFacts").count >= 7)
        for c in Self.list("partFacts") {
            guard case var .object(lot) = c["lot"] else { continue }
            lot["id"] = .number(1); lot["title"] = .string("A part"); lot["status"] = .string("live")
            let card = try JSONDecoder().decode(CardLot.self, from: try JSONEncoder().encode(JSON.object(lot)))
            let rows = Words.partFacts(card, variant: lot["variant"]?.string, try #require(shared.category(card.category)))
            var want: [[String]] = []
            if case let .array(a) = c["out"] { want = a.map { Self.strings($0) } }
            #expect(rows.map { [$0.0, $0.1] } == want, "\(c)")
        }
    }

    @Test func eachCategoryShowsTheWebsitesFilters() throws {
        let search = try Self.words()
        #expect(Self.list("filterGroups").count >= 15)
        for c in Self.list("filterGroups") { #expect(search.groups(c["cat"]?.string) == Self.strings(c["out"]), "\(c)") }
        // parts and gear (migration 155): the make group's name, and the searches that go with a category
        #expect(Self.list("filterMakeTitle").count >= 20)
        for c in Self.list("filterMakeTitle") {
            #expect(search.makeTitle(c["cat"]?.string) == c["out"]?.string, "\(c)")
            #expect(search.anyMake(c["cat"]?.string) == c["any"]?.string, "\(c)")
        }
        #expect(search.also == "Also see")
        #expect(Self.list("alsoSee").count >= 20)
        for c in Self.list("alsoSee") {
            let out = search.alsoSee(Self.filters(c["f"]))
            var want: [JSON] = []
            if case let .array(a) = c["out"] { want = a }
            #expect(out.map(\.label) == want.map { $0["label"]?.string ?? "" }, "\(c)")
            #expect(out.map(\.filters) == want.map { Self.filters($0["f"]) }, "\(c)")
        }
        // the orders each category offers (sortsFor()): no vehicle's year or kilometres for parts and what's towed
        #expect(Self.list("sortsFor").count >= 15)
        for c in Self.list("sortsFor") { #expect(search.sorts(c["cat"]?.string, near: c["near"]?.bool ?? false).map(\.value) == Self.strings(c["out"]), "\(c)") }
        // "Save this category" while only a category is chosen, as the reference site's
        for c in Self.list("saveLabel") {
            var f: [String: String] = [:]
            if case let .object(o)? = c["f"] { for (k, v) in o { if let text = v.string { f[k] = text } } }
            #expect(search.saveLabel(f) == c["out"]?.string, "\(c)")
        }
        // the one order sellers can pay to be higher in (migration 165), and its line over the results
        for c in Self.list("paidOrder") {
            var f: [String: String] = [:]
            if case let .object(o)? = c["f"] { for (k, v) in o { if let text = v.string { f[k] = text } } }
            #expect(search.paidOrder(f) == c["out"]?.bool, "\(c)")
        }
        #expect(!search["paid"].isEmpty && !search["paidHow"].isEmpty)
        #expect(search.kms("trucks").first { $0.value == "1000000" }?.label == "Under 1,000,000 km")
        #expect(search.kms("cars") == search.kms)
    }

    @Test func makesAndModelsComeInTheWebsitesOrder() throws {
        let search = try Self.words()
        #expect(Self.list("filterMakes").count >= 40)
        for c in Self.list("filterMakes") { #expect(search.makes(Self.filters(c["f"]), try Self.facets(c["facets"])) == Self.strings(c["out"]), "\(c)") }
        for c in Self.list("filterModels") { #expect(search.models(Self.filters(c["f"]), try Self.facets(c["facets"])) == Self.strings(c["out"]), "\(c)") }
    }

    @Test func aStatesDistrictsAreItsCouncilAreasAToZ() throws {
        let search = try Self.words()
        #expect(Self.list("filterDistricts").count >= 8)
        for c in Self.list("filterDistricts") { #expect(search.districts(Self.filters(c["f"])) == Self.strings(c["out"]), "\(c)") }
        #expect(search.districts["QLD"]?.count == 78)
        #expect(search.districts["ACT"] == ["Unincorporated ACT"])
        // the counts come with the search's facets
        let facets = try JSONDecoder().decode(Facets.self, from: Data(#"{"total":3,"states":{"QLD":3},"districts":{"Toowoomba":2,"Brisbane":1}}"#.utf8))
        #expect(facets.districts == ["Toowoomba": 2, "Brisbane": 1])
        #expect(search["district"] == "District")
        #expect(search["allDistricts"] == "All districts")
        #expect(search.takes("state") == ["state", "district"])
    }

    @Test func countsYearsAndWords() throws {
        let search = try Self.words()
        for c in Self.list("filterCount") { #expect(SearchWords.count(c["n"]?.number.map { Int($0) }) == c["out"]?.string) }
        for c in Self.list("filterYears") { #expect(search.years(Int(c["year"]?.number ?? 0)) == Self.strings(c["out"])) }
        for c in Self.list("filterWords") {
            if let one = c["one"]?.string { #expect(search.anyType(one) == c["anyType"]?.string); continue }
            let n = c["n"]?.number.map { Int($0) }
            #expect(search.show(n) == c["show"]?.string)
            if let n { #expect(search.count(n) == c["count"]?.string) }
        }
    }

    @Test func anOldVersionIsAskedToUpdate() throws {
        #expect(Self.list("versionOlder").count >= 8)
        for c in Self.list("versionOlder") {
            #expect(AppConfig.older(c["a"]?.string ?? "", c["b"]?.string ?? "") == (c["out"] == true), "\(c)")
        }
        let config = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"minVersion":{"ios":"1.2.0","android":"1.3.0"},"stores":{"ios":"https://apps.apple.com/au/app/tyrebiter/id1","android":null},"notice":""}"#.utf8))
        #expect(config.minIOS == "1.2.0")
        #expect(config.iosStore == "https://apps.apple.com/au/app/tyrebiter/id1")
        #expect(config.notice == nil)
    }

    @Test func aSearchIsReadAndWrittenTheWebsitesWay() throws {
        let keys = try Self.words().keys
        let f = SearchQuery.read("cat=cars&q=hilux+under+30k&make=Toyota&page=2&nope=1&max=&state=QLD&state=NSW", keys: keys)
        #expect(f == ["cat": "cars", "q": "hilux under 30k", "make": "Toyota", "state": "QLD"])
        #expect(SearchQuery.write(f, keys: keys) == "q=hilux+under+30k&cat=cars&make=Toyota&state=QLD")
        #expect(SearchQuery.read("?q=bull%20bar%20%26%20nudge", keys: keys) == ["q": "bull bar & nudge"])
        #expect(SearchQuery.read("", keys: keys).isEmpty)
    }

    @Test func readsTheApisSearchAnswer() throws {
        let page = try JSONDecoder().decode(SearchPage.self, from: try Fixture.api("search.json"))
        // "Featured" is what a seller paid for, Premium or a dealer's boost (migration 165), never the old hand-picked column
        #expect(page.lots.first { $0.id == 10599 }?.featured == true && page.lots.first { $0.id == 10432 }?.featured == false)
        let boosted = try JSONDecoder().decode(CardLot.self, from: Data(#"{"id": 1, "title": "Tipper", "status": "live", "package": "basic", "boosted": true, "featured": false}"#.utf8))
        #expect(boosted.featured && boosted.plan == "basic")
        #expect(!page.lots.isEmpty)
        #expect(page.filters == ["cat": "cars", "max": "40000"])
        #expect(page.heading == "Cars for sale")
        #expect(page.chips == [FilterOption(value: "max", label: "Under $40,000")])
        let facets = try #require(page.facets)
        #expect((facets.total ?? 0) > 0)
        #expect(!facets.cats.isEmpty)
        #expect(!page.hasMore)
    }
}
