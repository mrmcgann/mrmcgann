import Foundation
import Testing
@testable import TyrebiterKit

/// AutoPay (migration 133): a member's as my_balance() gives it, and the balance's lines word for word with the
/// website's (tests/fixtures/words/app.json's "autopay" and "autopayDays"). The Android app's AutoPayTest reads
/// the same.
struct AutoPayTests {
    @Test func theBalancesLinesReadAsTheWebsitesDo() throws {
        let w = try #require(try Fixture.shared().words.autopay)
        #expect(w.limits.day == 4 && w.limits.hour == 9 && w.limits.limit == 500)
        #expect(w.word("onWebsite") == "Manage it on the website")
        #expect(w.pay["covers"]?.hasPrefix("With AutoPay on") == true)
        let days = MemberWordsTests.list("autopayDays")
        #expect(days.count >= 8)
        for d in days {
            let today = d["today"]?.string ?? ""
            #expect(AutoPayLines.chargeDay(today) == d["day"]?.string, "\(today)")
            #expect(AutoPayLines.nextChargeDay(today) == d["next"]?.string, "\(today)")
        }
        let cases = MemberWordsTests.list("autopay")
        #expect(cases.count >= 6)
        for c in cases {
            let data = try JSONEncoder().encode(c["a"])
            let a = try JSONDecoder().decode(AutoPayState.self, from: data)
            #expect(AutoPayLines.balanceLine(a, words: w) == c["balance"]?.string, "\(c)")
            #expect(AutoPayLines.owesLine(a, words: w) == c["owes"]?.string, "\(c)")
        }
        #expect(AutoPayLines.balanceLine(nil, words: w) == w.word("off"))
    }

    @Test func theBalanceCarriesIt() throws {
        let json = #"{"balance":-49,"authenticated_at":"2026-12-01T00:00:00Z","settings":{},"entries":[],"pending":[],"withdrawals":[],"autopay":{"on":true,"card":{"id":7,"name":"Visa ending 4242","brand":"visa","last4":"4242","exp_month":12,"exp_year":2030,"state":"ok"},"balance":-49,"owe":49,"next_on":"2027-01-07","charge":{"id":3,"due_on":"2027-01-07","owed":49,"fee":1.23,"total":50.23,"charged":null,"status":"told","card":"Visa ending 4242"}}}"#
        let b = try JSONDecoder().decode(Balance.self, from: Data(json.utf8))
        let a = try #require(b.autopay)
        #expect(a.on && a.cardName == "Visa ending 4242" && a.owe == 49 && a.charge?.total == 50.23 && a.charge?.dueOn == "2027-01-07")
        #expect(b.rules.least(balance: b.balance) == 10)
        #expect(b.rules.least(balance: -7.5) == 7.5)
        let off = try JSONDecoder().decode(Balance.self, from: Data(#"{"balance":0,"settings":{},"entries":[],"pending":[],"withdrawals":[]}"#.utf8))
        #expect(off.autopay == nil)
        // the saved cards say which card it charges, while it's on
        let cards = try JSONDecoder().decode(SavedCards.self, from: Data(#"{"max":5,"adding":true,"cards":[],"autopay":7}"#.utf8))
        #expect(cards.autopay == 7)
        #expect(try JSONDecoder().decode(SavedCards.self, from: Data(#"{"max":5,"adding":true,"cards":[],"autopay":null}"#.utf8)).autopay == nil)
    }

    @Test func thePlanPickerKnowsItsRoom() throws {
        let on = try JSONDecoder().decode(PlanView.self, from: Data(#"{"lotId":7,"balance":-20,"autopay":{"on":true,"room":500}}"#.utf8))
        #expect(on.autopayRoom == 500 && on.spendable == 480)
        let off = try JSONDecoder().decode(PlanView.self, from: Data(#"{"lotId":7,"balance":30,"autopay":null}"#.utf8))
        #expect(off.autopayRoom == 0 && off.spendable == 30)
    }
}
