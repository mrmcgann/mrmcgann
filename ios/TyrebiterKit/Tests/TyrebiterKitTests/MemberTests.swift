import Foundation
import Testing
@testable import TyrebiterKit

/// A member's own answers, as the API gives them (tests/fixtures/api, shared with the Android app).
struct MemberTests {
    @Test func readsMe() throws {
        let me = try JSONDecoder().decode(Me.self, from: try Fixture.api("me.json"))
        let p = try #require(me.profile)
        #expect(me.user?.email == "tia.tester@example.com")
        #expect(p.fullName == "Tia Tester" && p.mobile == "0412345678" && p.mobileVerified && p.detailsDone)
        #expect(p.authenticated && p.balance == 20 && p.unread == 3 && p.watchCount == 3 && p.marketplace && p.termsCurrent)
        #expect(p.notify["outbid"]?["push"] == true && p.notify["marketing"]?["email"] == false && p.remindDefault == 12)
        #expect(me.missing.isEmpty && me.watched.count == 3 && me.memberName?.hasPrefix("tia_") == true)
        #expect(me.config?.testMode == true && me.config?.payMode == "direct" && me.config?.bank?.payId == "pay@tyrebiter.com.au")
        #expect(me.config?.bank?.ready == true)
        // signed out: nobody, with every step still to do
        let nobody = try JSONDecoder().decode(Me.self, from: Data(#"{"user":null,"profile":null,"memberName":null,"missing":[1,2,3,4,5],"watched":[],"config":{"stripe":false}}"#.utf8))
        #expect(nobody.user == nil && nobody.missing.count == 5)
    }

    @Test func readsTheWatchlist() throws {
        let w = try JSONDecoder().decode(Watchlist.self, from: try Fixture.api("watchlist.json"))
        #expect(w.items.count == 3)
        let noted = try #require(w.items.first { $0.note != nil })
        #expect(noted.note == "Ask about the tow bar" && noted.reminder == 12 && noted.watched)
        #expect(w.items.contains { !$0.remind && $0.reminder == nil })
        let bid = try #require(w.items.first { $0.myMax != nil })
        #expect(bid.leader == "Oure Snavi" && bid.mask == bid.leader && bid.winner == nil && bid.lot.status == "live" && (bid.lot.currentBid ?? 0) > 0)
        #expect(w.searches.first?.label == "Toyota · Cars · Under $30,000")
        #expect(w.searches.first?.queryString == "cat=cars&make=Toyota&max=30000")
        #expect(w.sellers.first?.live == 1 && w.sellers.first?.summary.total == 0)
    }

    @Test func readsNotificationsBalanceAndAlerts() throws {
        let notices = try JSONDecoder().decode([Notice].self, from: try Fixture.api("notifications.json"))
        #expect(notices.count == 3 && notices.allSatisfy { $0.readAt == nil })
        #expect(notices.first { $0.kind == "outbid" }?.link == "/lot/10432")
        let b = try JSONDecoder().decode(Balance.self, from: try Fixture.api("balance.json"))
        #expect(b.balance == 20 && b.authenticatedAt != nil && b.entries.first?.kind == "topup" && b.open == nil)
        #expect(b.pending.first?.reference.hasPrefix("TU") == true && b.pending.first?.total == 26 && b.pending.first?.method == "bank")
        #expect(b.rules.minTopup == 10 && b.rules.fee(100) == 2.5 && b.rules.leastWithdrawal == 10)
        let s = try JSONDecoder().decode(NotifySettings.self, from: try Fixture.api("notify-settings.json"))
        #expect(s.email == "tia.tester@example.com" && s.remindDefault == 12 && s.notify["ending"]?["email"] == false)
        let session = try JSONDecoder().decode(SessionAnswer.self, from: try Fixture.api("session.json"))
        #expect(session.session == Tokens(access: "test-access-token", refresh: "test-refresh-token", expiresAt: 1_766_040_000) && !session.twoStep)
        struct Blockers: Decodable { var blockers: [String] }
        let blockers = try JSONDecoder().decode(Blockers.self, from: try Fixture.api("delete-blockers.json")).blockers
        #expect(blockers.count == 2 && blockers.contains { $0.contains("balance") })
    }

    @Test func linksInAlertsOpenInTheApp() {
        #expect(Route.fromLink("/lot/10432") == .listing(id: 10432))
        #expect(Route.fromLink("https://tyrebiter.com.au/lot/10716/") == .listing(id: 10716))
        #expect(Route.fromLink("/auctions?cat=cars&make=Toyota&max=30000") == .results(query: "cat=cars&make=Toyota&max=30000", title: "Search results"))
        #expect(Route.fromLink("/account/balance") == .balance)
        #expect(Route.fromLink("/account") == .account)
        #expect(Route.fromLink("/account/notifications") == .notifications)
        #expect(Route.fromLink("/watchlist") == .watchlists)
        // a page the app hasn't got opens on the website
        #expect(Route.fromLink("/advertise") == nil)
        #expect(Route.fromLink("/lot/abc") == nil)
        #expect(Route.fromLink("javascript:alert(1)") == nil)
        #expect(Route.balance.home == .account && Route.watchlists.home == .watchlists && Route.listing(id: 1).home == nil)
    }

    @Test func sharedMemberWords() throws {
        let w = try Fixture.shared().words
        #expect(w.auth("resetSent", ["email": "tia@example.com"]) == "If an account exists for tia@example.com, we've emailed a code to reset your password.")
        #expect(w.passwordMin == 10 && w.states.first == "QLD")
        #expect(w.join?["accountTitle"] == "Create your account." && w.join?.intents.map(\.value) == ["buy", "sell", "both"])
        #expect(w.join?.side["signin"] == ["Welcome", "back."])
        #expect(w.alerts?.rows.first?.value == "outbid" && w.alerts?.kinds.contains("marketing") == true)
        #expect(w.remind?.choices.first?.hours == nil && w.remind?.choices.last?.hours == 24)
        #expect(w.watch?.tabs.first?.value == "all" && w.balance?.methods["payid"] == "PayID" && w.account?.rows["mobile"]?["done"] == "{mobile} verified")
        #expect(Words.fill("{a} and {b} and {c}", ["a": "{b}", "b": "B"]) == "{b} and B and {c}")
        #expect(Words.fill("no blanks", [:]) == "no blanks")
        #expect(Words.fill("{open", ["open": "x"]) == "{open")
    }
}

/// The watchlist laid out as the website's watchlist page does it.
struct WatchBoardTests {
    @Test func tabsCountsAndOrder() throws {
        let w = try JSONDecoder().decode(Watchlist.self, from: try Fixture.api("watchlist.json"))
        let board = WatchBoard(items: w.items, now: Words.instant("2026-12-18T06:00:00Z")!)
        #expect(board.visible.count == 3)
        let c = board.counts
        #expect(c["all"] == 3 && c["winning"] == 1 && c["outbid"] == 0 && c["won"] == 0 && c["lost"] == 0)
        #expect(board.state(try #require(w.items.first { $0.myMax != nil })).t == "You're winning")
        #expect(board.state(try #require(w.items.first { $0.myMax == nil })).k == "watch")
        #expect(board.summary.hasPrefix("3 listings, 3 still live") && board.summary.hasSuffix("you're winning 1."))
        let ending = board.live("all", sort: "ending").map(\.id)
        #expect(ending == ending.sorted { a, b in
            WatchBoard.ends(w.items.first { $0.id == a }!) <= WatchBoard.ends(w.items.first { $0.id == b }!)
        })
        let low = board.live("all", sort: "low").compactMap { $0.lot.currentBid }
        #expect(low == low.sorted())
        #expect(board.live("all", sort: "added").first?.id == w.items.first?.id)
        #expect(board.shown("winning").count == 1 && board.shown("won").isEmpty && board.finished("all", sort: "ending").isEmpty)
        // a day later, after they've all closed: nothing's live, and their results
        let later = WatchBoard(items: w.items, now: Words.instant("2027-01-30T00:00:00Z")!)
        #expect(later.live("all", sort: "ending").isEmpty && later.finished("all", sort: "ending").count == 3)
        #expect(later.state(w.items[0]).t == "Closing" && later.result(w.items[0]).hasPrefix("Closed at $"))
        // someone else goes in front, and the row says so as it's told: a newer copy, never an older one
        var items = w.items
        let i = try #require(items.firstIndex { $0.myMax != nil })
        var news = LiveState(id: items[i].id, status: "live", currentBid: 4200, bidCount: 14, endsAt: items[i].lot.endsAt)
        news.leader = "Lusa Tino"
        news.rev = items[i].lot.rev + 2
        items[i].apply(news)
        let told = WatchBoard(items: items, now: board.now)
        #expect(told.counts["outbid"] == 1 && told.outbid.count == 1 && told.state(items[i]).k == "outbid" && items[i].lot.currentBid == 4200 && items[i].lot.bidCount == 14)
        var older = news
        older.rev -= 1
        older.leader = "Oure Snavi"
        items[i].apply(older)
        #expect(items[i].leader == "Lusa Tino")
        // (another listing's news isn't this one's)
        items[i].apply(LiveState(id: 1, status: "sold"))
        #expect(items[i].lot.status == "live")
    }
}
