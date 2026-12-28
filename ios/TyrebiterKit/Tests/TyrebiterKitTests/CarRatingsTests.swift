import Foundation
import Testing
@testable import TyrebiterKit

/// Safety and fuel ratings on a car's listing (migration 158): the lines word for word with the website's
/// (tests/fixtures/words/app.json's "carRatings" and "safetyCell"), and the API's answer that carries them. The Android app's
/// CarRatingsTest reads the same.
struct CarRatingsTests {
    private func words() throws -> CarRatingsWords { try #require(try Fixture.shared().words.carRatings) }

    @Test func whatAListingSays() throws {
        let w = try words()
        let cases = MemberWordsTests.list("carRatings")
        #expect(cases.count >= 20)
        for c in cases {
            let r = c["r"].flatMap { $0.isNull ? nil : try? JSONDecoder().decode(CarRatings.self, from: JSONEncoder().encode($0)) }
            let mine = w.view(r)
            guard let want = c["view"], !want.isNull else { #expect(mine == nil, "\(String(describing: r))"); continue }
            let got = try #require(mine, "\(String(describing: r))")
            #expect(got.title == want["title"]?.string)
            if let s = want["safety"], !s.isNull {
                let mine = try #require(got.safety)
                #expect(mine.of == s["of"]?.string && mine.lead == s["lead"]?.string && mine.pick == s["pick"]?.string, "\(mine)")
                #expect(mine.foot == s["foot"]?.string && mine.link == s["link"]?.string && mine.href == s["href"]?.string, "\(mine)")
                let lines: [JSON] = if case let .array(a) = s["lines"] { a } else { [] }
                #expect(mine.lines == lines.map { StarLine(stars: Int($0["stars"]?.number ?? 0), line: $0["line"]?.string ?? "?") }, "\(mine)")
            } else { #expect(got.safety == nil) }
            if let f = want["fuel"], !f.isNull {
                let lines: [JSON] = if case let .array(a) = f["lines"] { a } else { [] }
                #expect(got.fuel?.lines == lines.compactMap(\.string) && got.fuel?.foot == f["foot"]?.string, "\(String(describing: got.fuel))")
            } else { #expect(got.fuel == nil) }
        }
        #expect(!w.helpAnchor.isEmpty && !w.helpAnchor.contains("#") && w["about"].hasSuffix("›"))
    }

    @Test func sideBySide() throws {
        let w = try words()
        let cases = MemberWordsTests.list("safetyCell")
        #expect(cases.count >= 5)
        for c in cases { #expect(w.cell(c["safety"]?.number.map(Int.init), c["safety_top"]?.number.map(Int.init)) == c["out"]?.string, "\(c)") }
    }

    @Test func aListingCarriesThem() throws {
        let car = try TyrebiterAPI.parseListing(Fixture.api("lot-rated.json"))
        let v = try #require(try words().view(car.ratings))
        #expect(v.title == "Safety and fuel" && v.safety?.of == "Toyota Corolla, 2007 to 2013" && v.safety?.lines.map(\.stars) == [2, 3, 3])
        #expect(v.fuel?.lines.first == "7.3 to 7.7 litres every 100 km")
        // nothing on anything else
        #expect(try TyrebiterAPI.parseListing(Fixture.api("lot-buynow.json")).ratings == nil)
    }
}
