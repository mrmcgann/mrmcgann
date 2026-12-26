import Foundation
import Testing
@testable import TyrebiterKit

/// Ads in the apps (migration 121; register section 69): what a spot shows, where the ads go among results, why one's
/// there, the size a spot shows, what a page is about and a view's body, held to the website's answers (app.json's adFor,
/// feedAdSlots, adWhy, boxFor, searchContext, listingContext and adSeenBody cases); the words, and the API's own answer
/// (tests/fixtures/api/ads.json); and the calls, with the network pretended.
struct AdsTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func words() throws -> AdWords { try #require(try Fixture.shared().words.ads) }
    static func decode<T: Decodable>(_ type: T.Type, _ j: JSON?) throws -> T { try JSONDecoder().decode(type, from: try JSONEncoder().encode(j ?? .null)) }

    static func context(_ j: JSON?) -> AdContext {
        AdContext(cat: j?["cat"]?.string, state: j?["state"]?.string, min: j?["min"]?.number, max: j?["max"]?.number, pc: j?["pc"]?.string)
    }

    /// A member's own audience as a case gives it (none: nobody's).
    static func mine(_ j: JSON?) throws -> AdAudience? {
        guard let j, !j.isNull else { return nil }
        return try decode(AdAudience.self, j)
    }

    @Test func whatASpotShowsIsTheWebsites() throws {
        let words = try Self.words()
        let lists = MemberWordsTests.cases["adLists"]
        guard case let .array(bannerLists)? = lists?["banners"], case let .array(settings)? = lists?["settings"] else { Issue.record("no adLists"); return }
        let banners = try bannerLists.map { try Self.decode([AdBanner].self, $0) }
        let spots = try settings.map { try Self.decode([String: JSON].self, $0["spots"]) }
        #expect(Self.list("adFor").count >= 900)
        for c in Self.list("adFor") {
            let data = AdsData(spots: spots[Int(c["set"]?.number ?? 0)], banners: banners[Int(c["list"]?.number ?? 0)])
            let now = c["now"]?.number.map { Date(timeIntervalSince1970: $0 / 1000) }
            let got = AdLines.pick(c["spot"]?.string ?? "", data: data, words: words, now: now, n: Int(c["n"]?.number ?? 0), ctx: Self.context(c["ctx"]), mine: try Self.mine(c["mine"]))
            #expect(got.map { Double($0.id) } == c["out"]?.number, "\(c)")
        }
    }

    /// A business's Deal Booster (migration 149): shown only to its audience, and why it's theirs, held to the website's.
    @Test func aDealBoostersAudienceIsTheWebsites() throws {
        let lists = MemberWordsTests.cases["adLists"]
        guard case let .array(bannerLists)? = lists?["banners"], bannerLists.count == 3 else { Issue.record("no Deal Booster list"); return }
        let boost = try Self.decode([AdBanner].self, bannerLists[2])
        #expect(boost.first { $0.id == 41 }?.aim == AdAim(who: true, pcs: ["4350", "4352"]) && boost.first { $0.id == 41 }?.campaign == 41)
        #expect(Self.list("adChosen").count >= 40)
        for c in Self.list("adChosen") {
            let b = try #require(boost.first { Double($0.id) == c["id"]?.number })
            #expect(AdLines.chosen(b, ctx: Self.context(c["ctx"]), mine: try Self.mine(c["mine"])) == c["out"]?.string, "\(c)")
        }
        // a member's own audience as /api/ads/mine gives it: anything else is none
        let a = try JSONDecoder().decode(AdAudience.self, from: Data(#"{"on":true,"place":[41,"x",-1,2.5],"looked":[42]}"#.utf8))
        #expect(a == AdAudience(on: true, place: [41], looked: [42]))
        #expect(try JSONDecoder().decode(AdAudience.self, from: Data(#"{"on":"true"}"#.utf8)) == AdAudience())
    }

    @Test func theRestOfTheRulesAreTheWebsites() throws {
        let words = try Self.words()
        #expect(Self.list("feedAdSlots").count >= 80)
        for c in Self.list("feedAdSlots") {
            let got = AdLines.feedSlots(count: Int(c["count"]?.number ?? 0), cols: Int(c["cols"]?.number ?? 1))
            let want: [FeedAdSlot] = {
                guard case let .array(a)? = c["out"] else { return [] }
                return a.map { FeedAdSlot(after: Int($0["after"]?.number ?? -1), spot: $0["spot"]?.string ?? "", n: Int($0["n"]?.number ?? -1)) }
            }()
            #expect(got == want, "\(c)")
        }
        #expect(Self.list("adWhy").count == 60)
        for c in Self.list("adWhy") {
            let b = c["b"]
            let aim = try b?["aim"].map { try Self.decode(AdAim.self, $0) }
            #expect(AdLines.why(kind: b?["kind"]?.string ?? "", buy: b?["buy"]?.string, aim: aim, chosen: c["chosen"]?.string, words: words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("boxFor") {
            #expect(AdLines.box(c["spot"]?.string ?? "", width: c["width"]?.number ?? 0, words: words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("searchContext") {
            var f: [String: String] = [:]
            if case let .object(o)? = c["f"] { for (k, v) in o { f[k] = v.string } }
            #expect(AdLines.searchContext(f) == Self.context(c["out"]), "\(c)")
        }
        for c in Self.list("listingContext") {
            let l = c["l"]
            let bid = l?["current_bid"].map(\.jsNumber).flatMap { $0.isFinite ? $0 : nil }
            let start = l?["start_price"].map(\.jsNumber).flatMap { $0.isFinite ? $0 : nil }
            #expect(AdLines.listingContext(category: l?["category"]?.string, state: l?["state"]?.string, currentBid: bid, startPrice: start) == Self.context(c["out"]), "\(c)")
        }
        for c in Self.list("adSeenBody") {
            let got = AdLines.seenBody(id: Int64(c["id"]?.number ?? 0), spot: c["spot"]?.string ?? "", size: c["size"]?.string, ctx: c["ctx"].flatMap { $0.isNull ? nil : Self.context($0) })
            #expect(got == c["out"], "\(c)")
        }
    }

    @Test func theWordsAreTheWebsites() throws {
        let w = try Self.words()
        #expect(w.label["paid"] == "Advertisement" && w.label["ours"] == "From Tyrebiter")
        #expect(w["title"] == "About this ad" && w["report"] == "Report this ad" && w["aimed"].contains("{what}"))
        #expect(w.reasons.map(\.key) == ["misleading", "offensive", "age", "other"] && w.noteMax == 500)
        #expect(w.sizes["702x367"] == AdWords.Size(w: 702, h: 367) && w.native.logo == "200x200" && w.also["native"] == ["200x200"])
        #expect(w.boxes["search"]?.map(\.size) == ["300x250", "728x90"] && w.defaults.spots["native"] == true && w.names.states["QLD"] == "Queensland")
        // migration 149: why a Deal Booster is theirs, what advertisers never learn, and the switch on Recently viewed
        #expect(w["looked"].contains("looked at the business's listings") && w["never"].contains("never learn who you are") && !w["personalLink"].isEmpty)
        #expect(w.switch["title"] == "Show me ads based on what I look at" && w.switch["off"]?.isEmpty == false)
    }

    @Test func theAPIsOwnAnswerReads() throws {
        let ads = try JSONDecoder().decode(AdsData.self, from: try Fixture.api("ads.json"))
        let words = try Self.words()
        #expect(ads.banners.count == 4 && ads.on("native", words: words) && ads.on("search", words: words))
        let native = try #require(ads.banners.first { $0.native != nil })
        #expect(native.native?.headline == "Tow it home for Christmas" && native.urls["702x367"]?.hasPrefix("https://") == true && native.buy == "views")
        #expect(native.aim == AdAim(cats: ["cars"], states: [], min: nil, max: nil) && native.weight == 96.25)
        let now = try #require(Words.instant("2026-12-23T12:00:00+10:00"))
        let cars = AdLines.searchContext(["cat": "cars", "state": "QLD", "max": "40000"])
        #expect(AdLines.pick("native", data: ads, words: words, now: now, n: 0, ctx: cars)?.id == 33)
        #expect(AdLines.pick("search", data: ads, words: words, now: now, n: 0, ctx: cars)?.id == 32)
        // a page about boats: Coast Utes' campaign isn't aimed at it, so ours shows
        #expect(AdLines.pick("search", data: ads, words: words, now: now, n: 0, ctx: AdContext(cat: "boats"))?.id == 31)
        #expect(AdLines.pick("watch", data: ads, words: words, now: now, n: 0, ctx: .none)?.id == 34)
        #expect(AdLines.why(ads.banners[1], words: words) == "A business chose to show it on searches and listings for Cars in Queensland or New South Wales, priced $15,000 to $60,000.")
        // a list the app can't read in places still gives what it can
        let odd = try JSONDecoder().decode(AdsData.self, from: Data(#"{"settings":null,"banners":[{"id":1,"kind":"ours","spots":["home"]},{"nope":true}]}"#.utf8))
        #expect(odd.banners.map(\.id) == [1] && odd.on("home", words: words) && odd.spots.isEmpty)
    }

    @Test func theCallsAreTheWebsites() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/ads": (200, String(decoding: (try? Fixture.api("ads.json")) ?? Data(), as: UTF8.self))
            case "/api/ads/click": (200, #"{"go":"https://tyrebiter.com.au/sell"}"#)
            case "/api/ads/report": (200, #"{"ok":true}"#)
            default: (204, "")
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: fake)
        #expect(try await api.ads().banners.count == 4)
        // a member's own audience (migration 149): asked as the member
        let mineFake = FakeAPI { r in r.path == "/api/ads/mine" && r.token == "a1" ? (200, #"{"on":true,"place":[41],"looked":[]}"#) : (401, #"{"error":"Log in"}"#) }
        let member = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: mineFake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        #expect(try await member.adsMine() == AdAudience(on: true, place: [41], looked: []))
        #expect(mineFake.requests.first?.method == "GET")
        let body = AdLines.seenBody(id: 31, spot: "home", size: "300x250", ctx: .none, app: "ios")
        await api.adSeen(body)
        #expect(await api.adClick(body) == "https://tyrebiter.com.au/sell")
        try await api.reportAd(id: 31, spot: "home", reason: "age", note: "  ")
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/ads", "/api/ads/seen", "/api/ads/click", "/api/ads/report"])
        #expect(sent[1].json == ["id": 31, "s": "home", "z": "300x250", "app": "ios"] && sent[1].method == "POST" && sent[1].token == nil)
        #expect(sent[3].json == ["id": 31, "s": "home", "reason": "age", "app": "ios"])
        // offline, or an ad that's gone: nowhere to go
        let down = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: FakeAPI { _ in (-1, "") })
        #expect(await down.adClick(body) == nil)
    }
}
