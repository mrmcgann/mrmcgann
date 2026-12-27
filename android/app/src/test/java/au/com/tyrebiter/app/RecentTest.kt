package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.RecentlyViewed
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.adsPersonal
import au.com.tyrebiter.app.data.clearRecentlyViewed
import au.com.tyrebiter.app.data.recentlyViewed
import au.com.tyrebiter.app.data.rememberViewed
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Recently viewed (migration 122), the way the reference site keeps them: the API's answer as it's saved, the words the website
 * has, the calls, the website's link, and a look counted as the member (a pass that's run out refreshed first), so it's
 * kept for them. The iPhone app's tests are the same.
 */
class RecentTest {
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()

    @Test fun theApisAnswerReadsAsCardsNewestFirst() {
        val kept = TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), fixture("recently-viewed.json"))
        assertTrue(kept.remember)
        assertEquals(50, kept.max)
        assertEquals(90, kept.days)
        assertEquals(listOf("2009 Toyota Corolla Ascent", "2016 Jayco Starcraft Pop-top", "2019 Quintrex 420 Hornet"), kept.items.map { it.title })
        // an answer with nothing kept, or that says little, still reads
        val off = TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), """{"remember":false,"items":[]}""")
        assertFalse(off.remember)
        assertEquals(50, off.max)
        assertTrue(off.items.isEmpty())
    }

    @Test fun theWordsAreTheWebsites() {
        val w = shared.words.recent
        assertEquals(listOf(50, 90, 4), listOf(w.limits.max, w.limits.days, w.limits.home))
        assertEquals("Recently viewed", w.word("title"))
        assertEquals("Look again", w.lookAgain["title"])
        assertEquals("Remember the listings I look at", w.word("remember"))
        assertEquals("We keep the last 50 you looked at, for 90 days.", w.keepLine(50, 90))
        assertEquals("1 listing", w.countLine(1))
        assertEquals("12 listings", w.countLine(12))
        assertTrue(w.word("offAsk").contains("can't undo") && w.word("clearAsk").contains("can't undo"))
    }

    @Test fun theCallsAndTheWebsitesLink() = runBlocking {
        val answer = """{"remember":true,"max":50,"days":90,"items":[]}"""
        val fake = FakeApi { r -> if (r.token == "a1") 200 to answer else 401 to """{"error":"Log in to see the listings you've looked at."}""" }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        api.recentlyViewed()
        api.recentlyViewed(open = true, limit = 4)
        api.clearRecentlyViewed()
        api.rememberViewed(false)
        // migration 149: the switch for ads based on what they look at
        val read = api.adsPersonal(false)
        assertEquals(listOf("/api/recently-viewed", "/api/recently-viewed?open=1&limit=4", "/api/recently-viewed", "/api/recently-viewed", "/api/recently-viewed"), fake.requests.map { it.path })
        assertEquals("POST" to "clear", fake.requests[2].method to fake.requests[2].str("op"))
        assertEquals("remember" to "false", fake.requests[3].str("op") to fake.requests[3].str("on"))
        assertEquals("ads" to "false", fake.requests[4].str("op") to fake.requests[4].str("on"))
        assertTrue(read.ads)
        assertFalse(TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), """{"remember":true,"ads":false,"items":[]}""").ads)
        assertEquals(Route.RecentlyViewed, Route.fromLink("/account/recently-viewed"))
        assertEquals(Tab.Account, Route.RecentlyViewed.home)
        assertEquals(Route.RecentlyViewed, Route.from(Route.RecentlyViewed.key))
    }

    @Test fun aLookIsCountedAsTheMemberWithAFreshPass() = runBlocking {
        val session = """{"session":{"access_token":"a2","refresh_token":"r2","expires_at":1766043600}}"""
        val fake = FakeApi { r -> if (r.path == "/api/auth/refresh") 200 to session else 204 to "" }
        val now = 1_766_040_000L
        // a pass with an hour to go: sent as it is
        fake.api(MemoryTokenStore(Tokens("a1", "r1", 1_766_043_600))).countView(10432, now)
        // one that's run out: refreshed first, then sent with the new one
        val stale = fake.api(MemoryTokenStore(Tokens("a1", "r1", 1_766_039_990)))
        stale.countView(10432, now)
        // nobody logged in: counted all the same, as nobody
        fake.api().countView(10432, now)
        assertEquals(listOf("/api/lots/10432/view", "/api/auth/refresh", "/api/lots/10432/view", "/api/lots/10432/view"), fake.requests.map { it.path })
        assertEquals(listOf("a1", null, "a2", null), fake.requests.map { it.token })
        assertEquals("a2", stale.auth.tokens?.access)
    }
}
