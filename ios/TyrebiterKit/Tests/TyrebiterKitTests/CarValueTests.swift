import Foundation
import Testing
@testable import TyrebiterKit

/// Value my car (migration 161): what's asked for, what an answer says and where the middle price sits, and starting a
/// listing with it, word for word with the website's (tests/fixtures/words/app.json's "valueAsk", "valueMakes",
/// "valueModels", "valueView", "plateView", "valueMark", "plateTopUp" and "valueStart"), and the API's answers. The Android
/// app's CarValueTest reads the same.
struct CarValueTests {
    private let site = URL(string: "https://tyrebiter.example")!
    private func words() throws -> (ValueWords, SearchWords) { let s = try Fixture.shared(); return (try #require(s.words.value), try #require(s.words.search)) }
    private func read<T: Decodable>(_ type: T.Type, _ json: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(json)) }
    private func strings(_ j: JSON?) -> [String] { if case let .array(a) = j { a.compactMap(\.string) } else { [] } }
    private func object(_ j: JSON?) -> [String: String] { if case let .object(o) = j { o.compactMapValues(\.string).filter { !$0.value.isEmpty } } else { [:] } }
    private func address(_ j: JSON?) -> String { object(j).map { "\($0.key)=\(TyrebiterAPI.enc($0.value))" }.joined(separator: "&") }
    private func ask(_ j: JSON?) -> ValueAsk {
        ValueAsk(cat: j?["cat"]?.string ?? "?", make: j?["make"]?.string ?? "?", model: j?["model"]?.string ?? "?", year: j?["year"]?.string ?? "?", km: j?["km"]?.string ?? "?", buying: j?["buying"]?.bool ?? false)
    }

    @Test func whatsAskedFor() throws {
        let (w, search) = try words(), cases = MemberWordsTests.list("valueAsk")
        #expect(cases.count >= 10)
        for c in cases {
            let asked = ValueAsk(query: address(c["q"]), words: w, search: search, year: 2026)
            #expect(asked == ask(c["ask"]), "\(c)")
            #expect(ValueAsk.read(asked.query) == object(c["params"]), "\(c)")
            #expect(ValueAsk.read(asked.start.query) == object(c["start"]), "\(c)")
            #expect(asked.what == c["what"]?.string, "\(c)")
            #expect(ValueAsk(query: asked.query, words: w, search: search, year: 2026) == asked, "\(c)")
        }
        // nothing asked for, or nothing we know: a car, with nothing chosen
        for q in [nil, "", "&&", "make", "make=Toyata&model=HiLux", "cat=car-parts&year=1802&km=lots"] {
            let a = ValueAsk(query: q, words: w, search: search, year: 2026)
            #expect(a == ValueAsk() && !a.ready, "\(q ?? "none")")
        }
        #expect(ValueAsk(make: "Alfa Romeo", model: "C&C", year: "2020").query == "make=Alfa+Romeo&model=C%26C&year=2020")
    }

    @Test func makesModelsAndYears() throws {
        let (w, search) = try words()
        for c in MemberWordsTests.list("valueMakes") { #expect(ValueWords.makes(c["cat"]?.string ?? "", search) == strings(c["out"]), "\(c)") }
        for c in MemberWordsTests.list("valueModels") { #expect(ValueWords.models(c["make"]?.string ?? "", c["cat"]?.string ?? "", search) == strings(c["out"]), "\(c)") }
        #expect(ValueWords.years(2026).first == "2027" && ValueWords.years(2026).last == "1960")
        #expect(ValueWords.km("84,000 km") == "84000" && ValueWords.km("000") == "0" && ValueWords.km("1234567") == "" && ValueWords.km(nil) == "")
        #expect(w.kind("cars").title == "What's your car worth?" && w.kind("car-parts") == w.kinds.first)
        #expect(w.kinds.count == 5 && w.kinds.allSatisfy { $0.title.hasSuffix(w.page["worth"]) && !$0.label.isEmpty })
        #expect(w.kinds.filter(\.km).map(\.key) == ["cars", "motorbikes", "trucks"])
        // every one of the page's words is there
        #expect(["name", "worth", "lede", "why", "selling", "buying", "what", "make", "model", "year", "km", "kmHint", "go", "need", "loading", "failed", "off", "low", "mid", "high", "isnt", "yours",
                 "sellTitle", "sellLine", "sellGo", "fees", "buyTitle", "buyLine", "buyGo", "closed", "inspect", "report", "changes", "more", "less"].allSatisfy { !w.page[$0].isEmpty })
        #expect(["byDetails", "byPlate", "lede", "plate", "state", "go", "loading", "logIn", "topUpGo", "isnt"].allSatisfy { !w.plate[$0].isEmpty } && w.notes.count == 2 && w.more.count >= 3 && w.less.count >= 3)
    }

    private func same(_ c: JSON, _ got: ValueView) {
        let want = c["view"], p = want?["prices"]
        #expect(got.lines == strings(want?["lines"]), "\(c)")
        let prices: [String]? = got.prices.map { [$0.low, $0.mid, $0.high] }
        let none = p == nil || p == .null
        let should: [String]? = none ? nil : ["low", "mid", "high"].map { k in p?[k]?.string ?? "?" }
        #expect(prices == should, "\(c)")
        if let what = want?["what"]?.string { #expect(got.what == what, "\(c)") }
    }

    @Test func whatItSays() throws {
        let (w, _) = try words(), cases = MemberWordsTests.list("valueView")
        #expect(cases.count >= 20)
        for c in cases { same(c, w.view(try read(CarValue.self, c["v"]), ask: ask(c["ask"]), year: Int(c["now"]?.number ?? 0))) }
        for c in MemberWordsTests.list("plateView") { same(c, w.view(try read(PlateValue.self, c["v"]))) }
        for c in MemberWordsTests.list("valueMark") {
            #expect(ValueWords.mark(low: c["low"]?.number ?? 0, mid: c["mid"]?.number ?? 0, high: c["high"]?.number ?? 0) == Int(c["out"]?.number ?? -1), "\(c)")
        }
        for c in MemberWordsTests.list("plateTopUp") { #expect(w.topUp(c["min"]?.number ?? 0) == c["out"]?.string, "\(c)") }
    }

    @Test func startingAListingWithIt() {
        for c in MemberWordsTests.list("valueStart") {
            let got = ListingStart(query: address(c["q"])), f = c["form"]
            #expect(got.map { [$0.title, $0.make, $0.model, $0.variant, $0.year, $0.odometer] }
                == (f == nil || f == .null ? nil : ["title", "make", "model", "variant", "year", "odometer"].map { f?[$0]?.string ?? "?" }), "\(c)")
        }
        // from the page to the first step and back again
        let asked = ValueAsk(make: "Toyota", model: "HiLux", year: "2018", km: "84000")
        #expect(ListingStart(query: asked.start.query) == asked.start && asked.start.title == "2018 Toyota HiLux")
    }

    @Test func theApisAnswers() async throws {
        let (w, _) = try words()
        let sold = String(decoding: try Fixture.api("car-value.json"), as: UTF8.self), plate = String(decoding: try Fixture.api("plate-value.json"), as: UTF8.self)
        let api = FakeAPI { r in (200, r.path.hasPrefix("/api/value?") ? sold : plate) }, client = TyrebiterAPI(site: site, transport: api)
        let asked = ValueAsk(make: "Toyota", model: "HiLux", year: "2018", km: "84000"), v = try await client.carValue(asked), view = w.view(v, ask: asked, year: 2026)
        #expect(api.requests.last?.path == "/api/value?cat=cars&make=Toyota&model=HiLux&year=2018&km=84000")
        #expect(view.what == "2018 Toyota HiLux, 84,000 km" && view.prices == ValueView.Prices(low: "$39,000", mid: "$41,000", high: "$43,000", mark: 50) && view.lines.count == 4)
        // ones like it, in the app's own search
        for link in [v.search, v.closed] { if case .results = Route.fromLink(link) {} else { Issue.record("\(link ?? "none")") } }

        let p = try await client.valuePlate("482 KQT", state: "QLD", km: "84,000")
        #expect(api.requests.last?.path == "/api/value/plate" && api.requests.last?.json == ["plate": "482 KQT", "state": "QLD", "km": "84000"])
        #expect(w.view(p).what == "2018 Toyota HiLux SR5" && p.start.title == "2018 Toyota HiLux SR5" && p.start.variant == "SR5" && p.start.odometer == "84000")
        #expect(p.search(closed: false) == "/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2016&ymax=2020")
        #expect(p.search(closed: true) == "/auctions?cat=cars&make=Toyota&model=HiLux&ymin=2016&ymax=2020&view=closed")
        #expect(try JSONDecoder().decode(PlateValue.self, from: Data(#"{"make":"Foton","model":"Tunland","year":2020}"#.utf8)).search(closed: false) == nil)

        // off: the page says so
        let off = FakeAPI { _ in (404, #"{"error":"Value my car isn't available right now."}"#) }
        await #expect(throws: APIError.notFound) { _ = try await TyrebiterAPI(site: site, transport: off).carValue(asked) }
    }

    @Test func itsPlaceInTheApp() throws {
        #expect(Route.fromLink("/value-my-car") == .value())
        #expect(Route.fromLink("https://tyrebiter.com.au/value-my-car?make=Toyota&model=HiLux&year=2018") == .value(query: "make=Toyota&model=HiLux&year=2018"))
        #expect(Route.value(query: "make=Toyota").beside && Route.value(query: "make=Toyota").menu == .value() && Route.value().home == nil)
        // a listing started from it has what it starts with
        let start = ValueAsk(make: "Toyota", model: "HiLux", year: "2018", km: "84000").start.query
        #expect(Route.fromLink("/sell/new?\(start)") == .listItem(id: nil, start: start))
        #expect(Route.fromLink("/sell/new?id=12&title=Mine") == .listItem(id: 12) && Route.fromLink("/sell/new") == .listItem(id: nil))
        // whether it's offered in the menus, and whether a number plate can be typed
        let on = try JSONDecoder().decode(AppConfig.self, from: Data(#"{"value":{"on":true,"shown":true,"plates":false}}"#.utf8))
        #expect(on.value == AppConfig.Value(on: true, shown: true) && AppConfig().value == nil)
    }
}
