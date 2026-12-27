import Foundation
import Testing
@testable import TyrebiterKit

/// Saved cards (migration 132), the way the reference site keeps a member's Payment methods: the API's answers as it gives them,
/// each card's name, expiry and state word for word with the website's (tests/fixtures/words/app.json's "cards"), the
/// calls, Apple Pay's merchant id, and the website's link. The Android app's CardsTest reads the same.
struct CardsTests {
    static let site = URL(string: "https://tyrebiter.com.au")!

    @Test func eachCardReadsAsTheWebsitesDoes() throws {
        let w = try #require(try Fixture.shared().words.cards)
        #expect(w.limits.max == 5 && w.limits.soonDays == 30)
        #expect(w.brands["amex"] == "American Express" && w.brands["eftpos_au"] == "eftpos")
        let cases = MemberWordsTests.list("cards")
        #expect(cases.count >= 10)
        for c in cases {
            let month = MemberWordsTests.int(c["month"]) ?? 0, year = MemberWordsTests.int(c["year"]) ?? 0
            let today = c["today"]?.string ?? ""
            #expect(CardLines.name(brand: c["brand"]?.string, last4: c["last4"]?.string, brands: w.brands) == c["name"]?.string, "\(c)")
            #expect(CardLines.expiry(month: month, year: year) == c["expiry"]?.string, "\(c)")
            #expect(CardLines.ends(month: month, year: year) == c["ends"]?.string, "\(c)")
            let state = CardLines.state(month: month, year: year, today: today, soonDays: w.limits.soonDays)
            #expect(state == c["state"]?.string, "\(c)")
            #expect(CardLines.line(month: month, year: year, state: state, page: w.page) == c["line"]?.string, "\(c)")
            #expect(CardLines.fundingLabel(c["funding"]?.string, page: w.page) == c["fundingLabel"]?.string, "\(c)")
        }
        // a brand we don't name is just a card
        #expect(CardLines.name(brand: "cartes_bancaires", last4: "1001", brands: w.brands) == "Card ending 1001")
        #expect(w.word("removeAsk", ["card": "Visa ending 4242"]) == "Remove your Visa ending 4242?")
        #expect(w.payWord("reason", ["amount": "$51.25", "card": "Visa ending 4242"]) == "Pay $51.25 with your Visa ending 4242")
        #expect(w.word("full", ["max": "5"]).hasPrefix("You've saved 5 cards"))
    }

    @Test func theAPIsAnswersDecode() throws {
        let json = #"{"max":5,"adding":true,"cards":[{"id":7,"brand":"visa","last4":"4242","name":"Visa ending 4242","exp_month":12,"exp_year":2027,"funding":"credit","added_at":"2026-12-20T01:00:00Z","used_at":"2026-12-22T01:00:00Z","state":"ok"},{"id":6,"brand":"mastercard","last4":"4444","name":"Mastercard ending 4444","exp_month":11,"exp_year":2026,"funding":"debit","added_at":"2026-12-01T01:00:00Z","used_at":null,"state":"expired"}]}"#
        let mine = try JSONDecoder().decode(SavedCards.self, from: Data(json.utf8))
        #expect(mine.max == 5 && mine.adding && mine.cards.count == 2 && !mine.full)
        #expect(mine.cards[0].name == "Visa ending 4242" && mine.cards[0].expMonth == 12 && mine.cards[0].usedAt != nil)
        #expect(mine.cards[1].expired && mine.payable.map(\.id) == [7])
        // an answer that says little still reads, without saving
        let off = try JSONDecoder().decode(SavedCards.self, from: Data(#"{"cards":[]}"#.utf8))
        #expect(!off.adding && off.max == 5 && off.cards.isEmpty)
        let setup = try JSONDecoder().decode(CardSetup.self, from: Data(#"{"clientSecret":"seti_1_secret_x","setupIntent":"seti_1"}"#.utf8))
        #expect(setup.clientSecret == "seti_1_secret_x" && setup.setupIntent == "seti_1" && !setup.added)
        let paid = try JSONDecoder().decode(SavedCardTopup.self, from: Data(#"{"topup":{"id":3,"amount":50,"fee":1.25,"total":51.25,"reference":"TU0000003","method":"card","status":"paid"},"paid":true}"#.utf8))
        #expect(paid.paid && !paid.authenticate && paid.topup?.id == 3)
        let check = try JSONDecoder().decode(SavedCardTopup.self, from: Data(#"{"topup":{"id":4,"amount":50,"fee":1.25,"total":51.25,"reference":"TU0000004","method":"card","status":"pending"},"clientSecret":"pi_9_secret_y","intentId":"pi_9","authenticate":true}"#.utf8))
        #expect(check.authenticate && check.clientSecret == "pi_9_secret_y" && check.intentId == "pi_9" && !check.paid)
    }

    @Test func applePayIsOnlyAMerchantID() throws {
        struct Me: Decodable { var config: MeConfig? }
        let on = try JSONDecoder().decode(Me.self, from: Data(#"{"config":{"stripe":true,"applePay":"merchant.au.com.tyrebiter.app"}}"#.utf8))
        #expect(on.config?.applePay == "merchant.au.com.tyrebiter.app")
        let off = try JSONDecoder().decode(Me.self, from: Data(#"{"config":{"stripe":true,"applePay":null}}"#.utf8))
        #expect(off.config?.applePay == nil)
        let odd = try JSONDecoder().decode(Me.self, from: Data(#"{"config":{"stripe":true,"applePay":"tyrebiter"}}"#.utf8))
        #expect(odd.config?.applePay == nil)
    }

    @Test func theCallsAndTheWebsitesLink() async throws {
        let fake = FakeAPI { r in
            switch (r.path, r.json?["op"]?.string) {
            case ("/api/cards", nil): (200, #"{"max":5,"adding":true,"cards":[]}"#)
            case ("/api/cards", "add"): (200, #"{"clientSecret":"seti_1_secret_x","setupIntent":"seti_1"}"#)
            case ("/api/cards", "added"): (200, #"{"ok":true,"card":{"id":8,"brand":"visa","last4":"1881","name":"Visa ending 1881","exp_month":3,"exp_year":2030,"state":"ok"}}"#)
            case ("/api/cards", "remove"): (200, #"{"ok":true}"#)
            default: (200, #"{"topup":{"id":5,"amount":20,"fee":1,"total":21,"reference":"TU0000005","method":"card","status":"pending"},"processing":true,"said":"Your bank is still processing the payment."}"#)
            }
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        _ = try await api.savedCards()
        let setup = try await api.addCardSheet()
        let card = try await api.cardAdded(setupIntent: try #require(setup.setupIntent))
        try await api.removeCard(id: 8)
        let topup = try await api.savedCardTopUp(amount: 20, card: 8)
        #expect(card?.name == "Visa ending 1881" && topup.processing && topup.said?.isEmpty == false)
        let sent = fake.requests
        #expect(sent.map(\.path) == ["/api/cards", "/api/cards", "/api/cards", "/api/cards", "/api/balance"])
        #expect(sent[0].method == "GET")
        #expect(sent[1].json?["op"] == "add" && sent[1].json?["app"] == .bool(true))
        #expect(sent[2].json?["setupIntent"] == "seti_1")
        #expect(sent[3].json?["op"] == "remove" && sent[3].json?["id"]?.number == 8)
        #expect(sent[4].json?["op"] == "topup" && sent[4].json?["card"]?.number == 8 && sent[4].json?["method"] == "card" && sent[4].json?["app"] == .bool(true))
        #expect(Route.fromLink("/account/cards") == .savedCards)
        #expect(Route.savedCards.home == .account)
    }
}
