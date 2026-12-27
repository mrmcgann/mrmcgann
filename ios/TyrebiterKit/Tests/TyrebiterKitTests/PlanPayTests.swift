import Foundation
import Testing
@testable import TyrebiterKit

/// Paying a listing fee (migrations 50, 82 and 132): on a business's monthly account, from the balance, with a saved card or
/// with a new one. The plan as the API gives it (tests/fixtures/api/plan-account.json and plan-covered.json), the words held
/// to the website's (app.json's accountPay and coveredLine), which way is offered first, and what each one sends. The Android
/// app's PlanPayTest is the same.
struct PlanPayTests {
    static func view(_ name: String) throws -> PlanView { try JSONDecoder().decode(PlanView.self, from: try Fixture.api(name)) }

    @Test func theWordsReadAsTheWebsites() throws {
        let shared = try Fixture.shared().words
        let w = try #require(shared.invoicing), sell = try #require(shared.sell)
        for c in MemberWordsTests.list("accountPay") {
            let due = c["due"]?.number ?? 0
            #expect(w.go(due, live: false) == c["go"]?.string && w.go(due, live: true) == c["goLive"]?.string, "\(c)")
            #expect(w.full(c["room"]?.number ?? 0) == c["full"]?.string && w.edit(due) == c["edit"]?.string, "\(c)")
        }
        #expect(MemberWordsTests.list("coveredLine").count == 5)
        for c in MemberWordsTests.list("coveredLine") {
            let covered = PlanCovered(tier: c["tier"]?.string ?? "", used: MemberWordsTests.int(c["used"]), limit: MemberWordsTests.int(c["limit"]), now: c["now"]?.bool ?? false)
            #expect(sell.covered.line(covered) == c["out"]?.string, "\(c)")
        }
        #expect(sell.covered.paidBy("premium") == "Your Premium dealer package")
        #expect(w.onInvoice("INV-00012") == "On invoice INV-00012" && w.title == "Monthly invoicing")
        // under the total
        let under = SellingTests.list("under", in: SellingTests.sell["plan"])
        #expect(under.count == 8)
        for c in under {
            var o: [String: JSON] = ["lotId": 1, "status": c["live"]?.bool == true ? "live" : "draft", "asking": c["asking"] ?? false]
            if let p = c["prices"], !p.isNull { o["prices"] = p }
            let v = try JSONDecoder().decode(PlanView.self, from: try JSONEncoder().encode(JSON.object(o)))
            #expect(Words.planUnder(due: c["due"]?.number ?? 0, onAccount: c["onAccount"]?.bool ?? false, v, words: sell) == c["out"]?.string, "\(c)")
        }
    }

    @Test func whichWayItsPaid() throws {
        var v = try Self.view("plan-account.json")
        #expect(v.account?.hold == false && v.account?.room == 500 && v.covered == nil && v.cards.map(\.last4) == ["4242", "4444"] && !v.locked)
        #expect(v.ways(byCard: true) == [.account, .balance, .saved(card: 2), .saved(card: 1), .newCard] && v.ways(byCard: false) == [.account, .balance])
        // a business's account first; the balance can't cover it, so it can't be chosen
        #expect(v.way(chosen: nil, due: 49, byCard: true) == .account && !v.can(.balance, due: 49, byCard: true))
        #expect(v.way(chosen: .balance, due: 49, byCard: true) == .account && v.way(chosen: .newCard, due: 49, byCard: true) == .newCard)
        #expect(v.way(chosen: .newCard, due: 49, byCard: false) == .account)
        // no limit on the account; near its limit, or on hold: the card they used last
        v.account = PlanAccount(hold: false, room: nil)
        #expect(v.can(.account, due: 10_000, byCard: true))
        v.account = PlanAccount(hold: false, room: 48)
        #expect(v.way(chosen: nil, due: 49, byCard: true) == .saved(card: 2))
        v.account = PlanAccount(hold: true, room: 500)
        #expect(v.way(chosen: .account, due: 49, byCard: true) == .saved(card: 2))
        // no account: the balance while it covers it, else a card, else the balance (short)
        v.account = nil
        v.balance = 60
        #expect(v.way(chosen: nil, due: 49, byCard: true) == .balance)
        v.balance = 12.5
        v.cards = []
        #expect(v.way(chosen: nil, due: 49, byCard: true) == .newCard && v.way(chosen: nil, due: 49, byCard: false) == .balance && v.short(49) == 36.5)
        // a dealer package covers it: nothing to pay, and never less than it gives
        let c = try Self.view("plan-covered.json")
        #expect(c.covered?.now == true && c.locked && c.current.package == "premium" && c.paid == 149 && c.way(chosen: nil, due: 0, byCard: true) == .balance)
    }

    @Test func whatEachSends() async throws {
        let fake = FakeAPI { r in
            if r.json?["intentId"] != nil { return (200, #"{"ok":true,"live":false,"liveError":"it needs at least one photo"}"#) }
            switch r.json?["method"]?.string {
            case "card" where r.json?["card"] != nil: return (200, #"{"clientSecret":"s1","intentId":"pi_1","authenticate":true}"#)
            case "card": return (200, #"{"clientSecret":"s2","intentId":"pi_2"}"#)
            default: return (200, #"{"paid":true,"live":true}"#)
            }
        }
        let api = TyrebiterAPI(site: CardsTests.site, transport: fake), plan = ListingPlan()
        #expect(try await api.payPlan(lotId: 10740, plan: plan, options: nil, how: .account) == PlanPaid(live: true))
        #expect(fake.requests.last?.json?["method"] == "account" && fake.requests.last?.json?["app"] == nil)
        // a saved card the bank wants to check
        let saved = try await api.payPlan(lotId: 10740, plan: plan, options: nil, how: .saved(card: 2))
        #expect(saved.authenticate && saved.clientSecret == "s1" && !saved.paid)
        #expect(fake.requests.last?.json?["card"]?.number == 2 && fake.requests.last?.json?["app"] == true)
        // a new card in Stripe's sheet, then confirmed
        let new = try await api.payPlan(lotId: 10740, plan: plan, options: nil, how: .newCard)
        #expect(!new.authenticate && new.intentId == "pi_2" && fake.requests.last?.json?["card"] == nil && fake.requests.last?.json?["app"] == true)
        let done = try await api.confirmPlan(lotId: 10740, intentId: "pi_2")
        #expect(done.ok && !done.live && done.liveError == "it needs at least one photo" && fake.requests.last?.json?["lotId"]?.number == 10740)
        // still with the bank
        let waiting = try JSONDecoder().decode(PlanPaid.self, from: Data(#"{"processing":true,"said":"Your bank is still processing the payment."}"#.utf8))
        #expect(waiting.processing && waiting.said?.hasPrefix("Your bank") == true && !waiting.paid)
    }

    @Test func aBusinesssInvoicing() throws {
        func profile(_ json: String) throws -> Profile { try JSONDecoder().decode(Profile.self, from: Data(json.utf8)) }
        #expect(try !profile("{}").canInvoice && !profile(#"{"company_name":"Westside Trucks Pty Ltd"}"#).canInvoice)
        #expect(try profile(#"{"company_name":"Westside Trucks Pty Ltd","abn":"51824753556"}"#).canInvoice)
        let held = try profile(#"{"invoicing":{"status":"open","hold":"overdue"}}"#)
        #expect(held.canInvoice && held.invoicing?.hold == "overdue" && held.invoicing?.status == "open")
    }
}
