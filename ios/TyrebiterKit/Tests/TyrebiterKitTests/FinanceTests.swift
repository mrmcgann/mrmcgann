import Foundation
import Testing
@testable import TyrebiterKit

/// Finance and insurance, word for word and sum for sum with the website (tests/fixtures/words/app.json, from
/// src/lib/finance.ts, pageWords.ts and partners.ts), and the API's own answers (tests/fixtures/api: partners.json, the
/// seed's sample lenders and insurers; lot-finance.json, a listing with its finance estimate). The Android app's tests
/// read the same cases.
struct FinanceTests {
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }

    /// A partner as a case gives it (only the fields the sentences read).
    static func partner(_ j: JSON?, kind: String = "finance") -> Partner {
        var p = Partner(kind: j?["kind"]?.string ?? kind, name: j?["name"]?.string ?? "", licence: j?["licence"]?.string,
                        blurb: j?["blurb"]?.string, commissionNote: j?["commission_note"]?.string)
        p.minAmount = j?["min_amount"]?.number
        p.maxAmount = j?["max_amount"]?.number
        p.minTermMonths = j?["min_term_months"]?.number
        p.maxTermMonths = j?["max_term_months"]?.number
        p.establishmentFee = j?["establishment_fee"]?.number
        p.monthlyFee = j?["monthly_fee"]?.number
        return p
    }

    @Test func worksOutALoanTheWebsitesWay() {
        let cases = Self.list("loan")
        #expect(cases.count == 10)
        for c in cases {
            let r = FinanceLines.loan(c["amount"]?.number ?? 0, rate: c["rate"]?.number ?? 0, months: c["months"]?.number ?? 0,
                                      freq: c["freq"]?.string ?? "", balloon: c["balloon"]?.number ?? 0,
                                      establishment: c["est"]?.number ?? 0, monthly: c["monthly"]?.number ?? 0)
            let out = c["out"]
            func near(_ a: Double, _ b: Double?) -> Bool { abs(a - (b ?? .nan)) <= 1e-6 * max(1, abs(a)) }
            #expect(near(r.perPeriod, out?["perPeriod"]?.number), "\(c)")
            #expect(near(r.totalPaid, out?["totalPaid"]?.number) && near(r.totalInterest, out?["totalInterest"]?.number), "\(c)")
            #expect(Double(r.periods) == out?["periods"]?.number && r.fees == out?["fees"]?.number, "\(c)")
            // and what the page shows: whole dollars
            #expect(Words.money(Words.jsRound(r.perPeriod)) == Words.money(Words.jsRound(out?["perPeriod"]?.number ?? 0)))
        }
    }

    @Test func theFinancePagesSentences() {
        for c in Self.list("financeLines") {
            if let id = c["id"]?.number {
                #expect(FinanceLines.listing(Int64(id), buyNow: c["buyNow"] == true, asking: c["asking"] == true, way: c["way"]?.string) == c["listing"]?.string, "\(c)")
            }
            if let n = c["n"]?.number {
                #expect(FinanceLines.years(Int(n)) == c["years"]?.string && FinanceLines.interest(Int(n)) == c["interest"]?.string, "\(c)")
            }
            if case let .bool(lowest)? = c["lowest"] { #expect(FinanceLines.rateHint(lowest) == c["rateHint"]?.string) }
            if let freq = c["freq"]?.string { #expect(FinanceLines.perPeriod(freq) == c["perPeriod"]?.string) }
            if let range = c["range"]?.string { #expect(FinanceLines.outside(range) == c["outside"]?.string) }
            if c["basisLine"] != nil { #expect(FinanceLines.basis(c["basis"]?.string) == c["basisLine"]?.string, "\(c)") }
            if let id = c["insuranceId"]?.number { #expect(FinanceLines.insuranceListing(Int64(id)) == c["insuranceListing"]?.string) }
        }
    }

    @Test func eachLendersLines() {
        let cases = Self.list("partnerLines")
        #expect(cases.count == 4)
        for c in cases {
            let p = Self.partner(c["p"])
            #expect(FinanceLines.about(p) == c["about"]?.string, "\(c)")
            #expect(FinanceLines.range(p) == c["range"]?.string, "\(c)")
            #expect(FinanceLines.fees(p) == c["fees"]?.string, "\(c)")
            guard case let .array(fits)? = c["fits"] else { Issue.record("no fits"); continue }
            for f in fits {
                #expect(FinanceLines.fits(p, amount: f["amount"]?.number ?? 0, months: f["months"]?.number ?? 0) == (f["out"] == true), "\(f)")
            }
        }
    }

    @Test func whereThePageStartsAndItsLinks() {
        for c in Self.list("financeStart") {
            let lot: FinanceLines.PriceOf? = c["lot"].flatMap { j in
                j == .null ? nil : FinanceLines.PriceOf(method: j["method"]?.string, askingPrice: j["asking_price"]?.number, startPrice: j["start_price"]?.number,
                                                         buyNowPrice: j["buy_now_price"]?.number, currentBid: j["current_bid"]?.number)
            }
            #expect(FinanceLines.startPrice(lot, price: c["price"]?.string) == c["out"]?.number, "\(c)")
        }
        let links = Self.list("financeLinks")
        #expect(links.count == 7)
        for c in links {
            if c["insurance"] == true {
                let v = c["v"]
                let lot = c["lot"]?["id"]?.number.map { Int64($0) }
                #expect(FinanceLines.insuranceLink(c["slug"]?.string ?? "", make: v?["make"]?.string ?? "", model: v?["model"]?.string ?? "",
                                                   year: v?["year"]?.string ?? "", postcode: v?["postcode"]?.string ?? "", lot: lot) == c["out"]?.string, "\(c)")
            } else {
                let lot = c["lot"].flatMap { j -> (id: Int64, make: String?, model: String?, year: Int?)? in
                    guard let id = j["id"]?.number else { return nil }
                    return (Int64(id), j["make"]?.string, j["model"]?.string, j["year"]?.number.map { Int($0) })
                }
                #expect(FinanceLines.financeLink(c["slug"]?.string ?? "", amount: c["amount"]?.number ?? 0, months: c["months"]?.number ?? 0, lot: lot) == c["out"]?.string, "\(c)")
            }
        }
    }

    @Test func whatInsurersPublishAndWhatItsFor() throws {
        let words = try Fixture.shared().words.finance
        for c in Self.list("insuranceFeature") {
            #expect(FinanceLines.feature(c["v"], key: c["key"]?.string ?? "", words: words) == c["out"]?.string, "\(c)")
        }
        #expect(FinanceLines.feature(nil, key: "x", words: words) == "Not stated")
        for c in Self.list("insuranceFor") {
            let lot = c["lot"].flatMap { j -> (id: Int64, title: String)? in j["id"]?.number.map { (Int64($0), j["title"]?.string ?? "") } }
            #expect(FinanceLines.insuranceFor(lot: lot, year: c["year"]?.string ?? "", make: c["make"]?.string ?? "", model: c["model"]?.string ?? "") == c["out"]?.string, "\(c)")
            if let lot { #expect(FinanceLines.listingFor(id: lot.id, title: lot.title) == c["listing"]?.string) }
        }
    }

    @Test func askThemToCallMeInTheWebsitesWords() throws {
        let words = try #require(try Fixture.shared().words.finance)
        let cases = Self.list("consentText")
        #expect(cases.count == 14)
        for c in cases {
            let p = Self.partner(c["p"])
            #expect(FinanceLines.consent(p, withVehicle: c["withVehicle"] == true, kindNoun: words.kindNoun) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("leadWords") {
            if let kind = c["kind"]?.string {
                #expect(FinanceLines.leadTitle(kind, "Sample Lender A") == c["title"]?.string, "\(c)")
                #expect(FinanceLines.leadSent("Sample Lender A", kind) == c["sent"]?.string && FinanceLines.leadSend(kind) == c["send"]?.string, "\(c)")
                #expect(FinanceLines.leadPostcode(kind, needed: true) == c["postcode"]?.string, "\(c)")
                #expect(FinanceLines.leadPostcode(kind, needed: false) == c["postcodeOptional"]?.string, "\(c)")
            } else {
                let name = c["name"]?.string ?? ""
                #expect(FinanceLines.leadMobile(name) == c["mobile"]?.string && FinanceLines.leadDirect(name) == c["direct"]?.string, "\(c)")
                #expect(FinanceLines.theirPrivacy(name) == c["theirPrivacy"]?.string)
            }
        }
        for c in Self.list("isPostcode") { #expect(FinanceLines.isPostcode(c["v"]?.string ?? "") == (c["out"] == true), "\(c)") }
    }

    @Test func theListingsBoxAndTheLawsWords() throws {
        let words = try #require(try Fixture.shared().words.finance)
        for c in Self.list("financeBox") {
            let e = c["e"]
            let est = FinanceEstimate(amount: e?["amount"]?.number ?? 0, months: e?["months"]?.number ?? 0, rate: e?["rate"]?.number ?? 0, basis: e?["basis"]?.string ?? "")
            #expect(FinanceLines.boxNote(est, buyNow: c["buyNow"] == true, asking: c["asking"] == true, way: c["way"]?.string, warning: words.warning) == c["out"]?.string, "\(c)")
        }
        // the comparison rate warning and the referrer notes are the law's words: exported, never retyped
        #expect(words.warning.hasPrefix("WARNING: This comparison rate is true only for the examples given"))
        #expect(words.referrer["finance"]?.contains("doesn't hold an Australian Credit Licence") == true)
        #expect(words.referrer["insurance"]?.contains("Product Disclosure Statement (PDS) and Target Market Determination (TMD)") == true)
        #expect(words.important.count == 2 && words.covers.count == 3 && words.types.count == 4 && words.types.allSatisfy { $0.count == 2 })
        #expect(words.features.map(\.key) == ["agreed_value", "new_car_replacement", "choice_of_repairer", "hire_car", "excess_from", "monthly_payments", "roadside"])
        #expect(words.terms == [1, 2, 3, 4, 5, 6, 7] && words.balloons == [0, 10, 20, 30, 40] && words.freqs == ["weekly", "fortnightly", "monthly"])
        #expect(words.page["call"] == "Ask them to call me" && words.insurance["call"] == "Ask them to call me" && words.box["compare"] == "Calculate your rate")
        #expect(words.kindNoun["insurance"] == "an insurance quote")
    }

    @Test func linksToFinanceAndInsurance() {
        #expect(Route.fromLink("/finance") == .finance(lot: nil, price: nil))
        #expect(Route.fromLink("/finance?lot=10599") == .finance(lot: 10599, price: nil))
        #expect(Route.fromLink("/finance?price=30000&lot=") == .finance(lot: nil, price: "30000"))
        #expect(Route.fromLink("/finance?lot=abc") == .finance(lot: nil, price: nil))
        #expect(Route.fromLink("/finance?lot=-3") == .finance(lot: nil, price: nil))
        #expect(Route.fromLink("/finance?lot=1e3") == .finance(lot: 1000, price: nil))
        #expect(Route.fromLink("https://tyrebiter.com.au/insurance?make=Ford&model=Ranger&year=2016") == .insurance(lot: nil, make: "Ford", model: "Ranger", year: "2016"))
        #expect(Route.fromLink("/insurance?lot=7") == .insurance(lot: 7, make: nil, model: nil, year: nil))
        // read as the website's URLSearchParams reads them: "+" a space, "%2B" a plus
        #expect(Route.fromLink("/insurance?make=Land+Rover&model=Defender%20110&year=") == .insurance(lot: nil, make: "Land Rover", model: "Defender 110", year: nil))
        #expect(Route.fromLink("/insurance?make=A%2BB") == .insurance(lot: nil, make: "A+B", model: nil, year: nil))
        #expect(Route.fromLink("/finance/more") == nil)
    }

    /// The API's own answers, as the app reads them.
    @Test func readsThePartnersAndAListingsEstimate() async throws {
        let body = #"{"ref":"LD-104522"}"#
        let fake = FakeAPI { r in r.url.path == "/api/leads" ? (200, body) : (404, "{}") }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: SavedAnswers(answers: [
            "/api/partners": (try Fixture.api("partners.json"), 200),
            "/api/lots/10599": (try Fixture.api("lot-finance.json"), 200),
        ]))
        let all = try await api.partners()
        let lenders = all.filter { $0.kind == "finance" }, insurers = all.filter { $0.kind == "insurance" }
        #expect(lenders.count == 3 && insurers.count == 3)
        let a = try #require(lenders.first { $0.slug == "sample-lender-a" })
        #expect(a.rateFrom == 7.49 && a.comparisonRate == 8.12 && a.acceptsLeads && a.referralURL != nil && a.commissionNote?.isEmpty == false)
        #expect(FinanceLines.fits(a, amount: 25000, months: 60) && !FinanceLines.fits(a, amount: 250000, months: 60))
        let i = try #require(insurers.first { $0.slug == "sample-insurer-a" })
        #expect(i.pdsURL != nil && i.tmdURL != nil && i.features["excess_from"] == .number(600))
        #expect(FinanceLines.feature(i.features["excess_from"], key: "excess_from", words: nil) == "$600")
        // the listing: its estimate, worked out by the API on its price
        let listing = try await api.lot(10599)
        let est = try #require(listing.finance)
        #expect(est.weekly == 23 && est.amount == 5000 && est.months == 60 && est.rate == 6.99 && est.comparisonRate == 7.85 && !est.basis.isEmpty)
        // "Ask them to call me": the consent and what's sent, the member's own details being the API's
        let signedIn = TyrebiterAPI(site: URL(string: "https://tyrebiter.com.au")!, transport: fake)
        let ref = try await signedIn.sendLead(partnerId: a.id, kind: "finance", lotId: 10599, postcode: "4006",
                                              details: ["amount": .number(20000), "term_months": .number(60)])
        #expect(ref == "LD-104522")
        let sent = try #require(fake.requests.first?.json)
        #expect(sent["partnerId"]?.string == a.id && sent["kind"]?.string == "finance" && sent["lotId"] == .number(10599))
        #expect(sent["consent"] == true && sent["postcode"]?.string == "4006" && sent["details"]?["term_months"] == .number(60))
        #expect(sent["name"] == nil && sent["mobile"] == nil && sent["email"] == nil)
    }
}
