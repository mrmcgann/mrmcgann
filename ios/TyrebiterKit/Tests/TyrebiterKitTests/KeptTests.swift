import Foundation
import Testing
@testable import TyrebiterKit

/// What we keep and what we don't (migrations 181 and 183): when a date of birth's asked for, a cash-out that waits, and an account that's
/// changed since somebody bought, word for word with the website's (tests/fixtures/words/app.json's sameName, newName, cashoutLines and
/// accountNote cases). The Android app's KeptTest reads the same.
struct KeptTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    @Test func aDateOfBirthIsAskedForOnceAndWhenTheNameChanges() throws {
        #expect(Self.list("sameName").count == 9 && Self.list("newName").count == 6)
        for c in Self.list("sameName") { #expect(Birthday.sameName(c["a"]?.string, c["b"]?.string) == c["out"]?.bool, "\(c)") }
        for c in Self.list("newName") {
            let p = c["p"]
            #expect(Birthday.newName(done: p?["details_done"]?.bool == true, first: p?["first_name"]?.string, last: p?["last_name"]?.string,
                                     typedFirst: c["first"]?.string ?? "", typedLast: c["last"]?.string ?? "") == c["out"]?.bool, "\(c)")
        }
        // what's sent: one only when it's given
        var d = Details()
        d.firstName = "Mel"
        #expect(d.json["dob"] == nil)
        d.dob = "1990-01-02"
        #expect(d.json["dob"]?.string == "1990-01-02")
        #expect(Birthday.asked(nil, d, refused: false) && Birthday.asked(nil, d, refused: true) && !Birthday.renames(nil, d))
        let w = try #require(try Fixture.shared().words.account).birthday
        #expect(w["label"] == "Date of birth" && w["hint"].contains("We don't keep it") && !w["renamed"].isEmpty)
    }

    @Test func aCashOutSaysWhyItWaits() throws {
        let words = try #require(try Fixture.shared().words.balance).cashout
        #expect(Self.list("cashoutLines").count == 9)
        for c in Self.list("cashoutLines") {
            let w = c["w"]
            let want: [String] = { if case let .array(a)? = c["out"] { return a.compactMap(\.string) }; return [] }()
            let now = try #require(Words.instant(c["now"]?.string))
            #expect(Cashout.lines(waitUntil: w?["wait_until"]?.string, why: w?["wait_why"]?.string, held: w?["held"]?.bool == true, now: now, words: words) == want, "\(c)")
        }
        let out = try JSONDecoder().decode(Withdrawal.self, from: Data(#"{"id": 4, "payout": 25.9, "status": "requested", "account": "•••678", "wait_until": "2027-01-05T05:15:00Z", "wait_why": "reset", "held": true}"#.utf8))
        #expect(out.waitUntil == "2027-01-05T05:15:00Z" && out.waitWhy == "reset" && out.held)
    }

    @Test func anAccountThatsChangedSaysSoBeforeItsPaid() throws {
        let words = try #require(try Fixture.shared().words.buy).purchase
        #expect(Self.list("accountNote").count == 6)
        for c in Self.list("accountNote") {
            guard let p = c["pay"], !p.isNull else { continue }
            let pay = try JSONDecoder().decode(PurchaseDetail.Pay.self, from: JSONEncoder().encode(p))
            #expect(pay.note(words: words) == c["out"]?.string, "\(c)")
        }
    }
}
