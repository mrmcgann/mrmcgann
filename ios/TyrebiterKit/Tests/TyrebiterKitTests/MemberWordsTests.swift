import Foundation
import Testing
@testable import TyrebiterKit

/// The website's own sums and sentences for members (tests/fixtures/words/app.json, written from src/lib by
/// api/tools/export-shared.mjs), word for word. The Android app's tests read the same cases.
struct MemberWordsTests {
    static let cases: JSON = (try? JSONDecoder().decode(JSON.self, from: Fixture.data("tests/fixtures/words/app.json"))) ?? .null
    static var now: Date { Words.instant(cases["now"]?.string)! }

    static func list(_ key: String) -> [JSON] {
        if case let .array(a) = cases[key] { return a }
        return []
    }

    static func num(_ j: JSON?) -> Double? { j?.number }
    static func int(_ j: JSON?) -> Int? { j?.number.map { Int($0) } }

    @Test func money() {
        #expect(Self.list("money").count > 30)
        for c in Self.list("money") {
            let n = Self.num(c["n"])!
            let got = c["auto"] == true ? Words.moneyAuto(n) : Words.money(n, cents: c["cents"] == true)
            #expect(got == c["out"]?.string, "money(\(n))")
        }
    }

    @Test func times() {
        for c in Self.list("ago") { #expect(Words.ago(c["iso"]?.string, now: Self.now) == c["out"]?.string, "ago \(c["iso"]?.string ?? "")") }
        for c in Self.list("dateTime") { #expect(Words.dateTime(c["iso"]?.string) == c["out"]?.string) }
        for c in Self.list("dateLong") { #expect(Words.dateLong(c["iso"]?.string) == c["out"]?.string) }
        for c in Self.list("day") { #expect(Words.day(c["iso"]?.string) == c["out"]?.string) }
        #expect(Self.list("dateTime").count == 21)
    }

    @Test func account() {
        for c in Self.list("maskMobile") { #expect(Words.maskMobile(c["m"]?.string) == c["out"]?.string) }
        for c in Self.list("accountStatus") {
            let p = c["profile"]
            let balance: Double? = p?["balance"].map { $0.isNull ? nil : $0.jsNumber } ?? nil
            let s = Words.accountStatus(detailsDone: p?["details_done"] == true, mobileVerified: p?["mobile_verified"] == true, balance: balance,
                                        missing: Self.int(c["missing"])!, min: Self.num(c["min"])!)
            #expect(s.title == c["title"]?.string && s.body == c["body"]?.string)
        }
        for c in Self.list("suspended") { #expect(Words.suspendedLine(c["reason"]?.string) == c["out"]?.string) }
        for c in Self.list("joinSteps") {
            let steps = Words.joinSteps(min: Self.num(c["min"])!)
            guard case let .array(want) = c["steps"] else { Issue.record("no steps"); continue }
            #expect(steps.count == want.count)
            for (s, w) in zip(steps, want) { #expect(s.n == Self.int(w["n"]) && s.title == w["title"]?.string && s.detail == w["detail"]?.string) }
        }
    }

    /// Personal and business memberships (migration 87): My Tyrebiter's line, List an item's, what a profile says and what joining sends.
    @Test func memberships() throws {
        let words = try #require(try Fixture.shared().words.account?.membership)
        #expect(words.kinds.map(\.value) == ["personal", "business"] && !words["switchAgree"].isEmpty)
        #expect(Self.list("membershipLine").count == 5)
        for c in Self.list("membershipLine") {
            #expect(Words.membershipLine(c["membership"]?.string, since: c["since"]?.string, words: words) == c["out"]?.string, "\(c["since"]?.string ?? "")")
        }
        #expect(Self.list("sellingAsLine").count == 3)
        for c in Self.list("sellingAsLine") { #expect(Words.sellingAsLine(c["name"]?.string, words: words) == c["out"]?.string) }
        let business = try JSONDecoder().decode(Profile.self, from: Data(#"{"id":"u1","membership":"business","business_since":"2026-12-21T01:00:00Z","gst_registered":true,"company_name":"Mel Motors"}"#.utf8))
        #expect(business.isBusiness && business.gstRegistered && business.businessSince != nil && Details(business).company == "Mel Motors")
        let personal = try JSONDecoder().decode(Profile.self, from: Data(#"{"id":"u2"}"#.utf8))
        #expect(!personal.isBusiness && !personal.gstRegistered && Details(personal).json["membership"] == nil)
        var joining = Details()
        joining.business = true
        joining.company = "Mel Motors"
        joining.gst = true
        #expect(joining.json["membership"]?.string == "business" && joining.json["company"]?.string == "Mel Motors" && joining.json["gst"] == true)
    }

    @Test func watchlist() throws {
        let buy = try #require(try Fixture.shared().words.buy)
        let asking = buy.asking
        #expect(Self.list("watchState").count > 100 && Self.list("watchState").contains { $0["lot"]?["method"]?.string == "classified" })
        #expect(Self.list("watchState").filter { $0["lot"]?["method"]?.string == "buynow" }.count >= 12)
        // the board's own defaults are the website's words
        #expect(buy.buyOnly["label"] == "Buy Now" && buy.buyOnly["type"] == "Buy Now only" && asking["label"] == "Asking price")
        for c in Self.list("watchState") {
            let l = c["lot"]
            let s = Words.watchState(status: l?["status"]?.string ?? "", endsAt: l?["ends_at"]?.string, myMax: Self.num(l?["my_max"]),
                                     leader: l?["leader"]?.string, winner: l?["winner"]?.string, mask: l?["mask"]?.string, invoiceId: l?["invoice_id"]?.string, now: Self.now,
                                     method: l?["method"]?.string, soldPrice: Self.num(l?["sold_price"]), askingLabel: asking["label"], buyLabel: buy.buyOnly["label"])
            #expect(s.k == c["k"]?.string && s.t == c["t"]?.string && s.tone == c["tone"]?.string, "\(l ?? .null)")
            #expect(Words.watchResult(status: l?["status"]?.string ?? "", k: s.k, soldPrice: Self.num(l?["sold_price"]), currentBid: Self.num(l?["current_bid"]),
                                      method: l?["method"]?.string, buyType: buy.buyOnly["type"]) == c["result"]?.string)
        }
        for c in Self.list("watchSummary") {
            let n = c["counts"]
            #expect(Words.watchSummary(total: Self.int(n?["total"])!, live: Self.int(n?["live"])!, soon: Self.int(n?["soon"])!, winning: Self.int(n?["winning"])!,
                                       outbid: Self.int(n?["outbid"])!) == c["out"]?.string)
        }
        for c in Self.list("outbidOn") { #expect(Words.outbidOn(Self.int(c["n"])!) == c["out"]?.string) }
        for c in Self.list("reserveTag") { #expect(Words.reserveTag(hasReserve: c["has_reserve"] == true, reserveMet: c["reserve_met"] == true).t == c["out"]?.string) }
        for c in Self.list("removed") { #expect(Words.removed(c["title"]?.string ?? "") == c["out"]?.string) }
        let choices = try #require(try Fixture.shared().words.remind?.choices)
        for c in Self.list("remind") {
            let hours = Self.int(c["hours"])
            if let option = c["option"]?.string {
                #expect(Words.remindOption(hours, label: c["label"]?.string ?? "") == option)
            } else {
                #expect(Words.remindLabel(hours, choices: choices) == c["label"]?.string)
            }
        }
    }

    @Test func alerts() {
        #expect(Self.list("alertOn").count == 168)
        for c in Self.list("alertOn") {
            var prefs: [String: [String: Bool]]?
            if case let .object(o) = c["prefs"] {
                prefs = o.mapValues { v in
                    guard case let .object(ch) = v else { return [:] }
                    return ch.compactMapValues(\.bool)
                }
            }
            #expect(Words.alertOn(prefs, kind: c["kind"]?.string ?? "", channel: c["ch"]?.string ?? "", marketplace: c["market"] == true) == (c["out"] == true))
        }
    }

    @Test func balance() {
        for c in Self.list("balance") {
            var settings: [String: JSON]?
            if case let .object(o) = c["settings"] { settings = o }
            let r = BalanceRules(settings)
            let want = c["rules"]
            #expect(r.minTopup == Self.num(want?["minTopup"]) && r.maxTopup == Self.num(want?["maxTopup"]) && r.feeRate == Self.num(want?["feeRate"]))
            #expect(r.feeMin == Self.num(want?["feeMin"]) && r.withdrawalFee == Self.num(want?["withdrawalFee"]) && r.minWithdrawal == Self.num(want?["minWithdrawal"]))
            #expect(r.leastWithdrawal == Self.num(c["minWithdrawal"]))
            #expect(r.authenticateLine == c["authenticate"]?.string && r.feeLine == c["feeLine"]?.string && r.withdrawLine == c["withdraw"]?.string)
            // in debt, the least a top-up can be is what's owed (migration 133)
            if case let .array(least) = c["least"] {
                for l in least {
                    let balance: Double? = l["balance"].flatMap { $0.isNull ? nil : $0.number }
                    #expect(r.least(balance: balance) == Self.num(l["out"]), "\(String(describing: balance))")
                }
            }
            guard case let .array(fees) = c["fees"] else { continue }
            for f in fees {
                let amount = Self.num(f["amount"])!
                #expect(r.fee(amount) == Self.num(f["fee"]) && r.payout(amount) == Self.num(f["payout"]), "\(amount)")
            }
        }
        for c in Self.list("gstMonth") { #expect(Words.gstMonthName(c["month"]?.string ?? "") == c["out"]?.string) }
    }
}
