import Foundation
import Testing
@testable import TyrebiterKit

/// Bidding, both ways (migration 154), word for word and dollar for dollar with the website (src/lib/bidding.ts, through
/// tests/fixtures/words/app.json): what a bid box starts at, says, refuses and asks, for each side of a listing. The Android
/// app's tests read the same cases.
struct BiddingTests {
    static func num(_ j: JSON?) -> Double? { BuyingTests.num(j) }
    static func side(_ s: JSON?) -> BidSide {
        BidSide(bid: num(s?["bid"]) ?? 0, bids: Int(num(s?["bids"]) ?? 0), start: num(s?["start"]) ?? 0, reserve: s?["reserve"] == true, buyNow: num(s?["buyNow"]),
                leading: s?["leading"] == true, max: num(s?["max"]), auto: s?["auto"] == true)
    }
    static func list(_ j: JSON?) -> [JSON] {
        if case let .array(a) = j { return a }
        return []
    }
    static func words() throws -> Bidding { Bidding(try #require(try Fixture.shared().words.buy).bidding) }

    @Test func everySideOfAListing() throws {
        let b = try Self.words()
        let cases = MemberWordsTests.list("bidding")
        #expect(cases.count >= 20)
        for c in cases {
            let s = Self.side(c["s"])
            #expect(s.next == Self.num(c["next"]) && s.most == Self.num(c["most"]) && s.either == (c["either"] == true), "\(s)")
            #expect(b.front(s) == c["front"]?.string && b.tag(s) == c["tag"]?.string, "\(s)")
            for p in Self.list(c["picks"]) {
                let picked: Bool? = p["picked"] == true ? true : p["picked"] == false ? false : nil
                #expect(s.isAuto(picked: picked) == (p["auto"] == true), "\(s) \(String(describing: picked))")
            }
            let ways = Self.list(c["ways"])
            #expect(ways.count == 2)
            for w in ways {
                let auto = w["auto"] == true
                #expect(s.starts(auto: auto) == Self.num(w["start"]) && s.least(auto: auto) == Self.num(w["least"]), "\(s) \(auto)")
                #expect(b.hint(s, auto: auto) == w["hint"]?.string && b.button(s, auto: auto) == w["button"]?.string)
                for a in Self.list(w["amounts"]) {
                    let n = try #require(Self.num(a["n"]))
                    #expect(b.problem(s, amount: n, auto: auto) == a["problem"]?.string, "\(s) \(auto) \(n)")
                    guard let k = a["check"], !k.isNull else { continue }
                    let got = b.check(s, name: "2018 Toyota HiLux SR5", amount: n, auto: auto)
                    #expect(got == Bidding.Check(title: k["title"]?.string ?? "", lead: k["lead"]?.string ?? "", pay: k["pay"]?.string ?? "", go: k["go"]?.string ?? "",
                                                 spare: k["spare"]?.string, sure: k["sure"]?.string), "\(s) \(auto) \(n)")
                }
            }
        }
        for c in MemberWordsTests.list("bidYours") { #expect(b.yours(Self.num(c["max"])!, auto: c["auto"] == true) == c["out"]?.string) }
    }

    @Test func howItWent() throws {
        let b = try Self.words()
        let cases = MemberWordsTests.list("bidDone")
        #expect(cases.count == 48)
        for c in cases {
            let d = try #require(c["d"])
            let answer = try JSONDecoder().decode(BidAnswer.self, from: JSONEncoder().encode(d))
            let got = b.done(answer, max: Self.num(d["max"])!, auto: d["auto"] == true)
            #expect(got.text == c["out"]?["text"]?.string && got.ok == (c["out"]?["ok"] == true), "\(d)")
        }
    }

    @Test func theAmount() {
        var s = BidSide(bid: 500, bids: 4, start: 100)
        var d = BidDraft()
        // the next bid until they type one
        #expect(d.amount(s) == "505" && !d.auto(s))
        s.bid = 510
        d.keep(s)
        #expect(d.amount(s) == "515")
        d.type("600")
        s.bid = 550
        d.keep(s)
        #expect(d.typed(s) == 600)
        s.bid = 650   // it's been passed
        d.keep(s)
        #expect(d.amount(s) == "655")
        // held while they confirm it, whatever anyone else bids
        d.hold(s)
        s.bid = 700
        d.keep(s)
        #expect(d.typed(s) == 655)
        d.back(s)
        #expect(d.amount(s) == "705")
        // an auto-bid they have already is on; in front, that's all there is, starting at the one they have
        s.max = 690
        s.auto = true
        #expect(d.auto(s))
        d.pick(false)
        #expect(!d.auto(s))
        s.leading = true
        s.max = 900
        #expect(d.auto(s) && d.amount(s) == "900")
        #expect(BidDraft.digits("$1,250") == 1250 && BidDraft.digits("") == 0)
    }

    @Test func theLimit() {
        #expect(BidSide.limit(500) == 5000 && BidSide.limit(0) == 1000 && BidSide.limit(99) == 1000 && BidSide.limit(24_950) == 249_500)
    }

    @Test func fromTheWatchlist() throws {
        let json = #"{"id":901,"title":"Winch","status":"live","method":"auction","start_price":100,"current_bid":400,"bid_count":5,"has_reserve":true,"reserve_met":false,"buy_now_price":900,"leader":"Oure Snavi","mask":"Oure Snavi","my_max":450,"my_auto":true,"watched":true}"#
        var item = try JSONDecoder().decode(WatchItem.self, from: Data(json.utf8))
        #expect(item.side == BidSide(bid: 400, bids: 5, start: 100, reserve: true, buyNow: 900, leading: true, max: 450, auto: true))
        item.leader = "Lusa Tino"
        #expect(!item.side.leading)
        item.leader = nil
        item.mask = nil
        #expect(!item.side.leading)
    }
}
