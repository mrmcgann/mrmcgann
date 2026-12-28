import Foundation
import Testing
@testable import TyrebiterKit

/// My listings, word for word with the website (tests/fixtures/words/app.json "mine", from src/lib/sellWords.ts,
/// listItem.ts and listingPlans.ts), the API's own answers (tests/fixtures/api/seller-listings.json and
/// seller-questions.json) and the calls the seller's screens make. The Android app's tests read the same cases.
struct MineTests {
    static var mine: JSON { MemberWordsTests.cases["mine"] ?? .null }
    static func list(_ key: String) -> [JSON] {
        if case let .array(a) = mine[key] { return a }
        return []
    }
    static func num(_ j: JSON?) -> Double { j?.jsNumber ?? 0 }
    static func str(_ j: JSON?) -> String? { j.flatMap { $0.isNull ? nil : $0.string } }

    @Test func myListingsSentences() throws {
        for c in Self.list("noneInTab") { #expect(Words.myNoneInTab(c["label"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("reserveMet") { #expect(Words.myReserveMet(c["met"]?.bool) == c["out"]?.string) }
        for c in Self.list("passedBids") { #expect(Words.myPassedBids(Self.num(c["bid"])) == c["out"]?.string) }
        for c in Self.list("paidFor") { #expect(Words.myPaidFor(plan: c["plan"]?.string ?? "", run: c["run"]?.string ?? "") == c["out"]?.string) }
        #expect(Self.list("referred").count == 3)
        for c in Self.list("referred") { #expect(Words.myReferred(Self.num(c["bid"]), by: Self.str(c["by"])) == c["out"]?.string, "\(c)") }
        for c in Self.list("offers") { #expect(Words.myOffers(by: Self.str(c["by"])) == c["out"]?.string) }
        for c in Self.list("bidsTitle") { #expect(Words.myBidsTitle(Int(Self.num(c["n"]))) == c["out"]?.string) }
        #expect(Self.list("feeInvoice").count == 5)
        for c in Self.list("feeInvoice") {
            #expect(Words.myFeeInvoice(raised: c["raised"]?.bool ?? false, upgrade: c["upgrade"]?.bool ?? false, refunded: c["refunded"]?.bool ?? false) == c["out"]?.string, "\(c)")
        }
        // a free promotion our team gave it (migration 83)
        let mine = try #require(try Fixture.shared().words.mine)
        #expect(Self.list("given").count == 3)
        for c in Self.list("given") {
            #expect(Words.myGiven(plan: c["plan"]?.string ?? "", why: c["why"]?.string ?? "", words: mine.words) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("listedFor") { #expect(Words.myListedFor(Int(Self.num(c["days"]))) == c["out"]?.string) }
        for c in Self.list("ended") { #expect(Words.myEnded(window: Int(Self.num(c["window"])), days: Int(Self.num(c["days"]))) == c["out"]?.string) }
        for c in Self.list("takenDown") { #expect(Words.myTakenDown(sold: c["sold"]?.bool ?? false) == c["out"]?.string) }
    }

    @Test func decidingTheReserveTheSaleAndQuestions() {
        for c in Self.list("accept") { #expect(Words.decideAccept(Self.num(c["amount"]), referral: c["referral"]?.bool ?? false) == c["out"]?.string) }
        for c in Self.list("acceptAsk") { #expect(Words.decideAcceptAsk(Self.num(c["amount"])) == c["out"]?.string) }
        for c in Self.list("declineAsk") { #expect(Words.decideDeclineAsk(Self.num(c["amount"])) == c["out"]?.string) }
        for c in Self.list("offerAt") { #expect(Words.decideOfferAt(Self.num(c["amount"]), when: Self.str(c["when"])) == c["out"]?.string, "\(c)") }
        for c in Self.list("reserveTitle") { #expect(Words.reserveTitle(Self.num(c["reserve"]), met: c["met"]?.bool ?? false) == c["out"]?.string) }
        for c in Self.list("sellAt") { #expect(Words.reserveSellAt(Self.num(c["bid"])) == c["out"]?.string) }
        for c in Self.list("lowerAsk") { #expect(Words.reserveLowerAsk(Self.num(c["to"])) == c["out"]?.string) }
        for c in Self.list("sellAsk") { #expect(Words.reserveSellAsk(Self.num(c["bid"])) == c["out"]?.string) }
        for c in Self.list("lowered") { #expect(Words.reserveLowered(Self.num(c["to"]), met: c["met"]?.bool ?? false) == c["out"]?.string) }
        for c in Self.list("sold") { #expect(Words.saleSold(Self.num(c["price"]), by: Self.str(c["by"])) == c["out"]?.string) }
        // Buy Now only (migration 89): each purchase a sale of its own
        #expect(Self.list("soldSome").count == 2 && Self.list("saleLine").count == 3)
        for c in Self.list("soldSome") {
            #expect(Words.soldSome(Int(Self.num(c["quantity"])), Self.num(c["price"]), Self.str(c["by"])) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("soldOf") { #expect(Words.soldOf(Int(Self.num(c["sold"])), Int(Self.num(c["quantity"]))) == c["out"]?.string) }
        for c in Self.list("salesTitle") { #expect(Words.salesTitle(Int(Self.num(c["n"]))) == c["out"]?.string) }
        for c in Self.list("saleLine") {
            #expect(Words.saleLine(Int(Self.num(c["quantity"])), Self.num(c["price"]), Self.str(c["at"])) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("relistLeft") { #expect(Words.relistLeft(Int(Self.num(c["left"]))) == c["out"]?.string) }
        for c in Self.list("questionsTitle") { #expect(Words.questionsTitle(Int(Self.num(c["open"]))) == c["out"]?.string) }
        for c in Self.list("answered") { #expect(Words.questionsAnswered(Int(Self.num(c["n"]))) == c["out"]?.string) }
        #expect(Self.list("askedDay").count == 4)
        for c in Self.list("askedDay") { #expect(Words.askedDay(Self.str(c["iso"])) == c["out"]?.string, "\(c)") }
        for c in Self.list("asked") { #expect(Words.questionsAsked(c["day"]?.string ?? "") == c["out"]?.string) }
    }

    @Test func theTabItOpensOnAndWhatCanBeEdited() throws {
        let mine = try #require(try Fixture.shared().words.mine)
        let tabs = mine.tabs.map(\.key)
        #expect(tabs == ["pending", "active", "referred", "sold", "unsold"])
        #expect(Self.list("tab").count == 8)
        for c in Self.list("tab") {
            var counts: [String: Int] = [:]
            if case let .object(o) = c["counts"] ?? .null { for (k, v) in o { counts[k] = Int(v.jsNumber) } }
            #expect(Words.myListingsTab(asked: Self.str(c["asked"]), counts: counts, tabs: tabs) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("editState").count == 10)
        for c in Self.list("editState") {
            let l = c["lot"] ?? .null
            let now = try #require(Words.instant(c["now"]?.string))
            let got = Words.editState(status: l["status"]?.string ?? "", liveState: Self.str(l["live_state"]), endsAt: Self.str(l["ends_at"]),
                                      bidCount: l["bid_count"]?.jsNumber ?? 0, method: Self.str(l["method"]),
                                      quantitySold: Int(l["quantity_sold"]?.jsNumber ?? 0), now: now)
            #expect(got == c["out"]?.string, "\(c)")
        }
    }

    @Test func aPlanAndARunInWords() throws {
        let sell = try #require(try Fixture.shared().words.sell)
        #expect(Self.list("planName").count == 5)
        for c in Self.list("planName") {
            let p = c["plan"] ?? .null
            var extras: [String] = []
            if case let .array(a) = p["extras"] ?? .null { extras = a.compactMap(\.string) }
            #expect(Words.planName(ListingPlan(package: p["package"]?.string ?? "", extras: extras), words: sell) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("runLine") {
            let days = c["days"].flatMap { $0.isNull ? nil : Int($0.jsNumber) }, hour = c["hour"].flatMap { $0.isNull ? nil : Int($0.jsNumber) }
            #expect(Words.runLine(days: days, hour: hour, defaultDays: sell.defaultRunDays, defaultHour: sell.defaultEndHour) == c["out"]?.string, "\(c)")
        }
    }

    @Test func theSharedWords() throws {
        let mine = try #require(try Fixture.shared().words.mine)
        #expect(mine.words["soldIt"] == "Mark as sold" && mine.words.list("listedAgain").count == 3)
        #expect(mine.status["referred"] == StatusWords(label: "Decision needed", colour: "sun"))
        #expect(mine.statusAsking["cancelled"]?.label == "Taken down")
        #expect(mine.failedReasons.map(\.value) == ["no_contact", "no_pay", "pulled_out", "agreed", "other"])
        #expect(mine.paidSteps.count == 4 && !mine.relistLine.isEmpty)
        // the notice of disposal is for something registered, never for parts and gear
        #expect(Words.sellerSteps(mine.paidSteps, parts: false, paid: false) == mine.paidSteps && Words.sellerSteps(mine.paidSteps, parts: true, paid: false) == Array(mine.paidSteps.prefix(3)))
        // and once it's paid it's all there is left to do
        #expect(Words.sellerSteps(mine.paidSteps, parts: false, paid: true) == ["Lodge your notice of disposal with your state's transport department within the time it allows."]
            && Words.sellerSteps(mine.paidSteps, parts: true, paid: true).isEmpty)
        #expect(mine.decide["yes"] == "Yes" && !mine.reserve["line"].isEmpty && !mine.sale["tellHint"].isEmpty && !mine.questions["none"].isEmpty)
        #expect(mine.edit["edit_bids"]?.hasPrefix("It has a bid") == true && !mine.editNote.isEmpty && mine.editLocks["year"]?.contains("7 days") == true)
    }

    @Test func theSellersListingsAsTheAPIGivesThem() throws {
        let shared = try Fixture.shared()
        let mine = try #require(shared.words.mine)
        // the answer carries more than the listings (whether the seller has a store on show: migration 67)
        struct Answer: Decodable { var listings: [MyListing]? }
        let listings = try JSONDecoder().decode(Answer.self, from: Fixture.api("seller-listings.json")).listings ?? []
        #expect(listings.count == 8)
        let counts = mine.counts(listings)
        #expect(counts == ["pending": 1, "active": 2, "referred": 3, "sold": 1, "unsold": 1])
        #expect(Words.myListingsTab(asked: nil, counts: counts, tabs: mine.tabs.map(\.key)) == "referred")

        let live = try #require(listings.first { $0.title.hasPrefix("Toyota HiLux") })
        #expect(live.status == "live" && live.bidCount == 1 && live.currentBid == 15000 && live.hasReserve && !live.reserveMet)
        #expect(live.plan == ListingPlan(package: "standard", extras: ["highlight"]) && live.runDays == 7 && live.endHour == 19)
        #expect(live.bids.first?.bidder.isEmpty == false && live.fees.count == 1 && live.watchers >= 1)
        #expect(mine.status(of: live).label == "Live" && live.editState(now: Words.instant("2026-12-19T03:00:00Z")!) == "bids")

        let asking = try #require(listings.first { $0.asking && $0.status == "live" })
        #expect(asking.shownPrice == 24500 && asking.editState(now: Words.instant("2026-12-19T03:00:00Z")!) == "open")
        let gone = try #require(listings.first { $0.status == "cancelled" })
        #expect(gone.ended == "sold" && mine.status(of: gone).label == "Taken down")

        let sold = try #require(listings.first { $0.status == "sold" })
        let sale = try #require(sold.sale)
        #expect(sale.price == 25000 && sale.buyer?.name == "Nate Hollis" && !sale.paid && !sale.problemOpen && sale.dueAt != nil)
        let offered = try #require(listings.first { $0.status == "offers" && !$0.offers.isEmpty })
        #expect(offered.pendingOffers.first?.amount == 16500 && offered.decisionBy != nil)
        let referred = try #require(listings.first { $0.status == "referred" })
        #expect(referred.currentBid > 0 && referred.decisionBy != nil && mine.status(of: referred).label == "Decision needed")
        let draft = try #require(listings.first { $0.status == "draft" })
        #expect(!draft.feePaid && draft.fees.isEmpty && draft.bids.isEmpty)

        let questions = try JSONDecoder().decode([String: [SellerQuestion]].self, from: Fixture.api("seller-questions.json"))["questions"] ?? []
        #expect(questions.filter(\.open).count == 1 && questions.first { !$0.open }?.answer?.isEmpty == false && questions.allSatisfy { $0.lotId == live.id })
    }

    @Test func theSellersCalls() async throws {
        let fake = FakeAPI { r in
            switch (r.method, r.path) {
            case ("GET", "/api/seller/listings"): return (200, String(decoding: (try? Fixture.api("seller-listings.json")) ?? Data(), as: UTF8.self))
            case ("GET", "/api/seller/questions"): return (200, String(decoding: (try? Fixture.api("seller-questions.json")) ?? Data(), as: UTF8.self))
            case ("GET", "/api/seller/reserve?lot=10717"): return (200, #"{"reserve":18000}"#)
            case ("GET", "/api/seller/reserve?lot=10718"): return (200, #"{"reserve":null}"#)
            case ("POST", "/api/seller/reserve"): return (200, #"{"reserve_met":true}"#)
            case ("POST", "/api/seller/sale"):
                return r.json?["action"]?.string == "relist" ? (200, #"{"ok":true,"lotId":10730}"#) : (200, #"{"ok":true}"#)
            case ("POST", "/api/seller/decide"): return (400, #"{"error":"That offer has gone."}"#)
            case ("GET", "/api/app/config"): return (200, #"{"prices":{"classified_days":60,"renew_days":"21","renew_window_days":0}}"#)
            case ("GET", "/api/listing-fee/7"): return (200, "%PDF-1.4")
            case ("GET", "/api/listing-fee/8"): return (404, #"{"error":"We couldn't find that invoice."}"#)
            default: return (200, #"{"ok":true}"#)
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.example")!, transport: fake)
        #expect(try await api.sellerListings().count == 8)
        #expect(try await api.sellerQuestions().count == 2)
        try await api.answerQuestion("q1", answer: "Yes, at 100,000 km.")
        #expect(fake.requests.last?.json == ["id": "q1", "answer": "Yes, at 100,000 km."])
        #expect(try await api.sellerReserve(lotId: 10717) == 18000)
        #expect(try await api.sellerReserve(lotId: 10718) == nil)
        #expect(try await api.setReserve(lotId: 10717, reserve: 15000))
        #expect(fake.requests.last?.json == ["lotId": 10717, "reserve": 15000])
        _ = try await api.setReserve(lotId: 10717, reserve: nil)
        #expect(fake.requests.last?.json == ["lotId": 10717, "reserve": nil])
        try await api.confirmPaid(invoiceId: "inv-1")
        #expect(fake.requests.last?.json == ["action": "confirm_paid", "invoiceId": "inv-1"])
        try await api.reportFailedSale(invoiceId: "inv-1", reason: "no_pay", note: "")
        #expect(fake.requests.last?.json == ["action": "report", "invoiceId": "inv-1", "reason": "no_pay", "note": ""])
        try await api.endListing(lotId: 10718, reason: "sold")
        #expect(fake.requests.last?.json == ["action": "end", "lotId": 10718, "reason": "sold"])
        #expect(try await api.relistListing(lotId: 10722) == 10730)
        // a tax invoice is the PDF as the API sends it; one that isn't theirs is refused in the API's words
        #expect(String(decoding: try await api.listingFeeInvoice(7), as: UTF8.self) == "%PDF-1.4")
        await #expect(throws: APIFailure.self) { try await api.listingFeeInvoice(8) }
        await #expect(throws: APIFailure.self) { try await api.decide(lotId: 10720, action: "accept_offer", offerId: "o1") }
        #expect(fake.requests.last?.json == ["lotId": 10720, "action": "accept_offer", "offerId": "o1"])
        // how long an asking price runs and its free renewal, from the site's settings (the usual where one isn't set)
        let days = await api.sellingDays()
        #expect(days == SellingDays(classified: 60, renew: 21, renewWindow: 45))
        let now = try #require(Words.instant("2026-12-19T03:00:00Z"))
        #expect(days.renewable(endsAt: "2026-11-10T03:00:00Z", now: now) && !days.renewable(endsAt: "2026-11-01T03:00:00Z", now: now) && !days.renewable(endsAt: nil, now: now))
    }
}
