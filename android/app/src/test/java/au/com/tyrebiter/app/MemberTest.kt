package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Balance
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.Me
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Notice
import au.com.tyrebiter.app.data.NotifySettings
import au.com.tyrebiter.app.data.SessionAnswer
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.WatchBoard
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** A member's own answers, as the API gives them (tests/fixtures/api, shared with the iPhone app). */
class MemberTest {
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private val json = TyrebiterApi.json

    @Test fun readsMe() {
        val m = json.decodeFromString(Me.serializer(), fixture("me.json"))
        val p = m.profile!!
        assertEquals("tia.tester@example.com", m.user?.email)
        assertTrue(p.fullName == "Tia Tester" && p.mobile == "0412345678" && p.mobileVerified && p.detailsDone)
        assertTrue(p.authenticated && p.balance == 20.0 && p.unread == 3 && p.watchCount == 3 && p.marketplace && p.termsCurrent)
        assertTrue(p.notify["outbid"]?.get("push") == true && p.notify["marketing"]?.get("email") == false && p.remindDefault == 12)
        assertTrue(m.missing.isEmpty() && m.watched.size == 3 && m.memberName?.startsWith("tia_") == true)
        assertTrue(m.config?.testMode == true && m.config?.payMode == "direct" && m.config?.bank?.payId == "pay@tyrebiter.com.au")
        assertTrue(m.config?.bank?.ready == true)
        // signed out: nobody, with every step still to do
        val nobody = json.decodeFromString(Me.serializer(), """{"user":null,"profile":null,"memberName":null,"missing":[1,2,3,4,5],"watched":[],"config":{"stripe":false}}""")
        assertTrue(nobody.user == null && nobody.missing.size == 5)
    }

    @Test fun readsTheWatchlist() {
        val w = TyrebiterApi.parseWatchlist(fixture("watchlist.json"))
        assertEquals(3, w.items.size)
        val noted = w.items.first { it.side.note != null }
        assertTrue(noted.side.note == "Ask about the tow bar" && noted.reminder == 12 && noted.side.watched)
        assertTrue(w.items.any { !it.side.remind && it.reminder == null })
        val bid = w.items.first { it.side.myMax != null }
        assertTrue(bid.side.leader == bid.side.mask && bid.bidSide().leading && bid.lot.status == "live" && (bid.lot.currentBid ?: 0.0) > 0)
        assertEquals("Toyota · Cars · Under $30,000", w.searches.first().label)
        assertEquals("cat=cars&make=Toyota&max=30000", w.searches.first().queryString)
        assertTrue(w.sellers.first().live == 1 && w.sellers.first().summary.total == 0)
    }

    @Test fun readsNotificationsBalanceAndAlerts() {
        val notices = json.decodeFromString(ListSerializer(Notice.serializer()), fixture("notifications.json"))
        assertTrue(notices.size == 3 && notices.all { it.readAt == null })
        assertEquals("/lot/10432", notices.first { it.kind == "outbid" }.link)
        val b = json.decodeFromString(Balance.serializer(), fixture("balance.json"))
        assertTrue(b.balance == 20.0 && b.authenticatedAt != null && b.entries.first().kind == "topup" && b.open == null)
        val p = b.pending.first()
        assertTrue(p.reference.startsWith("TU") && p.total == 26.0 && p.method == "bank")
        assertTrue(b.rules.minTopup == 10.0 && b.rules.fee(100.0) == 2.5 && b.rules.leastWithdrawal == 10.0)
        val s = json.decodeFromString(NotifySettings.serializer(), fixture("notify-settings.json"))
        assertTrue(s.email == "tia.tester@example.com" && s.remindDefault == 12 && s.notify["ending"]?.get("email") == false)
        val session = json.decodeFromString(SessionAnswer.serializer(), fixture("session.json"))
        assertEquals(Tokens("test-access-token", "test-refresh-token", 1_766_040_000), session.session)
        assertFalse(session.twoStep)
        val blockers = json.parseToJsonElement(fixture("delete-blockers.json")).jsonObject.getValue("blockers").jsonArray.map { it.toString() }
        assertTrue(blockers.size == 2 && blockers.any { "balance" in it })
    }

    @Test fun linksOpenInTheApp() {
        assertEquals(Route.Listing(10432), Route.fromLink("/lot/10432"))
        assertEquals(Route.Listing(10716), Route.fromLink("https://tyrebiter.com.au/lot/10716/"))
        assertEquals(Route.Results("cat=cars&make=Toyota&max=30000", "Search results"), Route.fromLink("/auctions?cat=cars&make=Toyota&max=30000"))
        assertEquals(Route.Results("", "All listings"), Route.fromLink("/auctions"))
        assertEquals(Route.Balance, Route.fromLink("/account/balance"))
        assertEquals(Route.Account, Route.fromLink("/account"))
        assertEquals(Route.Notifications, Route.fromLink("/account/notifications"))
        assertEquals(Route.Watchlists, Route.fromLink("/watchlist"))
        assertEquals(Route.SignIn, Route.fromLink("/signin"))
        assertEquals(Route.Join(1), Route.fromLink("/join"))
        // a page the app hasn't got opens on the website
        assertNull(Route.fromLink("/advertise"))
        assertNull(Route.fromLink("/lot/abc"))
        assertNull(Route.fromLink("javascript:alert(1)"))
        assertTrue(Route.Balance.home == Tab.Account && Route.Watchlists.home == Tab.Watchlists && Route.Listing(1).home == null)
        assertTrue(Route.SignIn.overlay && Route.Join(3).overlay && !Route.Balance.overlay)
    }

    @Test fun sharedMemberWords() {
        val w = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words
        assertEquals("If an account exists for tia@example.com, we've emailed a code to reset your password.", w.auth("resetSent", mapOf("email" to "tia@example.com")))
        assertTrue(w.passwordMin == 10 && w.states.first() == "QLD")
        assertEquals("Create your account.", w.join.accountTitle)
        assertEquals(listOf("buy", "sell", "both"), w.join.intents.map { it.id })
        assertEquals(listOf("Welcome", "back."), w.join.side["signin"])
        assertTrue(w.alerts.rows.first().id == "outbid" && "marketing" in w.alerts.kinds)
        assertTrue(w.remind.choices.first().hours == null && w.remind.choices.last().hours == 24)
        assertTrue(w.watch.tabs.first().id == "all" && w.balance.methods["payid"] == "PayID" && w.account.rows["mobile"]?.get("done") == "{mobile} verified")
        assertEquals("{b} and B and {c}", MemberWords.fill("{a} and {b} and {c}", mapOf("a" to "{b}", "b" to "B")))
        assertEquals("no blanks", MemberWords.fill("no blanks", emptyMap()))
        assertEquals("{open", MemberWords.fill("{open", mapOf("open" to "x")))
        assertTrue(Regex(w.emailPattern).containsMatchIn("tia@example.com") && !Regex(w.emailPattern).containsMatchIn("tia@example"))
    }

    /** The watchlist laid out as the website's watchlist page does it. */
    @Test fun watchBoard() {
        val w = TyrebiterApi.parseWatchlist(fixture("watchlist.json"))
        val board = WatchBoard(w.items, Words.instant("2026-12-18T06:00:00Z")!!)
        assertEquals(3, board.visible.size)
        val c = board.counts
        assertEquals(mapOf("all" to 3, "soon" to c["soon"], "winning" to 1, "outbid" to 0, "won" to 0, "lost" to 0), c)
        assertEquals("You're winning", board.state(w.items.first { it.side.myMax != null }).t)
        assertEquals("watch", board.state(w.items.first { it.side.myMax == null }).k)
        assertTrue(board.summary, board.summary.startsWith("3 listings, 3 still live") && board.summary.endsWith("you're winning 1."))
        val ending = board.live("all", "ending").map { WatchBoard.ends(it) }
        assertEquals(ending.sorted(), ending)
        val low = board.live("all", "low").mapNotNull { it.lot.currentBid }
        assertEquals(low.sorted(), low)
        assertEquals(w.items.first().id, board.live("all", "added").first().id)
        assertTrue(board.shown("winning").size == 1 && board.shown("won").isEmpty() && board.finished("all", "ending").isEmpty())
        // after they've all closed: nothing's live, and their results
        val later = WatchBoard(w.items, Words.instant("2027-01-30T00:00:00Z")!!)
        assertTrue(later.live("all", "ending").isEmpty() && later.finished("all", "ending").size == 3)
        assertEquals("Closing", later.state(w.items[0]).t)
        assertTrue(later.result(w.items[0]).startsWith("Closed at $"))
        // someone's bid past them (news of it), and an older copy changes nothing
        val led = w.items.first { it.side.myMax != null }
        val news = LiveState(status = "live", currentBid = 6250.0, bidCount = 5, endsAt = led.lot.endsAt, leader = "Lusa Tino", id = led.id, rev = led.lot.rev + 1)
        assertTrue(!led.closes(news) && led.now(news.copy(rev = led.lot.rev - 1)) == led && led.now(news.copy(id = 1)) == led)
        assertTrue(led.now(news).lot.currentBid == 6250.0 && led.closes(news.copy(status = "sold")) && !w.items.first { it.side.myMax == null }.let { it.closes(news.copy(id = it.id, status = "sold", rev = it.lot.rev + 1)) })
        val other = WatchBoard(w.items.map { it.now(news) }, board.now)
        assertTrue(other.counts["outbid"] == 1 && other.outbid.size == 1)
        assertNotNull(other.outbid.first().side.myMax)
    }
}
