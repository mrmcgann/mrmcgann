import Foundation
import Testing
@testable import TyrebiterKit

/// Buying, word for word with the website (tests/fixtures/words/app.json, from src/lib/buyWords.ts and its neighbours),
/// and the API's own answers for a bid, a purchase and a member's page (tests/fixtures/api). The Android app's tests
/// read the same cases.
struct BuyingTests {
    static var cases: JSON { MemberWordsTests.cases }
    static func list(_ key: String) -> [JSON] { MemberWordsTests.list(key) }
    static func num(_ j: JSON?) -> Double? { j.flatMap { $0.isNull ? nil : $0.jsNumber } }
    static func strings(_ j: JSON?) -> [String] {
        if case let .array(a) = j { return a.compactMap(\.string) }
        return []
    }

    @Test func theNextBid() {
        #expect(Self.list("nextBid").count >= 8)
        for c in Self.list("nextBid") {
            let got = Words.nextBid(currentBid: Self.num(c["current_bid"]) ?? 0, bidCount: Int(Self.num(c["bid_count"]) ?? 0), startPrice: Self.num(c["start_price"]) ?? 0)
            #expect(got == Self.num(c["out"]), "\(c)")
        }
    }

    @Test func theBidBoxesWords() throws {
        let words = try Fixture.shared().words
        let buy = try #require(words.buy)
        let extended = buy.bid["extended"]
        #expect(extended == "The auction has been extended by 2 minutes.")
        #expect(Self.list("bidLines").count == 4)
        for c in Self.list("bidLines") {
            let n = try #require(Self.num(c["n"]))
            #expect(Words.bidHelp(n) == c["help"]?.string)
            #expect(Words.bidMinimum(n) == c["minimum"]?.string)
            #expect(Words.bidHelp(n, reserve: true) == c["helpReserve"]?.string)
            #expect(Words.bidOutbid(n, max: n - 1) == c["outbid"]?.string)
            #expect(Words.bidOutbid(n, max: n) == c["tied"]?.string)
            #expect(Words.bidLeading(n, max: n) == c["leadingAll"]?.string)
            #expect(Words.bidLeading(n, max: n, extended: extended, reserveMet: false) == c["leadingAllReserve"]?.string)
            #expect(Words.bidLeading(n, max: n * 2) == c["leading"]?.string)
            #expect(Words.bidLeading(n, max: n + 1, extended: extended) == c["leadingExtended"]?.string)
            #expect(Words.confirmTitle(n) == c["confirmTitle"]?.string)
            #expect(Words.confirmLead("2018 Toyota HiLux SR5", max: n) == c["confirmLead"]?.string)
            #expect(Words.confirmLead("2018 Toyota HiLux SR5", max: n, reserve: true) == c["confirmLeadReserve"]?.string)
            #expect(Words.placeBid(n) == c["place"]?.string)
            #expect(Words.buyNowTitle(n) == c["buyTitle"]?.string)
            #expect(Words.soldLine(mine: false, price: n) == c["sold"]?.string)
            #expect(Words.soldLine(mine: true, price: n) == c["soldMine"]?.string)
            #expect(Words.offerLast(n, status: "pending") == c["offerLast"]?.string)
            #expect(Words.offerLast(n, status: "declined") == c["offerLastDeclined"]?.string)
            #expect(Words.offerAsk(n) == c["offerAsk"]?.string)
            #expect(Words.quickBidHint(floor: n, amount: n + 250) == c["quickHint"]?.string)
            #expect(Words.quickBidResult("a 2012 Mazda2", leading: true, bid: n, max: n + 900) == c["quickLeading"]?.string)
            #expect(Words.quickBidResult("a 2012 Mazda2", leading: true, bid: n, max: n + 900, extended: extended) == c["quickLeadingExtended"]?.string)
            #expect(Words.quickBidHint(floor: n, amount: n + 250, reserve: true) == c["quickHintReserve"]?.string)
            #expect(Words.quickBidResult("a 2012 Mazda2", leading: true, bid: n, max: n, reserveMet: false) == c["quickLeadingAll"]?.string)
            #expect(Words.quickBidResult("a 2012 Mazda2", leading: false, bid: n, max: n - 1) == c["quickOutbid"]?.string)
            #expect(Words.quickBidResult("a 2012 Mazda2", leading: false, bid: n, max: n) == c["quickTied"]?.string)
        }
        for c in Self.list("untilClose") { #expect(Words.bidUntilClose(hasReserve: c["hasReserve"] == true) == c["out"]?.string) }
        for c in Self.list("buyLead") { #expect(Words.buyNowLead(c["title"]?.string ?? "") == c["out"]?.string) }
        for c in Self.list("sold") { #expect(Words.soldLine(mine: false, price: Self.num(c["price"])) == c["out"]?.string) }
        #expect(Self.list("bigJump").count >= 6)
        for c in Self.list("bigJump") {
            let typed = Self.num(c["typed"])!, min = Self.num(c["min"])!
            #expect(Words.isBigJump(typed, minNext: min) == (c["big"] == true), "\(c)")
            #expect(Words.bigJumpLine(typed, minNext: min) == c["line"]?.string)
        }
        let noFees = buy.bid["noFees"]
        for c in Self.list("payWays") {
            let ways = Self.strings(c["ways"])
            #expect(Words.payWays(ways, gstInc: c["gst"] == true, noFees: noFees) == c["out"]?.string)
            #expect(Words.buyNowNote(ways) == c["buyNote"]?.string)
        }
        for c in Self.list("referred") {
            #expect(Words.referredLine(leading: c["leading"] == true, bid: Self.num(c["bid"])!, decisionBy: c["by"]?.string) == c["out"]?.string)
        }
        for c in Self.list("offerLine") { #expect(Words.offerLine(c["by"]?.string) == c["out"]?.string) }
    }

    @Test func aPurchasesWords() {
        #expect(Self.list("purchase").count == 2)
        for c in Self.list("purchase") {
            let ref = c["ref"]?.string ?? "", who = c["who"]?.string ?? "", price = Self.num(c["price"])!, inc = c["inc"] == true
            #expect(Words.purchaseRecord(ref) == c["record"]?.string)
            #expect(Words.purchaseBought(who, price: price) == c["bought"]?.string)
            #expect(Words.purchaseGst(inc) == c["gst"]?.string)
            #expect(Words.purchasePay(who, price: price, by: c["by"]?.string) == c["pay"]?.string)
            #expect(Words.purchaseCancelled(buyerDefault: inc) == c["cancelled"]?.string)
            #expect(Words.purchasePickup("1 Test Street, Fortitude Valley QLD 4006", notes: inc ? "Ring the bell at the back gate" : nil) == c["pickup"]?.string)
        }
    }

    @Test func deliveryAndPayment() throws {
        let pay = try Fixture.shared().words.pay
        #expect(Self.list("delivery").count >= 8)
        for c in Self.list("delivery") {
            let l = c["lot"]
            var shipping: [ShipOption] = []
            if case let .array(a)? = l?["shipping"] {
                shipping = a.map { ShipOption(label: $0["label"].map { $0.isNull ? "" : $0.jsString } ?? "", cost: $0["cost"] ?? .null,
                                              to: $0["to"].flatMap { $0.isNull ? nil : $0.jsString }) }
            }
            let got = Words.deliveryLines(pickup: l?["pickup"]?.string, shipping: shipping, shipArrange: l?["ship_arrange"] == true,
                                          shipFree: l?["ship_free"] == true, shipPer: l?["ship_per"]?.string, method: l?["method"]?.string,
                                          quantity: l?["quantity"].flatMap { $0.isNull ? nil : $0.jsNumber }, suburb: l?["suburb"]?.string, state: l?["state"]?.string,
                                          shipCombine: l?["ship_combine"].flatMap { $0.isNull ? nil : $0.jsNumber },
                                          shipHandling: l?["ship_handling"].flatMap { $0.isNull ? nil : $0.jsNumber }, shipCutoff: l?["ship_cutoff"]?.string,
                                          shipTimes: Self.strings(l?["ship_times"]), zone: c["zone"]?.string ?? "Brisbane")
            #expect(got == Self.strings(c["out"]), "\(l ?? .null)")
        }
        for c in Self.list("payment") {
            let l = c["lot"]
            #expect(Words.paymentLines(Self.strings(l?["pay_methods"]), note: l?["pay_note"]?.string, labels: pay) == Self.strings(c["out"]), "\(l ?? .null)")
        }
        // the seller's form reads a typed cost: only its digits and point count
        #expect(Words.cleanShipping([ShipOption(label: "Perth", cost: "$45 flat")]).first?.cost == 45)
        #expect(Words.cleanShipping([ShipOption(label: "Perth", cost: "1.2.3")]).isEmpty)
        #expect(Words.cleanShipping([ShipOption(label: "Perth", cost: .null)]).isEmpty)
        #expect(Words.cleanShipping(Array(repeating: ShipOption(label: "Perth", cost: 5), count: 12)).count == 10)
    }

    @Test func feedbackWords() throws {
        let fb = try #require(try Fixture.shared().words.feedback)
        #expect(fb.ratings.map(\.key) == ["positive", "neutral", "negative"] && fb.commentMax == 280 && fb.changeDays == 30)
        #expect(fb.rating("negative")?.label == "Negative" && fb.ask["rating"] == "Choose positive, neutral or negative.")
        for c in Self.list("comment") {
            #expect(Words.commentProblem(c["text"]?.string ?? "", max: fb.commentMax) == c["out"]?.string, "\(c["text"]?.string ?? "")")
        }
        for c in Self.list("summary") {
            let s = c["summary"].flatMap { $0.isNull ? nil : try? JSONDecoder().decode(FeedbackSummary.self, from: JSONEncoder().encode($0)) }
            #expect(Words.feedbackLine(s) == c["out"]?.string)
        }
        for c in Self.list("since") { #expect(Words.sinceLine(c["iso"]?.string) == c["out"]?.string) }
        #expect(Self.list("textOn").count >= 10)
        for c in Self.list("textOn") { #expect(Words.textOn(c["hex"]?.string) == c["out"]?.string, "\(c["hex"] ?? .null)") }
        for c in Self.list("clock") {
            let zone = try #require(TimeZone(identifier: c["zone"]?.string ?? ""))
            #expect(Words.clockTime(c["iso"]?.string, zone: zone) == c["out"]?.string, "\(c["iso"]?.string ?? "")")
        }
    }

    @Test func theSharedBuyingWords() throws {
        let buy = try #require(try Fixture.shared().words.buy)
        #expect(buy.gate["title"] == "Get authenticated to bid." && buy.gate.map("steps")["4"]?.contains("$10") == true)
        #expect(buy.confirm.list("ack").count == 3 && buy.buyNow.list("ack").count == 3)
        #expect(buy.closed.list("working").count == 2 && buy.closed["passed"] == "Passed in.")
        #expect(buy.report.list("kinds").count == 4 && buy.paySteps.count == 4)
        #expect(buy.rights("business").contains("Australian Consumer Law") && buy.rights(nil).contains("private owner"))
        #expect(buy.rightsLine("private") != buy.rightsLine("business"))
        #expect(buy.seePurchase == "See your purchase" && buy.purchase["iPaid"] == "I've paid the seller")
        #expect(buy.lot["noFees"].hasPrefix("No buyer fees.") && buy.lot["unregistered"].contains("unregistered") && buy.lot["gstInc"].contains("GST"))
        // an asking price (migration 64): the website's own lines, word for word
        #expect(buy.asking["label"] == "Asking price" && buy.asking.list("safety").count == 3 && buy.lot["noFeesAsking"].hasPrefix("No buyer fees."))
        #expect(Self.list("askingLine").count >= 3 && Self.list("listedAgo").count >= 8)
        for c in Self.list("askingLine") {
            #expect(Words.askingLine(Self.num(c["price"])!, near: c["near"] == true, nearOffer: buy.asking["nearOffer"]) == c["out"]?.string)
        }
        #expect(Self.list("locatedLine").count >= 4)
        for c in Self.list("locatedLine") {
            #expect(Words.locatedLine(c["where"]?.string ?? "", views: Int(Self.num(c["views"]) ?? 0), lot: buy.lot) == c["out"]?.string, "\(c)")
        }
        #expect(Self.list("watchedLine").count >= 5)
        for c in Self.list("watchedLine") {
            #expect(Words.watchedLine(Int(Self.num(c["watchers"]) ?? 0), mine: c["mine"] == true, lot: buy.lot) == c["out"]?.string, "\(c)")
        }
        for c in Self.list("listedAgo") {
            #expect(Words.listedAgo(c["iso"]?.string, now: Words.instant(c["now"]?.string)!) == c["out"]?.string, "\(c["iso"] ?? .null)")
        }
        // a store's sale (migration 67): was, how much off and its end, word for word
        #expect(buy.onSale == "On sale" && Self.list("saleLines").count >= 8)
        for c in Self.list("saleLines") {
            let l = c["lot"]
            let sale = Words.saleLines(method: l?["method"]?.string, price: Self.num(l?["asking_price"]), was: Self.num(l?["was_price"]), endsAt: l?["sale_ends_at"]?.string,
                                       now: Words.instant(c["now"]?.string)!)
            let out = c["out"]
            #expect(sale?.was == out?["was"]?.string && sale?.off == out?["off"]?.string && sale?.ends == out?["ends"]?.string, "\(l ?? .null)")
            #expect((sale == nil) == (out?.isNull ?? true))
        }
    }

    @Test func anAskingPriceListing() throws {
        // migration 64: contacted, not bid on (the same listing as lot.json, put up with an asking price)
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-asking.json"))
        #expect(l.lot.isAsking && l.lot.askingPrice == 32500 && l.lot.price == 32500 && l.lot.nearOffer && l.lot.showPhone)
        #expect(l.lot.reserveLabel == nil && l.lot.buyNow == nil && l.lot.shownPrice == 32500 && l.lot.startsAt != nil && l.history.isEmpty)
        let auction = try TyrebiterAPI.parseListing(try Fixture.api("lot.json"))
        #expect(!auction.lot.isAsking && auction.lot.askingPrice == nil && !auction.lot.nearOffer && auction.lot.showPhone)
    }

    @Test func aBusinessesEnquiryForms() throws {
        // migration 79: the days and times a business offers in words, word for word with the website's
        #expect(Self.list("enquiryDay").count >= 6 && Self.list("enquiryTime").count >= 8)
        for c in Self.list("enquiryDay") { #expect(Words.enquiryDay(c["day"]?.string ?? "") == c["out"]?.string, "\(c)") }
        for c in Self.list("enquiryTime") { #expect(Words.enquiryTime(c["time"]?.string ?? "") == c["out"]?.string, "\(c)") }
        // its listing carries its forms (lot-dealer.json: lot-asking.json sold through a store)
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-dealer.json"))
        let f = try #require(l.seller?.store?.forms)
        #expect(f.viewing && f.tradeIn && f.state == "QLD" && f.note?.hasPrefix("Test drives welcome") == true)
        #expect(f.days.map(\.day) == ["2026-12-21", "2026-12-22", "2026-12-26"] && f.days[0].times.first == "08:30")
        #expect(Words.enquiryDay(f.days[2].day) == "Saturday 26 December" && Words.enquiryTime(f.days[0].times.last ?? "") == "5:00 pm")
        #expect(try TyrebiterAPI.parseListing(try Fixture.api("lot-asking.json")).seller?.store == nil)
        // the words: the kinds in the form's order, and a trade-in checked before it goes
        let buy = try #require(try Fixture.shared().words.buy)
        #expect(buy.enquiryKinds.map(\.value) == ["general", "viewing", "trade_in"] && buy.enquiryKinds.map(\.label) == ["Email", "Arrange a viewing", "Trade-in"])
        #expect(buy.enquiry["zone"] == "Times are {city} time." && buy.enquiry["phone"].contains("{mobile}") && !buy.enquiry["sentViewing"].isEmpty)
        #expect(TradeIn(year: "15", make: "Toyota", model: "Corolla").problem(buy.enquiry) == buy.enquiry["tradeYear"])
        #expect(TradeIn(year: "2015", make: "Toyota", model: " ").problem(buy.enquiry) == buy.enquiry["tradeMakeModel"])
        #expect(TradeIn(year: "2015", make: "Toyota", model: "Corolla").problem(buy.enquiry) == nil)
        // a store's opening hours, a day at a time, word for word with the website's
        #expect(Self.list("hoursLine").count >= 5)
        for c in Self.list("hoursLine") {
            var hours: [String: [String]] = [:]
            if case let .object(o) = c["hours"] { for (k, v) in o { if case let .array(a) = v { hours[k] = a.compactMap(\.string) } } }
            #expect(StoreLines.hoursLine(hours, day: c["day"]?.string ?? "") == c["out"]?.string, "\(c)")
        }
        let alerts = try #require(try Fixture.shared().words.alerts)
        #expect(alerts.emailOnly == ["watch_offer", "discover", "dealer_reply", "suggestions"] && alerts.rows.contains { $0.value == "dealer_reply" } && alerts.rows.contains { $0.value == "watch_offer" }
            && alerts.rows.contains { $0.value == "discover" })
    }

    @Test func aBrandedListing() throws {
        // migration 85: a business with a Premium dealer package (lot-branded.json: lot-dealer.json once branded)
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-branded.json"))
        let st = try #require(l.seller?.store)
        #expect(st.branded && st.name == "Westside Trucks" && st.tagline == "Tippers, tilt trays and prime movers" && st.website == "https://westsidetrucks.example")
        #expect(st.place == "Wacol, QLD" && st.listings == 8 && (st.about?.count ?? 0) <= 450 && st.about?.hasPrefix("A family business") == true)
        #expect(st.logoURL?.hasPrefix("https://photos.example/storage/store-images/") == true && st.bannerURL?.hasSuffix(".png") == true)
        #expect(st.hours["mon"] == ["08:30", "17:30"] && st.hours["sun"] == nil && st.promos.count == 2 && st.promos.allSatisfy { $0.url != nil })
        #expect(l.more.map(\.id) == [10599, 10701, 10590, 10704])
        // its standard text at the end of every listing's description (migration 86)
        #expect(st.standardText?.hasPrefix("Westside Trucks has sold work trucks from Wacol since 1998.") == true)
        // without a package that includes it: its store, not its branding, and nothing more saved before migration 85
        let plain = try TyrebiterAPI.parseListing(try Fixture.api("lot-dealer.json"))
        #expect(plain.seller?.store?.branded == false && plain.seller?.store?.promos.isEmpty == true && plain.seller?.store?.hours.isEmpty == true && plain.more.isEmpty)
        #expect(plain.seller?.store?.standardText == nil)
        // the lines, word for word with the website's
        let shared = try Fixture.shared()
        let lot = try #require(shared.words.buy).lot
        #expect(lot["dealer"] == "About the dealer" && lot["from"] == "From" && !lot["website"].isEmpty && !lot["dealerOther"].isEmpty)
        #expect(Self.list("moreFromLine").count >= 2 && Self.list("seeAllLine").count >= 5 && Self.list("todayLine").count >= 8)
        for c in Self.list("moreFromLine") { #expect(Words.moreFromLine(c["store"]?.string ?? "", lot: lot) == c["out"]?.string, "\(c)") }
        for c in Self.list("seeAllLine") { #expect(Words.seeAllLine(Self.num(c["n"]), lot: lot) == c["out"]?.string, "\(c)") }
        for c in Self.list("todayLine") {
            var hours: [String: [String]] = [:]
            if case let .object(o) = c["hours"] { for (k, v) in o { if case let .array(a) = v, a.count == 2 { hours[k] = a.compactMap(\.string) } } }
            let got = Words.todayLine(hours, zone: shared.zone(c["state"]?.string), now: Words.instant(c["now"]?.string)!, lot: lot)
            #expect(got == c["out"]?.string, "\(c)")
        }
    }

    @Test func aListingsBiddingParts() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-bid.json"))
        #expect(l.lot.id == 10599 && l.lot.status == "live" && l.lot.hasReserve)
        #expect(l.trade.leaderId == "00000000-0000-4000-8000-00000000f1a5" && l.trade.sellerType == "private" && l.trade.gstStatus == "private")
        #expect(l.trade.pickup == "allowed" && l.trade.payMethods == ["bank"] && l.trade.shipping.isEmpty && !l.trade.shipArrange && !l.trade.reserveNear)
        #expect(l.history.count == 4 && l.history.first?.amount == 6000 && l.history.first?.bidder == "Seelh Nvmtem" && l.history.allSatisfy { !$0.bidder.isEmpty })
        #expect(l.questions.count == 1 && l.questions.first?.answer?.hasPrefix("Yes") == true)
        #expect(l.relist == nil && l.seller?.name == "wanda_wings" && l.seller?.store == nil && l.seller?.summary.total == 10)

        let live = try JSONDecoder().decode(LiveState.self, from: try Fixture.api("live.json"))
        #expect(live.status == "live" && live.currentBid == 6000 && live.bidCount == 4 && live.hasReserve && !live.reserveMet && live.serverTime != nil)
        let me = try #require(try JSONDecoder().decode(LotMeAnswer.self, from: try Fixture.api("lot-me.json")).state)
        #expect(me.myMax == 6000 && me.watched && me.isLeader == true && !me.isSeller && me.remindHours == 1 && !me.favouriteSeller)
        #expect(me.questions.count == 2 && me.questions.contains { $0.answer == nil && $0.status == "open" } && me.lastOffer == nil && me.invoiceId == nil)
        let history = try JSONDecoder().decode([BidRow].self, from: try Fixture.api("history.json"))
        #expect(history.count == 4 && history.map(\.amount) == history.map(\.amount).sorted(by: >))
        let fav = try JSONDecoder().decode(FavouriteStateAnswer.self, from: try Fixture.api("favourite-state.json")).state
        #expect(fav == FavouriteState(on: false, isSelf: false))
    }

    @Test func theBidBox() throws {
        let l = try TyrebiterAPI.parseListing(try Fixture.api("lot-bid.json"))
        let now = try #require(Words.instant("2026-12-18T08:00:00Z"))
        var box = BidBox(live: LiveState(l.lot, l.trade), startPrice: l.lot.startPrice ?? 0)
        #expect(box.minNext == 6050 && box.shownPrice == 6000 && box.buyNow == nil)
        #expect(box.leading(userId: "00000000-0000-4000-8000-00000000f1a5") && !box.leading(userId: "someone") && !box.leading(userId: nil))
        #expect(!box.mine(userId: nil, invoiceId: nil) && box.mine(userId: nil, invoiceId: "abc"))

        // an older copy (by the listing's change number) never shows over a newer one, and the server's clock is kept
        box.live.rev = 8
        var older = box.live
        older.rev = 7; older.bidCount = 9; older.currentBid = 5750; older.serverTime = "2026-12-18T08:00:05Z"
        #expect(box.older(older) && !box.apply(older, now: now) && box.live.currentBid == 6000 && box.skew == 5)
        // a withdrawal does show: a lower price, fewer bids, and Buy Now back (migration 152)
        var withdrawn = box.live
        withdrawn.rev = 9; withdrawn.bidCount = 2; withdrawn.currentBid = 5500; withdrawn.buyNowPrice = 9000
        #expect(!box.older(withdrawn) && box.apply(withdrawn, now: now) && box.minNext == 5550 && box.buyNow == 9000)
        var newer = box.live
        newer.rev = 10; newer.bidCount = 5; newer.currentBid = 6250
        #expect(box.apply(newer, now: now) && box.minNext == 6300)
        // closed by the clock, or by its state; sold shows what it sold for
        var closing = box.live
        closing.endsAt = "2026-12-18T08:00:03Z"
        box.apply(closing, now: now)
        #expect(box.ended(now: now))
        var sold = box.live
        sold.status = "sold"; sold.soldPrice = 6400; sold.winnerId = "me"
        box.apply(sold, now: now)
        #expect(box.ended(now: now.addingTimeInterval(-3600)) && box.shownPrice == 6400 && box.mine(userId: "me", invoiceId: nil))

        // before anyone bids the opening price shows, and Buy Now until the bid reaches it
        var fresh = BidBox(live: LiveState(status: "live", endsAt: "2026-12-20T08:00:00Z"), startPrice: 5000)
        fresh.live.buyNowPrice = 9000
        #expect(fresh.shownPrice == 5000 && fresh.minNext == 5000 && fresh.buyNow == 9000 && !fresh.ended(now: now))
        fresh.live.currentBid = 9000; fresh.live.bidCount = 3
        #expect(fresh.buyNow == nil)
    }

    @Test func purchasesAndMembers() throws {
        let list = try JSONDecoder().decode([PurchaseItem].self, from: try Fixture.api("purchases.json"))
        #expect(list.count == 1 && list[0].status == "paid" && !list[0].title.isEmpty && list[0].lotId > 0 && list[0].ref.hasPrefix("TB-"))
        #expect(list[0].total == 25000 && list[0].tag.text == "Paid" && list[0].backdrop == "tangerine")
        for c in Self.list("purchaseTag") {
            let tag = Words.purchaseTag(status: c["status"]?.string ?? "", buyerSaysPaidAt: c["buyer_says_paid_at"]?.string)
            #expect([tag.tone, tag.text] == Self.strings(c["out"]), "\(c)")
        }

        let waiting = try JSONDecoder().decode(PurchaseDetail.self, from: try Fixture.api("purchase.json"))
        #expect(waiting.awaiting && !waiting.paid && waiting.purchase.ref == "TB-100102" && waiting.purchase.price == 25000)
        #expect(waiting.pay?.accountName == "Sam Seller" && waiting.pay?.bsb == "062-000" && waiting.pay?.accountNumber == "12345678" && waiting.pay?.payId == nil)
        #expect(waiting.who == "Sam Seller" && waiting.pickup == nil && waiting.gstStatus == "private")
        let fb = try #require(waiting.feedback)
        #expect(fb.mine == nil && fb.theirs == nil && fb.role == "buyer" && fb.hasName)

        let paid = try JSONDecoder().decode(PurchaseDetail.self, from: try Fixture.api("purchase-paid.json"))
        #expect(paid.paid && paid.pickup?.address == "9 Seller Street, Penrith NSW 2750")
        let mine = try #require(paid.feedback?.mine), theirs = try #require(paid.feedback?.theirs)
        #expect(mine.rating == "positive" && mine.comment == "Easy to deal with, exactly as described." && theirs.fromRole == "seller" && theirs.reply == nil)
        let now = try #require(Words.instant("2026-12-18T08:00:00Z"))
        #expect(!(paid.feedback?.open(now: now) ?? true) && paid.feedback?.canChange(now: now, days: 30) == true)
        #expect(paid.feedback?.canChange(now: now.addingTimeInterval(31 * 86_400), days: 30) == false)

        let member = try JSONDecoder().decode(MemberProfile.self, from: try Fixture.api("member.json"))
        #expect(member.name == "wanda_wings" && member.mobileVerified && !member.suspended && member.summary.total == 10 && member.summary.percent == 100)
        #expect(member.feedback.count == 10 && member.feedback.allSatisfy { $0.rating == "positive" && $0.fromName?.contains("*") == true })
        #expect(member.lots.count == 1)
    }

    @Test func buyingCalls() async throws {
        let fake = FakeAPI { request in
            switch (request.method, request.path) {
            case ("GET", "/api/lots/10599/me"): return (200, #"{"state":{"my_max":7500,"is_leader":true,"watched":true}}"#)
            case ("POST", "/api/bid"): return (200, #"{"max":8000,"status":"leading","current_bid":6250,"ends_at":"2026-12-20T08:10:00Z","extended":true,"live":{"id":10599,"status":"live","current_bid":6250,"bid_count":6,"ends_at":"2026-12-20T08:10:00Z","reserve_met":true,"has_reserve":true,"leader_id":"me","buy_now_price":null,"quantity":1,"quantity_sold":0,"rev":12}}"#)
            case ("DELETE", "/api/bid"): return (200, #"{"ok":true,"current_bid":5500,"live":{"id":10599,"status":"live","current_bid":5500,"bid_count":2,"ends_at":"2026-12-20T08:10:00Z","reserve_met":false,"has_reserve":true,"leader_id":"someone","buy_now_price":9000,"rev":14}}"#)
            case ("POST", "/api/buy-now"): return (200, #"{"invoiceId":"inv-1"}"#)
            case ("POST", "/api/offer"): return (409, #"{"error":"Please accept the current terms first."}"#)
            case ("GET", "/api/favourites?name=wanda_wings"): return (200, #"{"state":{"on":true,"self":false}}"#)
            case ("GET", "/api/purchases/inv-1"): return (404, #"{"error":"Not found."}"#)
            case ("GET", "/api/lots/10600/phone"): return (200, #"{"phone":"0477 000 013","tel":"+61477000013"}"#)
            case ("GET", "/api/lots/10601/phone"): return (400, #"{"error":"The seller's number isn't shown on this listing. Email them instead."}"#)
            case ("POST", "/api/lots/10600/enquiry"): return (200, #"{"ok":true,"watched":true,"replied":false}"#)
            case ("POST", "/api/balance"):
                return request.json?["op"] == "topup"
                    ? (200, #"{"topup":{"id":"t1","reference":"TU100","amount":20,"fee":1,"total":21,"method":"card","status":"pending"},"clientSecret":"pi_1_secret_1"}"#)
                    : (200, #"{"ok":true}"#)
            default: return (200, "{}")
            }
        }
        let api = TyrebiterAPI(site: URL(string: "https://tyrebiter.test")!, transport: fake)
        #expect(try await api.lotState(10599)?.myMax == 7500)
        let bid = try await api.bid(10599, max: 8000)
        #expect(bid.leading && bid.currentBid == 6250 && bid.extended)
        // the listing exactly as the bid left it, for the bid box and the watchlist's row
        #expect(bid.live?.bidCount == 6 && bid.live?.leaderId == "me" && bid.live?.buyNowPrice == nil && bid.live?.rev == 12)
        let off = try await api.withdrawBid(10599)
        #expect(off?.currentBid == 5500 && off?.bidCount == 2 && off?.buyNowPrice == 9000 && off?.reserveMet == false && off?.rev == 14)
        #expect(try await api.buyNow(10599) == "inv-1")
        await #expect(throws: APIFailure.self) { try await api.offer(10599, amount: 7000) }
        #expect(try await api.favouriteState("wanda_wings")?.on == true)
        await #expect(throws: APIFailure.self) { try await api.purchase("inv-1") }
        let sheet = try await api.cardTopUp(amount: 20)
        #expect(sheet.intentId == "pi_1" && !sheet.paid && sheet.topup.reference == "TU100")
        #expect(try await api.confirmCardTopUp("pi_1"))
        try await api.ask(10599, question: "Is there a spare key?")
        try await api.report(10599, kind: "Something else", details: "Looks odd")
        try await api.leaveFeedback("inv-1", rating: "positive", comment: "Great")
        try await api.replyFeedback(101, reply: "Thanks")
        // an asking price (migration 64): the seller's number, and emailing them
        let phone = try await api.sellerPhone(10600)
        #expect(phone.phone == "0477 000 013" && phone.tel == "+61477000013")
        await #expect(throws: APIFailure.self) { try await api.sellerPhone(10601) }
        try await api.emailSeller(10600, message: "Is it still for sale?")
        let viewing = try await api.emailSeller(10600, message: "", kind: "viewing", viewing: (day: "2026-12-21", time: "09:30"), phone: true, copy: true)
        #expect(viewing.ok && viewing.watched)
        try await api.emailSeller(10600, message: "It has new tyres.", kind: "trade_in", trade: TradeIn(year: "2015", make: "Toyota", model: "Corolla", km: "120500", rego: "ABC 123"))

        let sent = fake.requests
        #expect(sent.first { $0.path == "/api/bid" && $0.method == "POST" }?.json == ["lotId": 10599, "max": 8000])
        #expect(sent.first { $0.method == "DELETE" }?.json == ["lotId": 10599])
        #expect(sent.first { $0.path == "/api/offer" }?.json == ["lotId": 10599, "amount": 7000])
        #expect(sent.first { $0.path == "/api/balance" }?.json == ["op": "topup", "amount": 20, "method": "card", "sheet": true])
        #expect(sent.last { $0.path == "/api/balance" }?.json == ["op": "confirm-intent", "intentId": "pi_1"])
        #expect(sent.first { $0.path == "/api/questions" }?.json == ["lotId": 10599, "question": "Is there a spare key?"])
        #expect(sent.first { $0.path == "/api/reports" }?.json == ["lotId": 10599, "type": "Something else", "details": "Looks odd"])
        #expect(sent.filter { $0.path == "/api/feedback" }.map { $0.json } == [["invoiceId": "inv-1", "rating": "positive", "comment": "Great"], ["id": 101, "reply": "Thanks"]])
        let emails = sent.filter { $0.path == "/api/lots/10600/enquiry" }.map(\.json)
        #expect(emails.count == 3)
        #expect(emails.first == ["message": "Is it still for sale?", "kind": "general", "phone": false, "copy": false])
        #expect(emails.dropFirst().first == ["message": "", "kind": "viewing", "phone": true, "copy": true, "viewing": ["day": "2026-12-21", "time": "09:30"]])
        #expect(emails.last == ["message": "It has new tyres.", "kind": "trade_in", "phone": false, "copy": false,
                                "trade": ["year": "2015", "make": "Toyota", "model": "Corolla", "km": "120500", "rego": "ABC 123"]])
    }

    @Test func linksToBuying() {
        #expect(Route.fromLink("/account/invoices/9b1c2d3e-0000-4000-8000-000000000001") == .purchase(id: "9b1c2d3e-0000-4000-8000-000000000001"))
        #expect(Route.fromLink("https://tyrebiter.com.au/members/wanda_wings") == .member(name: "wanda_wings"))
        #expect(Route.fromLink("/account/invoices") == nil)
        #expect(Route.purchase(id: "x").home == .account && Route.purchases.home == .account && Route.member(name: "x").home == nil)
    }
}

private struct LotMeAnswer: Decodable { var state: LotMe? }
private struct FavouriteStateAnswer: Decodable { var state: FavouriteState }
