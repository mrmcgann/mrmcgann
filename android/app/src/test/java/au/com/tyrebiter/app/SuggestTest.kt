package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.RecentlyViewed
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Suggestions
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.suggestEmails
import au.com.tyrebiter.app.data.suggestListings
import au.com.tyrebiter.app.data.suggestions
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Listings you might like (migration 134), the way the reference site's home page has "Recommended for You": the API's answer as
 * it's saved, the words the website has, the calls, and the switch on Recently viewed. The iPhone app's tests are the same.
 */
class SuggestTest {
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()

    @Test fun theApisAnswerReadsAsCardsTheMostAlikeFirst() {
        val found = TyrebiterApi.json.decodeFromString(Suggestions.serializer(), fixture("suggestions.json"))
        assertTrue(found.on)
        assertEquals(listOf("2006 Holden Commodore VE Omega", "2012 Mazda2 Neo", "2015 Hyundai i30 Active", "2017 Ford Ranger XLT 3.2"), found.items.map { it.title })
        // off, or saying little, still reads
        val off = TyrebiterApi.json.decodeFromString(Suggestions.serializer(), """{"on":false,"items":[]}""")
        assertFalse(off.on)
        assertTrue(off.items.isEmpty())
        assertTrue(TyrebiterApi.json.decodeFromString(Suggestions.serializer(), "{}").on)
        // Recently viewed carries the switch
        assertTrue(TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), fixture("recently-viewed.json")).suggest)
        assertFalse(TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), """{"remember":true,"suggest":false,"items":[]}""").suggest)
        // and whether they come by email each week (migration 135): off until they turn it on
        assertFalse(TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), fixture("recently-viewed.json")).suggestEmail)
        assertTrue(TyrebiterApi.json.decodeFromString(RecentlyViewed.serializer(), """{"remember":true,"suggest_email":true,"items":[]}""").suggestEmail)
    }

    @Test fun theWordsAreTheWebsites() {
        val w = shared.words.suggest
        assertEquals(listOf(8, 8, 24, 12), listOf(w.limits.home, w.limits.similar, w.limits.max, w.limits.seeds))
        assertEquals("Listings you might like", w.row["title"])
        assertEquals("About these", w.row["about"])
        assertTrue(w.row["lede"].orEmpty().contains("saved searches"))
        assertEquals("Suggest listings I might like", w.toggle["title"])
        assertTrue(w.toggle["hint"].orEmpty().contains("nobody can pay to be in them"))
        assertTrue(w.toggle["off"].orEmpty().isNotEmpty())
        assertEquals("Email me new ones each week", w.toggle["email"])
        assertTrue(w.toggle["emailHint"].orEmpty().contains("Saturday"))
        // by email they're off until chosen, as the newsletter is (the alert settings' row, email only)
        assertFalse(MemberWords.alertOn(null, "suggestions", "email", true))
        assertTrue(MemberWords.alertOn(mapOf("suggestions" to mapOf("email" to true)), "suggestions", "email", true))
        assertTrue("suggestions" in shared.words.alerts.emailOnly)
    }

    @Test fun theCalls() = runBlocking {
        val answer = """{"on":true,"items":[]}"""
        val kept = """{"remember":true,"suggest":false,"max":50,"days":90,"items":[]}"""
        val fake = FakeApi { r ->
            when {
                r.token != "a1" -> 401 to """{"error":"Log in to see listings you might like."}"""
                r.path.startsWith("/api/suggestions") -> 200 to answer
                else -> 200 to kept
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        assertTrue(api.suggestions().on)
        api.suggestions(4)
        assertFalse(api.suggestListings(false).suggest)
        api.suggestEmails(true)
        assertEquals(listOf("/api/suggestions?limit=8", "/api/suggestions?limit=4", "/api/recently-viewed", "/api/recently-viewed"), fake.requests.map { it.path })
        assertEquals("GET", fake.requests[0].method)
        assertEquals(Triple("POST", "suggest", "false"), Triple(fake.requests[2].method, fake.requests[2].str("op"), fake.requests[2].str("on")))
        assertEquals(Triple("POST", "suggest-email", "true"), Triple(fake.requests[3].method, fake.requests[3].str("op"), fake.requests[3].str("on")))
    }
}
