import Foundation
import Testing
@testable import TyrebiterKit

/// What's done from an alert, what a member's told at a glance (the watch app and Siri), and what the watch is lent to talk to
/// the API (migration 174; register section 128). The API's own answer is tests/fixtures/api/glance.json: midday in Brisbane on
/// Wednesday 30 December 2026, for a member with something of everything.
struct GlanceTests {
    static let now = Words.instant("2026-12-30T12:00:00+10:00")!
    static let site = URL(string: "https://tyrebiter.com.au")!

    static func glance(_ change: (inout [String: JSON]) -> Void = { _ in }) throws -> Glance {
        guard case var .object(o) = try JSONDecoder().decode(JSON.self, from: Fixture.api("glance.json")) else { throw APIFailure.offline }
        change(&o)
        return try JSONDecoder().decode(Glance.self, from: JSONEncoder().encode(JSON.object(o)))
    }

    /// The glance with its listings changed one by one (nil: left out).
    static func items(_ change: (Int64, [String: JSON]) -> [String: JSON]?) throws -> Glance {
        try glance { o in
            guard case let .array(all) = o["items"] else { return }
            o["items"] = .array(all.compactMap { i in
                guard case let .object(lot) = i, let id = lot["id"]?.jsNumber else { return nil }
                return change(Int64(id), lot).map(JSON.object)
            })
        }
    }

    // ---- the answer, laid out

    @Test func everythingInItsPlace() throws {
        let g = try Self.glance(), board = GlanceBoard(g, now: Self.now)
        #expect(g.member.name == "TiaT" && g.stop == nil && g.unread == 5 && g.items.count == 6)
        // (one they've made an offer on is on their watchlist too)
        #expect(board.open.map(\.id) == [10633, 10432, 10611, 10712, 10590])
        #expect(board.outbid.map(\.id) == [10432] && board.bids.map(\.id) == [10432, 10611] && board.closing.map(\.id) == [10633, 10611, 10712, 10590])
        // what's waiting: the offers by when each runs out, then the question
        #expect(board.toAnswer.map(\.id) == ["counter-10712", "offer-\(g.offers[0].id)", "fixed-10714", "question-\(g.questions[0].id)"])
        #expect(g.offers[0].title == "2020 Yamaha MT-07 LAMS" && g.offers[0].offer.amount == 6500 && g.offers[0].offer.from == "BoBidder" && g.offers[0].lot == 10660)
        #expect(g.selling.live == 2 && g.selling.bidOn == 1 && g.selling.next?.title == "2016 Jayco Starcraft Pop-top" && !board.isEmpty)
        // each alert with what can be done from it
        #expect(g.notices.map { $0.act?.does } == [nil, .again, .offer, .offers, .answer, .counter])
        // a day and a half on, what's closed and run out has gone
        let later = GlanceBoard(g, now: Self.now.addingTimeInterval(36 * 3600))
        #expect(later.open.map(\.id) == [10712, 10590] && later.toAnswer.map(\.id) == ["fixed-10714", "question-\(g.questions[0].id)"])
    }

    @Test func nothingYet() throws {
        let g = try JSONDecoder().decode(Glance.self, from: Data(#"{"member":{"id":"u1","name":null},"stop":"setup","unread":0,"items":[],"questions":[],"offers":[],"selling":{"live":0,"bid_on":0,"next":null},"notices":[]}"#.utf8))
        let board = GlanceBoard(g, now: Self.now)
        #expect(board.isEmpty && board.open.isEmpty && board.toAnswer.isEmpty && g.stop == "setup" && g.member.name == nil)
    }

    @Test func itsAskedForAsTheMember() async throws {
        let saved = String(decoding: try Fixture.api("glance.json"), as: UTF8.self)
        let fake = FakeAPI { r in r.path == "/api/glance" && r.token == "a1" ? (200, saved) : (401, #"{"error":"Log in first."}"#) }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a1", refresh: "r1"))))
        #expect(try await api.glance().items.count == 6)
        let out = await #expect(throws: APIFailure.self) { try await TyrebiterAPI(site: Self.site, transport: fake).glance() }
        #expect(out?.isSignedOut == true)
    }

    // ---- what Siri says

    static func spoken(_ now: Date = now) throws -> Spoken {
        let w = try Fixture.shared().words
        return Spoken(try #require(w.siri), buy: w.buy, now: now)
    }

    @Test func howTheirBidsAreGoing() throws {
        let s = try Self.spoken()
        #expect(s.bids(try Self.glance()) == "You've been outbid on 1 of the 2 auctions you've bid on. The first of those to close is the 2009 Toyota Corolla Ascent, at $620, in 3 hours and 10 minutes.")
        #expect(s.bids(try Self.items { id, l in id == 10432 ? l : nil }) == "You've been outbid on the 2009 Toyota Corolla Ascent. It's at $620 now, and closes in 3 hours and 10 minutes.")
        // in front: and whether the reserve's been met
        #expect(s.bids(try Self.items { id, l in id == 10611 ? l : nil }) == "You're winning the 2012 Mazda2 Neo, at $1,710. It closes in 26 hours.")
        let unmet = try Self.items { id, l in id == 10611 ? l.merging(["has_reserve": true, "reserve_met": false]) { _, new in new } : nil }
        #expect(s.bids(unmet) == "You're winning the 2012 Mazda2 Neo, at $1,710. It closes in 26 hours. Its reserve isn't met yet.")
        // two the same way
        #expect(s.bids(try Self.items { _, l in l["my_max"]?.jsNumber.isFinite == true && l["my_max"]?.isNull == false ? l.merging(["leader": l["mask"] ?? nil]) { _, new in new } : nil })
            .hasPrefix("You're winning all 2 auctions you've bid on. The first to close is the 2009 Toyota Corolla Ascent, at $620, in 3 hours and 10 minutes."))
        #expect(s.bids(try Self.items { _, l in l["my_max"]?.isNull == false ? l.merging(["leader": "Lusa Tino"]) { _, new in new } : nil })
            == "You've been outbid on all 2 auctions you've bid on. The first to close is the 2009 Toyota Corolla Ascent, at $620, in 3 hours and 10 minutes.")
        #expect(s.bids(try Self.items { id, l in id == 10633 ? l : nil }) == "You haven't bid on anything that's still open.")
    }

    /// The first screen's prices as they change, and when it's worth reading again.
    @Test func theFirstScreenMovesAsPeopleBid() throws {
        var g = try Self.glance()
        #expect(g.followed.map(\.id).contains(10611) && g.followed.count == g.items.count + 1)
        let was = try #require(g.items.first { $0.id == 10611 })
        #expect(was.side.leading)
        var d = LiveState(id: 10611, status: "live", currentBid: 1800, bidCount: 4, endsAt: was.lot.endsAt)
        d.rev = was.lot.rev + 1
        d.leader = "Lusa Tino"
        let before = g.apply([d])
        let now = try #require(g.items.first { $0.id == 10611 })
        #expect(!before && now.lot.currentBid == 1800 && !now.side.leading)
        d.status = "sold"
        d.rev += 1
        let closed = g.apply([d])
        #expect(closed)
        // their own next to close
        let own = try #require(g.selling.next)
        var mine = LiveState(id: own.id, status: "live", currentBid: (own.currentBid ?? 0) + 50, bidCount: own.bidCount + 1, endsAt: own.endsAt)
        mine.rev = own.rev + 1
        let again = g.apply([mine])
        #expect(!again && g.selling.next?.bidCount == own.bidCount + 1)
    }

    @Test func whatsClosingSoon() throws {
        let s = try Self.spoken(), g = try Self.glance()
        #expect(s.closing(g) == "2 listings you're watching close in the next day. The first is the 2015 Hyundai i30 Active, at $1,000, in 45 minutes. Then the 2009 Toyota Corolla Ascent, at $620, in 3 hours and 10 minutes.")
        #expect(s.closing(try Self.items { id, l in id == 10633 ? l : nil }) == "One listing you're watching closes in the next day: the 2015 Hyundai i30 Active, at $1,000, in 45 minutes.")
        // an asking price is its full price; one on application has none to say
        #expect(s.closing(try Self.items { id, l in id == 10590 ? l : nil }) == "Nothing you're watching closes in the next day. The next to close is the 2008 Kenworth T401 Prime Mover, at $68,000, in 71 days.")
        #expect(s.closing(try Self.items { id, l in id == 10590 ? l.merging(["price_type": "plus_gst"]) { _, new in new } : nil }).contains(", at $68,000, "))
        #expect(s.closing(try Self.items { id, l in id == 10590 ? l.merging(["price_type": "poa", "asking_price": nil, "start_price": 0]) { _, new in new } : nil })
            == "Nothing you're watching closes in the next day. The next to close is the 2008 Kenworth T401 Prime Mover, in 71 days.")
        #expect(s.closing(try Self.items { _, _ in nil }) == "You're not watching anything that's still open.")
        #expect(try Self.spoken(Self.now.addingTimeInterval(3600 * 24 * 80)).closing(g) == "You're not watching anything that's still open.")
    }

    @Test func howTheirListingsAreGoing() throws {
        let s = try Self.spoken(), g = try Self.glance()
        #expect(s.listings(g) == "You have 2 listings up, and one has bids. The next to close is the 2016 Jayco Starcraft Pop-top, at $11,000, in 9 hours. One question is waiting for your answer. One offer is waiting for your answer.")
        func selling(_ live: Int, _ bids: Int, asked: Bool = false) throws -> Glance {
            try Self.glance { o in
                guard case var .object(sell) = o["selling"] else { return }
                sell["live"] = .number(Double(live)); sell["bid_on"] = .number(Double(bids))
                if live == 0 { sell["next"] = .null }
                o["selling"] = .object(sell)
                if !asked { o["questions"] = []; o["offers"] = [] } else if case let .array(q) = o["questions"] { o["questions"] = .array(q + q); o["offers"] = [] }
            }
        }
        #expect(s.listings(try selling(1, 1)) == "You have one listing up: the 2016 Jayco Starcraft Pop-top, at $11,000. It closes in 9 hours.")
        #expect(s.listings(try selling(5, 0)).hasPrefix("You have 5 listings up. The next to close is"))
        #expect(s.listings(try selling(5, 3)).hasPrefix("You have 5 listings up, and 3 have bids. The next to close is"))
        #expect(s.listings(try selling(0, 0)) == "You don't have anything listed right now.")
        #expect(s.listings(try selling(0, 0, asked: true)) == "You don't have anything listed right now. 2 questions are waiting for your answer.")
    }

    @Test func howLongIsNeverMoreThanThereIs() throws {
        let s = try Self.spoken()
        func at(_ seconds: Double) -> String { s.when(ISO8601DateFormatter().string(from: Self.now.addingTimeInterval(seconds))) }
        #expect([at(-5), at(0), at(30), at(60), at(119), at(3599)] == ["any moment now", "any moment now", "in under a minute", "in 1 minute", "in 1 minute", "in 59 minutes"])
        #expect([at(3600), at(3660), at(7260), at(6 * 3600 + 1800), at(86_399), at(47 * 3600 + 3500)] == ["in 1 hour", "in 1 hour and 1 minute", "in 2 hours and 1 minute", "in 6 hours", "in 23 hours", "in 47 hours"])
        #expect([at(48 * 3600), at(71 * 3600), at(9.9 * 86_400)] == ["in 2 days", "in 2 days", "in 9 days"])
    }

    @Test func theListingsShownWithIt() throws {
        let s = try Self.spoken(), g = try Self.glance()
        #expect(s.bidRows(g) == [SpokenRow(id: 10432, title: "2009 Toyota Corolla Ascent", line: "Outbid · $620", closes: "Closes in 3 hours and 10 minutes"),
                                 SpokenRow(id: 10611, title: "2012 Mazda2 Neo", line: "Winning · $1,710", closes: "Closes in 26 hours")])
        let months = try Self.items { id, l in id == 10590 ? l : nil }, none = try Self.items { _, _ in nil }
        #expect(s.closingRows(g).map(\.line) == ["$1,000", "$620"] && s.closingRows(months).map(\.closes) == ["Closes in 71 days"])
        #expect(s.listingRows(g).map(\.title) == ["2016 Jayco Starcraft Pop-top"] && s.closingRows(none).isEmpty && s.bidRows(none).isEmpty)
    }

    @Test func whyItCouldntSay() throws {
        let s = try Self.spoken()
        #expect(s.why(APIFailure.signedOut) == "Open Tyrebiter and log in, then ask again." && s.why(APIFailure.offline) == "Tyrebiter couldn't be reached. Try again in a moment.")
        #expect(s.why(APIFailure(status: 429, message: "Too many tries.")) == "Too many tries." && s.why(APIError.notFound) == "Tyrebiter couldn't be reached. Try again in a moment.")
    }

    // ---- an alert's buttons

    @Test func whatAnAlertsButtonsOpen() throws {
        let words = try #require(try Fixture.shared().words.acts)
        for kind in AlertAct.Kind.allCases { #expect(!words.of(kind).isEmpty, "\(kind)") }
        #expect(words.of(.again).map(\.label) == ["Bid again"] && words.of(.bid).map(\.label) == ["Place bid"])
        #expect(words.of(.offers).map(\.press) == [.accept, .counter, .decline] && words.of(.answer)[0].hint == "Everyone sees it on the listing" && words.of(.answer)[0].send == "Send")
        // as a push carries it, numbers and all
        let act = try #require(AlertAct(info: ["do": "again", "lot": 10432] as [String: Any]))
        #expect(act == AlertAct(.again, lot: 10432) && act.route(.bid) == .listing(id: 10432, step: AlertStep(.bid)))
        #expect(AlertAct(info: ["do": "fly", "lot": 1] as [String: Any]) == nil && AlertAct(info: nil) == nil && AlertAct(info: "again") == nil)
        #expect(AlertAct(.offer, lot: 5).route(.accept) == .listing(id: 5, step: AlertStep(.accept)) && AlertAct(.counter, lot: 5).route(.decline) == .listing(id: 5, step: AlertStep(.decline)))
        #expect(AlertAct(.offers, lot: 5, offer: 9).route(.counter) == .myListing(id: 5, step: AlertStep(.counter, offer: 9)))
        // what's typed is sent, not opened; and a button only does what its alert's about
        #expect(AlertAct(.answer, question: "q").route(.write) == nil && AlertAct(.again, lot: 5).route(.accept) == nil && AlertAct(.offers, lot: 5).route(.accept) == nil && AlertAct(.bid).route(.bid) == nil)
        // the listing without a step is the same page as before, and the same step asked for again is asked again
        #expect(Route.fromLink("/lot/5") == .listing(id: 5) && Route.listing(id: 5) == .listing(id: 5, step: nil))
        let again = Route.listing(id: 5, step: AlertStep(.bid))
        #expect(again.page == .listing(id: 5) && again.pressed(1) != again.pressed(2) && again.pressed(2).page == .listing(id: 5) && Route.listing(id: 5).pressed(2) == .listing(id: 5))
        #expect(Route.myListing(id: 5, step: AlertStep(.accept, offer: 9)).pressed(3).page == .myListing(id: 5) && Route.search.page == .search && Route.search.pressed(1) == .search)
    }

    @Test func whatsTypedInAnAlertIsSent() async throws {
        let fake = FakeAPI { r in
            switch r.path {
            case "/api/seller/questions": (200, #"{"ok":true}"#)
            case "/api/chats/9": r.json?["body"] == "taken" ? (400, #"{"error":"This chat has ended."}"#) : (200, #"{"id":9}"#)
            default: (404, "{}")
            }
        }
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(Tokens(access: "a", refresh: "r"))))
        try await api.send(AlertAct(.answer, question: "q-1"), text: "It does, yes.")
        #expect(fake.requests.last?.json == ["id": "q-1", "answer": "It does, yes."])
        try await api.send(AlertAct(.reply, chat: 9), text: "Is Saturday all right?")
        #expect(fake.requests.last?.json == ["op": "send", "body": "Is Saturday all right?"])
        let refused = await #expect(throws: APIFailure.self) { try await api.send(AlertAct(.reply, chat: 9), text: "taken") }
        #expect(refused?.message == "This chat has ended.")
        await #expect(throws: APIFailure.self) { try await api.send(AlertAct(.again, lot: 1), text: "x") }
        // why it didn't go, with what they wrote
        let words = try #require(try Fixture.shared().words.acts)
        let cases = MemberWordsTests.list("alertFailed")
        #expect(cases.count >= 3)
        for c in cases {
            let out = words.failed(c["act"]?.string == "answer" ? .answer : .reply, why: c["why"]?.string ?? "", text: c["text"]?.string ?? "")
            #expect(out.title == c["out"]?["title"]?.string && out.body == c["out"]?["body"]?.string)
        }
    }
}

/// What the watch is lent, the amount its crown turns, and what its face shows.
struct WristTests {
    static let site = GlanceTests.site

    @Test func theIPhoneLendsAnAccessTokenNeverTheRefreshToken() async throws {
        let now = Date(timeIntervalSince1970: 1_766_036_400)   // an hour before the session's access token runs out
        let fake = FakeAPI { r in r.path == "/api/auth/refresh" ? (200, SessionTests.session("a2", "r2").replacingOccurrences(of: "1766040000", with: "1766050000")) : (404, "{}") }
        let store = MemoryTokenStore(Tokens(access: "first-access-token", refresh: "r1", expiresAt: 1_766_040_000))
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: store))
        let lent = await api.lend(now: now)
        #expect(lent == .pass(WristPass(access: "first-access-token", until: 1_766_040_000)) && fake.requests.isEmpty)
        // as a message between the two: nothing in it but that
        #expect(Set(lent.message.keys) == ["access", "until"] && WristReply(message: lent.message) == lent)
        #expect(!lent.message.values.contains { ($0 as? String)?.contains("r1") == true })
        // one the API refused is asked for by its end alone, and got again; so is one that's about to run out
        let ask = WristReply.ask(refused: "first-access-token")
        #expect(WristReply.isAsk(ask) && WristReply.refused(ask) == "rst-access-token" && WristReply.isAsk(WristReply.ask()) && !WristReply.isAsk(["ask": "time"]))
        #expect(WristReply.refused(WristReply.ask()) == nil)
        // and who's logged in, told to the watch: nobody is empty, and not told yet is nil
        #expect(WristReply.told(WristReply.tell(who: "f1a5")) == "f1a5" && WristReply.told(WristReply.tell(who: "")) == "" && WristReply.told([:]) == nil)
        #expect(await api.lend(refused: ask["refused"] as? String, now: now) == .pass(WristPass(access: "a2", until: 1_766_050_000)))
        #expect(await api.lend(refused: "rst-access-token", now: now) == .pass(WristPass(access: "a2", until: 1_766_050_000)) && fake.requests.count == 1)
        #expect(await api.lend(now: Date(timeIntervalSince1970: 1_766_049_800)) == .pass(WristPass(access: "a2", until: 1_766_050_000)) && fake.requests.count == 2)
        // nobody logged in, or the iPhone can't reach the API itself
        #expect(await TyrebiterAPI(site: Self.site, transport: fake).lend() == .loggedOut)
        let down = TyrebiterAPI(site: Self.site, transport: FakeAPI { _ in (-1, "") }, auth: Auth(store: MemoryTokenStore(Tokens(access: "a", refresh: "r", expiresAt: 5))))
        #expect(await down.lend() == .offline)
        for reply in [WristReply.loggedOut, .offline] { #expect(WristReply(message: reply.message) == reply) }
        #expect(WristReply(message: [:]) == .offline)
        #expect(WristPass(access: "a", until: 100).good(at: Date(timeIntervalSince1970: 39)) && !WristPass(access: "a", until: 100).good(at: Date(timeIntervalSince1970: 41)))
    }

    @Test func theWatchAsksItsIPhoneForAnother() async throws {
        let fake = FakeAPI { r in r.token == "a2" ? (200, "[]") : (401, #"{"error":"Log in first."}"#) }
        let asked = Asked()
        let api = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(WristPass(access: "a1", until: 5).tokens)), renew: { failed in
            await asked.add(failed)
            return .fresh(WristPass(access: "a2", until: 50).tokens)
        })
        #expect(try await api.notifications().isEmpty)
        #expect(await asked.all == ["a1"] && !fake.requests.contains { $0.path == "/api/auth/refresh" })
        // logged out on the iPhone: logged out here
        let over = TyrebiterAPI(site: Self.site, transport: fake, auth: Auth(store: MemoryTokenStore(WristPass(access: "a1", until: 5).tokens)), renew: { _ in .signedOut })
        await #expect(throws: APIFailure.signedOut) { try await over.notifications() }
        #expect(await over.auth.signedIn == false)
    }

    actor Asked {
        var all: [String] = []
        func add(_ s: String) { all.append(s) }
    }

    // ---- a bid with the crown

    @Test func theCrownGoesUpByTheListingsOwnSteps() {
        var b = WristBid(BidSide(bid: 620, bids: 2, start: 500))
        #expect(b.amount == 625 && !b.auto && b.index == 0 && b.amounts.prefix(4) == [625, 630, 635, 640] && b.amounts.last! <= 6200)
        b.step(1); b.step(1)
        #expect(b.amount == 635)
        b.step(-9)
        #expect(b.amount == 625)
        // every amount is one the bid box takes
        let words = Bidding((try? Fixture.shared().words.buy?.bidding) ?? WordSet())
        for a in b.amounts { #expect(words.problem(b.side, amount: a, auto: false) == nil, "\(a)") }
        #expect(zip(b.amounts, b.amounts.dropFirst()).allSatisfy { $0 < $1 })
        // past the steps' own, five at a time, on round amounts
        let big = WristBid(BidSide(bid: 12_510, bids: 4, start: 5000, leading: true, max: 12_510))
        #expect(big.auto && big.amounts.contains(12_560) && big.amounts.last! > 40_000 && big.amounts.last!.truncatingRemainder(dividingBy: 500) == 0)
    }

    @Test func itFollowsTheNextBidUntilTheyTurnIt() {
        var b = WristBid(BidSide(bid: 0, bids: 0, start: 500))
        #expect(b.amount == 500)
        b.set(BidSide(bid: 500, bids: 1, start: 500))
        #expect(b.amount == 505)
        b.step(3)
        #expect(b.amount == 520)
        // it stays where they put it while it can, then gives way
        b.set(BidSide(bid: 510, bids: 2, start: 500))
        #expect(b.amount == 520)
        b.set(BidSide(bid: 600, bids: 3, start: 500))
        #expect(b.amount == 605)
        b.set(BidSide(bid: 610, bids: 4, start: 500))
        #expect(b.amount == 615)
        // while it's being confirmed nothing moves
        b.hold()
        b.set(BidSide(bid: 900, bids: 9, start: 500)); b.step(1); b.pick(auto: true)
        #expect(b.amount == 615 && b.held && !b.auto)
        b.back(BidSide(bid: 900, bids: 9, start: 500))
        #expect(b.amount == 905 && !b.held)
    }

    @Test func anAutoBidGoesPastABidsLimitAndComesDownWhileItLeads() {
        var b = WristBid(BidSide(bid: 100, bids: 1, start: 50, buyNow: 120))
        // a bid stops short of Buy Now
        #expect(b.amounts.last == 119)
        b.pick(auto: true)
        #expect(b.auto && b.amount == 101 && b.amounts.last! > 1000)
        // in front with some to go: it starts at the auto-bid they have, and can come down to their bid
        let lead = WristBid(BidSide(bid: 505, bids: 3, start: 500, leading: true, max: 600, auto: true))
        #expect(lead.auto && lead.amount == 600 && lead.amounts.first == 505 && lead.index > 0)
        var front = lead
        front.pick(auto: false)
        #expect(front.auto)   // in front, there's only an auto-bid to set
        front.step(-1)
        #expect(front.amount == 595)
        front.set(BidSide(bid: 610, bids: 5, start: 500, leading: false, max: 600, auto: true))
        #expect(front.auto && front.amount == 615)
        // Buy Now for the next bid or less: the one amount, which the box says why it can't take
        let words = Bidding((try? Fixture.shared().words.buy?.bidding) ?? WordSet())
        let only = WristBid(BidSide(bid: 119, bids: 2, start: 50, buyNow: 120))
        #expect(only.amounts == [120] && words.problem(only.side, amount: 120, auto: false) != nil)
    }

    @Test func aCounterOfferGoesUpFromWhatTheyOffered() {
        // from the next step over their offer to the listing's own price, which it ends on
        var c = WristCounter(over: 6500, max: 8000)
        #expect(c.amount == 6550 && c.amounts.last == 8000 && c.amounts.allSatisfy { $0 > 6500 && $0 <= 8000 } && c.amounts.count == 30)
        c.turn(to: 99)
        #expect(c.amount == 8000 && c.index == 29)
        c.turn(to: -3)
        #expect(c.amount == 6550)
        // a dollar to go is the one amount; none is none
        #expect(WristCounter(over: 7999, max: 8000).amounts == [8000] && WristCounter(over: 8000, max: 8000).amount == nil)
        // with no most, on and on, on round amounts
        let long = WristCounter(over: 100, max: nil).amounts
        #expect(long.count == 240 && long[0] == 101 && zip(long, long.dropFirst()).allSatisfy { $0 < $1 } && long.allSatisfy { $0 == $0.rounded() })
        let words = (try? Fixture.shared().words.mine?.offers) ?? WordSet()
        for a in WristCounter(over: 6500, max: 8000).amounts { #expect(MakeOffer.counterProblem(Words.plain(a), amount: 6500, max: 8000, words: words) == nil, "\(a)") }
    }

    // ---- where things lead

    @Test func whereEachRowAndAlertLeads() throws {
        let g = try GlanceTests.glance(), board = GlanceBoard(g, now: GlanceTests.now)
        #expect(board.toAnswer.map { WristPlace($0) } == [.listing(id: 10712), .offer(id: Int64(g.offers[0].id)), .listing(id: 10714), .question(id: g.questions[0].id)])
        // an alert leads to what it's about; one with nothing here is what it says
        let places = g.notices.map { WristPlace($0) }
        #expect(places.dropFirst() == [.listing(id: 10432), .listing(id: 10714), .offer(id: Int64(g.offers[0].id)), .question(id: g.questions[0].id), .listing(id: 10712)])
        #expect(places[0] == .alert(g.notices[0]) && g.notices[0].kind == "searches")
        // a button's step, asked again each time it's pressed
        let again = try #require(WristPlace(AlertAct(.again, lot: 5), press: .bid))
        #expect(again == .listing(id: 5, step: AlertStep(.bid)) && again.pressed(1) != again.pressed(2) && again.pressed(1).page == .listing(id: 5))
        #expect(WristPlace(AlertAct(.offers, lot: 5, offer: 9), press: .counter) == .offer(id: 9, step: AlertStep(.counter, offer: 9)) && WristPlace(AlertAct(.offers, lot: 5, offer: 9), press: .counter)?.page == .offer(id: 9))
        #expect(WristPlace(AlertAct(.reply, chat: 7)) == .chat(id: 7) && WristPlace(AlertAct(.answer)) == nil && WristPlace(AlertAct(.again)) == nil && WristPlace(AlertAct(.offers, lot: 5)) == nil && WristPlace(AlertAct(.reply)) == nil)
        #expect(WristPlace(link: "/lot/5") == .listing(id: 5) && WristPlace(link: "/account/chats/7") == .chat(id: 7) && WristPlace(link: "/account/balance") == nil && WristPlace(link: nil) == nil)
        #expect(WristPlace.chat(id: 7).pressed(2) == .chat(id: 7) && WristPlace.chat(id: 7).page == .chat(id: 7))
    }

    // ---- a watch face

    @Test func aFaceShowsWhatClosesNextAndMovesOnByItself() throws {
        let g = try GlanceTests.glance(), buy = try Fixture.shared().words.buy
        let face = WristFace(g, buy: buy, now: GlanceTests.now)
        #expect(face.loggedIn && face.items.map(\.id) == [10633, 10432, 10611, 10712, 10590] && face.items.map(\.state) == ["watch", "outbid", "winning", "watch", "watch"])
        #expect(face.items.map(\.price) == ["$1,000", "$620", "$1,710", "$18,000", "$68,000"])
        let moments = face.moments(from: GlanceTests.now)
        #expect(moments.count == 6 && moments[0] == GlanceTests.now)
        #expect(moments.map { face.shown(at: $0)?.id } == [10633, 10432, 10611, 10712, 10590, nil])
        // kept as it is where the face reads it
        #expect(try JSONDecoder().decode(WristFace.self, from: JSONEncoder().encode(face)) == face)
        let out = WristFace(loggedIn: false, at: GlanceTests.now)
        #expect(out.shown(at: GlanceTests.now) == nil && out.moments(from: GlanceTests.now) == [GlanceTests.now])
    }

    // ---- the watch app's own copy of the words

    @Test func theWatchsWordsAreAllThere() throws {
        let shared = try Shared.load(try Fixture.data("ios/Watch/Resources/shared.json")), phone = try Fixture.shared()
        #expect(shared.words.buy == phone.words.buy && shared.words.acts == phone.words.acts && shared.words.siri == phone.words.siri && shared.words.mine?.offers == phone.words.mine?.offers)
        #expect(shared.zones == phone.zones && shared.photos != nil && !(shared.words.wrist?["phoneLine"] ?? "").isEmpty && phone.words.wrist == nil)
        #expect(shared.words.wrist?.map("stop").count == 3 && shared.words.wrist?.map("face")["none"] == "Nothing closing")
    }
}
