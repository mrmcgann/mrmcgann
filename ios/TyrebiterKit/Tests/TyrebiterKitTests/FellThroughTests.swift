import Foundation
import Testing
@testable import TyrebiterKit

/// A sale that falls through, the reference site's way (migration 142), and refunds of our fees: the lines word for word with the
/// website's (tests/fixtures/words/app.json's brisbaneWhen, fellThroughSellerLine, fellThroughBuyerLines,
/// fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem and refundLines cases), the limits shared.json
/// gives, and the seller's sale and the buyer's purchase as the API sends them. The Android app's FellThroughTest reads
/// the same.
struct FellThroughTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    static func view(_ j: JSON?) throws -> FellThroughView? {
        guard let j, !j.isNull else { return nil }
        return try JSONDecoder().decode(FellThroughView.self, from: JSONEncoder().encode(j))
    }

    static func options(_ j: JSON?) throws -> FellThroughOptions? {
        guard let j, !j.isNull else { return nil }
        return try JSONDecoder().decode(FellThroughOptions.self, from: JSONEncoder().encode(j))
    }

    static func items(_ j: JSON?) -> [JSON] {
        if case let .array(a)? = j { return a }
        return []
    }

    @Test func theLimitsAreTheWebsites() throws {
        let raw = try JSONDecoder().decode(JSON.self, from: Fixture.data("ios/Tyrebiter/Resources/shared.json"))
        for side in ["mine", "buy"] {
            let limits = raw["words"]?[side]?["fellThrough"]?["limits"]
            #expect(limits?["answerDays"]?.number == Double(FellThrough.answerDays))
            #expect(limits?["applyDays"]?.number == Double(FellThrough.applyDays))
            #expect(limits?["noteMax"]?.number == Double(FellThrough.noteMax))
            #expect(limits?["answerMin"]?.number == Double(FellThrough.answerMin))
        }
        #expect(FellThrough.grouped(1000) == "1,000" && FellThrough.grouped(45) == "45" && FellThrough.grouped(1234567) == "1,234,567")
    }

    @Test func theLinesAreTheWebsites() throws {
        let shared = try Fixture.shared()
        let mine = try #require(shared.words.mine)
        let buy = try #require(shared.words.buy).fellThrough
        #expect(Self.list("brisbaneWhen").count == 6)
        for c in Self.list("brisbaneWhen") {
            #expect(FellThrough.when(c["iso"]?.string) == (c["out"]?.string ?? ""), "\(c)")
        }
        #expect(Self.list("fellThroughSellerLine").count == 11)
        for c in Self.list("fellThroughSellerLine") {
            let now = try #require(Words.instant(c["now"]?.string))
            #expect(FellThrough.sellerLine(try Self.view(c["v"]), now: now, words: mine.fellThrough) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("fellThroughBuyerLines").count == 10)
        for c in Self.list("fellThroughBuyerLines") {
            let now = try #require(Words.instant(c["now"]?.string))
            let got = FellThrough.buyerLines(try Self.view(c["v"]), total: c["total"]?.number ?? 0, now: now, words: buy)
            let out = c["out"]
            let want: FellThroughBuyerLines? = out == nil || out?.isNull == true ? nil
                : FellThroughBuyerLines(title: out?["title"]?.string ?? "", lines: Self.items(out?["lines"]).compactMap(\.string), ask: out?["ask"]?.bool ?? false)
            #expect(got == want, "\(c)")
        }
        #expect(Self.list("fellThroughCancelledLine").count == 12)
        for c in Self.list("fellThroughCancelledLine") {
            let seller = c["seller"]?.bool ?? false
            let got = FellThrough.cancelledLine(try Self.view(c["v"]), day: c["day"]?.string, seller: seller, words: seller ? mine.fellThrough : buy)
            #expect(got == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("fellThroughChoices").count == 4)
        for c in Self.list("fellThroughChoices") {
            let got = FellThrough.choices(try Self.options(c["o"]), labels: mine.failedReasons, words: mine.fellThrough)
            let want = Self.items(c["out"]).map { FellThroughChoice(reason: $0["reason"]?.string ?? "", label: $0["label"]?.string ?? "", from: $0["from"]?.string) }
            #expect(got == want, "\(c)")
        }
        #expect(Self.list("fellThroughNoteProblem").count == 6)
        for c in Self.list("fellThroughNoteProblem") {
            #expect(FellThrough.noteProblem(c["note"]?.string ?? "", min: Int(c["min"]?.number ?? 0), words: buy) == c["out"]?.string, "\(c)")
        }
    }

    @Test func theRefundLinesAreTheWebsites() throws {
        let words = try #require(try Fixture.shared().words.balance).refunds
        #expect(words["title"] == "Refunds of our fees" && words.map("to")["card"] == "Back to your card")
        #expect(Self.list("refundLines").count == 6)
        for c in Self.list("refundLines") {
            let r = c["r"]
            #expect(Refunds.whereLine(to: r?["to"]?.string ?? "", status: r?["status"]?.string ?? "", words: words) == c["where"]?.string, "\(c)")
            let paper = Refunds.paper(note: r?["note"]?.string, receipt: r?["receipt"]?.string, invoice: r?["invoice"]?.string, words: words)
            let want: RefundPaper? = c["paper"]?.isNull == false ? RefundPaper(kind: c["paper"]?["kind"]?.string ?? "", label: c["paper"]?["label"]?.string ?? "") : nil
            #expect(paper == want, "\(c)")
            #expect(Refunds.why(r?["why"]?.string ?? "", words: words) == c["why"]?.string, "\(c)")
        }
    }

    @Test func theSaleAndThePurchaseDecode() throws {
        // the seller's sale (seller_lot_sale()), with where telling us is up to and what can be told now
        let sale = try JSONDecoder().decode(SellerSale.self, from: Data("""
            {"invoice": "e1", "ref": "TB-1", "price": 15500, "status": "deposit_paid", "cancel_reason": null,
             "problem": {"id": 7, "reason": "pulled_out", "note": null, "status": "open", "how": null, "paid": false, "auto_at": "2026-12-28T15:27:00Z",
                         "answer": null, "staff_at": null, "relist": null},
             "fall_through": null}
            """.utf8))
        #expect(sale.problem?.id == 7 && sale.problemOpen && sale.fallThrough == nil)
        let words = try #require(try Fixture.shared().words.mine).fellThrough
        #expect(FellThrough.sellerLine(sale.problem, words: words)
            == "We've asked your buyer to confirm. If they don't answer, the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time).")
        let fresh = try JSONDecoder().decode(SellerSale.self, from: Data("""
            {"invoice": "e2", "ref": "TB-2", "price": 100, "status": "paid", "problem": null,
             "fall_through": {"until": "2027-02-03T00:00:00Z", "late": false, "paid": true, "reasons": [{"reason": "agreed", "from": null}]}}
            """.utf8))
        #expect(fresh.fallThrough?.canTell == true && fresh.fallThrough?.reasons.map(\.reason) == ["agreed"])
        let cancelled = try JSONDecoder().decode(SellerSale.self, from: Data("""
            {"invoice": "e3", "ref": "TB-3", "price": 100, "status": "cancelled", "cancelled_by": "seller", "cancelled_day": "2026-12-29", "cancel_reason": "agreed",
             "problem": {"id": 8, "reason": "agreed", "status": "approved", "how": "agreed", "relist": 10950}}
            """.utf8))
        #expect(cancelled.cancelReason == "agreed" && cancelled.problem?.relist == 10950)
        #expect(FellThrough.cancelledLine(cancelled.problem, day: cancelled.cancelledDay, seller: true, words: words)
            == "You told us the sale wasn't going ahead and your buyer agreed, so it was cancelled on Tuesday 29 December.")
        // the buyer's purchase carries what the seller said
        let purchase = try JSONDecoder().decode(PurchaseDetail.self, from: Data("""
            {"purchase": {"id": "inv-9", "ref": "TB-9", "lot_id": 10900, "status": "deposit_paid", "price": 289},
             "lot": {"title": "Bosch alternator"}, "contacts": {"total": 289},
             "problem": {"id": 7, "reason": "no_pay", "note": "Nothing in my account", "status": "open", "paid": false, "auto_at": "2026-12-28T15:27:00Z"}}
            """.utf8))
        let buy = try #require(try Fixture.shared().words.buy).fellThrough
        let lines = try #require(FellThrough.buyerLines(purchase.problem, total: purchase.toPay, words: buy))
        #expect(lines.ask && lines.lines == ["The seller says your payment hasn't arrived.", "They say: \"Nothing in my account.\"",
                                            "If that's right, you don't need to do anything: the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time). If you still want it, tell us before then."])
    }
}
