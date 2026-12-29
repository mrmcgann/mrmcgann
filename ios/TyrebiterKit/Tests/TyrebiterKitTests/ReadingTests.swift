import Foundation
import Testing
@testable import TyrebiterKit

/// Reviews & advice, the New Car Showroom, and new, a demonstrator or used (migration 168): the lines word for word with the
/// website's (tests/fixtures/words/app.json), and the API's answers. The Android app's ReadingTest reads the same.
struct ReadingTests {
    private func reading() throws -> ReadingWords { try #require(try Fixture.shared().words.reading) }
    private func showroom() throws -> ShowroomWords { try #require(try Fixture.shared().words.showroom) }
    private func cases(_ key: String, _ least: Int) -> [JSON] {
        let all = MemberWordsTests.list(key)
        #expect(all.count >= least, "\(key)")
        return all
    }
    private func read<T: Decodable>(_ v: JSON, as type: T.Type) throws -> T { try JSONDecoder().decode(T.self, from: JSONEncoder().encode(v)) }
    private func strings(_ v: JSON?) -> [String?] { if case let .array(a)? = v { a.map(\.string) } else { [] } }

    @Test func newADemonstratorOrUsed() throws {
        let shared = try Fixture.shared()
        let words = try #require(shared.words.condition)
        #expect(words.label == "New or used")
        for c in cases("conditionTag", 20) {
            let part = shared.category(c["category"]?.string)?.parts == true
            #expect(words.tag(c["condition"]?.string, part: part) == c["out"]?.string, "\(c)")
        }
        for c in cases("specLine", 9) {
            guard case var .object(says)? = c["lot"] else { continue }
            for (k, v) in ["id": JSON.number(1), "title": .string("One"), "status": .string("live")] { says[k] = v }
            let lot = try read(.object(says), as: CardLot.self)
            #expect(Words.specLine(lot, shared) == c["out"]?.string, "\(c)")
        }
    }

    @Test func choosingOneInTheForm() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        for c in cases("pickCondition", 18) {
            let category = c["category"]?.string ?? ""
            var f = ListingForm()
            f.set("registration", c["registration"]?.string ?? "")
            f.pick(condition: c["c"]?.string ?? "", asks: sell.fields[category] ?? [])
            #expect(f.text("condition") == c["out"]?["condition"]?.string, "\(c)")
            #expect(f.text("registration") == c["out"]?["registration"]?.string ?? c["registration"]?.string ?? "", "\(c)")
        }
        // a vehicle starts as used, and only a business is offered a demonstrator; parts and gear start with nothing chosen
        let car = try #require(sell.fields["cars"]?.first), part = try #require(sell.fields["car-parts"]?.first)
        #expect(car.key == "condition" && car.start == "used" && car.hints["new"]?.isEmpty == false)
        #expect(car.choices(business: true).map(\.value) == ["new", "demo", "used"] && car.choices(business: false).map(\.value) == ["new", "used"])
        #expect(part.key == "condition" && part.start == "" && part.choices(business: true).map(\.value) == ["new", "used"])
        // what never says isn't asked
        #expect(sell.fields["wrecked-cars"]?.contains { $0.key == "condition" } == false)
    }

    @Test func anArticlesLines() throws {
        let w = try reading()
        #expect(w.sections.map(\.key) == ["reviews", "news", "features", "buying", "selling"] && w.sections.filter(\.advice).map(\.key) == ["buying", "selling"])
        for c in cases("articles", 7) {
            let a = try #require(c["a"]), card = try read(a, as: ArticleCard.self)
            #expect(w.line(card) == c["line"]?.string, "\(a)")
            #expect(w.byline(author: card.author, role: a["author_role"]?.string, publisher: card.publisher) == c["by"]?.string, "\(a)")
            #expect(w.dates(card) == strings(c["dates"]).compactMap { $0 }, "\(a)")
            #expect(w.readMinutes(card.words) == c["minutes"]?.number.map { Int($0) }, "\(a)")
            let art = w.art(card.id)
            #expect([art.drawing, art.colour] == strings(c["art"]), "\(a)")
        }
        for c in cases("articleDay", 6) { #expect(ReadingWords.day(c["at"]?.string) == c["out"]?.string, "\(c)") }
        for c in cases("articleCount", 4) { #expect(w.count(Int(c["n"]?.number ?? 0)) == c["out"]?.string, "\(c)") }
        for c in cases("latestArticles", 3) {
            let home = ArticlesHome(sections: try read(c["sections"] ?? .array([]), as: [Some].self).map(\.section))
            let want: [Int64] = if case let .array(a)? = c["out"] { a.compactMap { $0.number.map { Int64($0) } } } else { [] }
            #expect(home.latest().map(\.id) == want, "\(c)")
        }
    }
    /// A section with only its pieces.
    private struct Some: Decodable {
        var section: ArticlesHome.Section
        init(from decoder: Decoder) throws {
            struct Items: Decodable { var items: [ArticleCard] }
            section = .init(section: "reviews", count: 0, items: try Items(from: decoder).items)
        }
    }

    @Test func theShowroomsLines() throws {
        let w = try showroom()
        for c in cases("hereLine", 6) { #expect(w.here(new: Int(c["new"]?.number ?? 0), demo: Int(c["demo"]?.number ?? 0)) == c["out"]?.string, "\(c)") }
        for c in cases("fromLine", 5) {
            let x = c["x"]
            #expect(w.from(hereFrom: x?["here_from"]?.number, from: x?["from"]?.number, state: x?["state"]?.string) == c["out"]?.string, "\(c)")
        }
        for c in cases("modelCount", 3) { #expect(w.models(Int(c["n"]?.number ?? 0)) == c["out"]?.string, "\(c)") }
        for c in cases("versions", 3) {
            let v = try read(try #require(c["versions"]), as: NewCarVersions.self)
            let want: [JSON] = if case let .array(a)? = c["rows"] { a } else { [] }
            let got = w.rows(v)
            #expect(got.map(\.label) == want.compactMap { $0["label"]?.string } && got.map(\.key) == want.compactMap { $0["key"]?.string })
            for (mine, theirs) in zip(got, want) { #expect(mine.cells == strings(theirs["cells"]), "\(mine)") }
            #expect(w.note(v, place: c["place"]?.string) == c["note"]?.string)
        }
    }

    @Test func theApisArticles() throws {
        let w = try reading()
        let home = try JSONDecoder().decode(ArticlesHome.self, from: Fixture.api("articles.json"))
        #expect(home.sections.map(\.section) == ["reviews", "news", "features", "buying", "selling"] && home.sections[3].count == 11 && home.sections[3].items.count == 4)
        #expect(home.sections[2].items.first?.paidBy == "Sample Tyres" && home.latest().count == 4)
        let list = try JSONDecoder().decode(ArticleListing.self, from: Fixture.api("articles-reviews.json"))
        #expect(list.total == 3 && list.pages == 1 && list.makes.map(\.make) == ["Ford", "Toyota"] && list.makes.last?.models.map(\.model) == ["Corolla", "HiLux"])
        #expect(list.items.contains { $0.picture == nil } && list.items.contains { $0.picture?.shape == 1.6 })
        let advice = try JSONDecoder().decode(ArticleListing.self, from: Fixture.api("articles-buying.json"))
        let groups = advice.groups(w, section: "buying")
        #expect(groups.map(\.name) == ["Getting ready to buy", "Closing the deal", "After you've bought", "Buying from a business"] && groups.flatMap(\.items).count == 11)
        let a = try JSONDecoder().decode(Article.self, from: Fixture.api("article.json"))
        #expect(a.card.car == "Ford Ranger" && a.lentBy == "Bayside Cars" && a.card.paidBy == nil && a.showroom == "/new-cars/ford/ranger" && a.theirs == nil && a.related.count == 4)
        #expect(w.byline(a) == "By Kai Reid, road tester" && a.card.route == .article(section: "reviews", slug: a.card.slug))
        var kinds: [String] = []
        for b in a.body {
            switch b {
            case .heading: kinds.append("heading")
            case .paragraph: kinds.append("paragraph")
            case .note: kinds.append("note")
            case .quote: kinds.append("quote")
            case let .list(items, numbered): kinds.append(numbered ? "numbers" : "list"); #expect(items.count == 3 && items[2].first?.bold == true)
            case let .picture(p): kinds.append("picture"); #expect(p.shape == 1.6 && w.caption(p) == "Picture: Jo Marsh")
            case let .table(head, rows): kinds.append("table"); #expect(head == ["What", "A year"] && rows.count == 3)
            case .video: kinds.append("video")
            case .unknown: kinds.append("unknown")
            }
        }
        #expect(Set(kinds) == ["heading", "paragraph", "note", "quote", "list", "picture", "table"])
        let guide = try JSONDecoder().decode(Article.self, from: Fixture.api("article-guide.json"))
        #expect(guide.card.topic == "after" && w.dates(guide.card).last?.hasPrefix("Facts checked ") == true && w.line(guide.card).hasPrefix("Buying guide, "))
        // a link that isn't a page of ours or a secure address is words only
        let runs = try JSONDecoder().decode([ArticleRun].self, from: Data(#"[{"text":"a","href":"javascript:alert(1)"},{"text":"b","href":"//x.example"},{"text":"c","href":"/help"},{"text":"d","href":"https://x.example"}]"#.utf8))
        #expect(runs.map(\.href) == [nil, nil, "/help", "https://x.example"])
        // and one kind of block it doesn't know yet is left out
        let odd = try JSONDecoder().decode(Article.self, from: Data(#"{"id":1,"slug":"a","section":"news","title":"A","body":[{"t":"poll"},{"t":"p","runs":[{"text":"Hi"}]},{"t":"video","id":"dQw4w9WgXcQ","title":"One"}]}"#.utf8))
        #expect(odd.body == [.paragraph([ArticleRun(text: "Hi")]), .video(id: "dQw4w9WgXcQ", title: "One")])
    }

    @Test func theApisShowroom() throws {
        let w = try showroom()
        let home = try JSONDecoder().decode(ShowroomHome.self, from: Fixture.api("new-cars.json"))
        #expect(home.makes.map(\.slug) == ["ford", "kia", "mazda", "toyota"] && w.here(new: home.new, demo: home.demo) == "8 new, 4 demonstrators" && home.kinds.first?.kind == "suv" && home.latest.count == 4)
        let make = try JSONDecoder().decode(ShowroomMakePage.self, from: Fixture.api("new-cars-make.json"))
        #expect(make.make == "Toyota" && make.models.count == 5 && make.beside.dealers.first?.name == "Southside Motors" && make.beside.dealers.first?.place == "Yatala, QLD")
        let hilux = try #require(make.models.first { $0.slug == "hilux" }), camry = try #require(make.models.first { $0.slug == "camry" })
        #expect(w.from(hereFrom: hilux.hereFrom, from: hilux.from, state: hilux.state) == "From $47,990 here" && w.here(new: camry.new, demo: camry.demo) == "None here right now")
        #expect(w.from(hereFrom: camry.hereFrom, from: camry.from, state: camry.state) == "From $45,990 drive-away in QLD")
        let model = try JSONDecoder().decode(ShowroomModelPage.self, from: Fixture.api("new-cars-model.json"))
        #expect(model.name == "Toyota HiLux" && model.items.count == 3 && model.items.contains { $0.condition == "demo" } && model.beside.used == 7 && model.beside.articles.count == 1)
        let v = try #require(model.versions)
        #expect(w.rows(v).first?.cells == ["$47,990", "$58,690", "$64,990"] && w.note(v, place: "Queensland").contains("a private buyer in Queensland"))
    }

    @Test func whatTheMenusOpen() throws {
        func config(_ s: String) throws -> AppConfig { try JSONDecoder().decode(AppConfig.self, from: Data(s.utf8)) }
        #expect(try config("{}").reading == false && config("{}").showroom == nil)
        let ours = try config(#"{"reading":true,"showroom":{"show":"ours"}}"#)
        #expect(ours.reading && ours.showroom == .ours)
        #expect(try config(#"{"showroom":{"show":"partner","name":"Sample Motoring","url":"https://motoring.example/new"}}"#).showroom == .partner(name: "Sample Motoring", url: URL(string: "https://motoring.example/new")!))
        // only ever a secure page
        #expect(try config(#"{"showroom":{"show":"partner","name":"X","url":"http://motoring.example"}}"#).showroom == nil && config(#"{"showroom":null}"#).showroom == nil)
    }

    @Test func theirLinksOpenInTheApp() {
        #expect(Route.fromLink("/reviews-advice") == .reading && Route.fromLink("/reviews-advice/search?q=tow+bar") == .readingList(section: nil, q: "tow bar"))
        #expect(Route.fromLink("/reviews-advice/reviews?make=toyota&model=hilux") == .readingList(section: "reviews", make: "toyota", model: "hilux"))
        #expect(Route.fromLink("/reviews-advice/buying") == .readingList(section: "buying") && Route.fromLink("https://tyrebiter.com.au/reviews-advice/buying/paying-safely") == .article(section: "buying", slug: "paying-safely"))
        #expect(Route.fromLink("/new-cars") == .showroom && Route.fromLink("/new-cars/toyota") == .showroomMake(slug: "toyota") && Route.fromLink("/new-cars/Toyota/HiLux") == .showroomModel(make: "toyota", slug: "hilux"))
    }
}
