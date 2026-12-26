package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AdAim
import au.com.tyrebiter.app.data.AdAudience
import au.com.tyrebiter.app.data.AdBanner
import au.com.tyrebiter.app.data.AdContext
import au.com.tyrebiter.app.data.AdLines
import au.com.tyrebiter.app.data.AdWords
import au.com.tyrebiter.app.data.AdsData
import au.com.tyrebiter.app.data.FeedAdSlot
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.adClick
import au.com.tyrebiter.app.data.adSeen
import au.com.tyrebiter.app.data.ads
import au.com.tyrebiter.app.data.adsMine
import au.com.tyrebiter.app.data.reportAd
import au.com.tyrebiter.app.ui.AdSpots
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant

/**
 * Ads in the apps (migration 121; register section 69): what a spot shows, where the ads go among results, why one's
 * there, the size a spot shows, what a page is about and a view's body, held to the website's answers (app.json's adFor,
 * feedAdSlots, adWhy, boxFor, searchContext, listingContext and adSeenBody cases); the words, and the API's own answer
 * (tests/fixtures/api/ads.json); and the calls, with the network pretended. The iPhone app's AdsTests are the same.
 */
class AdsTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.contentOrNull
    private fun JsonElement?.num() = (this as? JsonPrimitive)?.takeIf { it !is JsonNull && !it.isString }?.doubleOrNull
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words: AdWords get() = shared.words.ads
    private fun context(e: JsonElement?): AdContext {
        val o = e as? JsonObject ?: return AdContext()
        return AdContext(o["cat"].str(), o["state"].str(), o["min"].num(), o["max"].num(), o["pc"].str())
    }
    /** A member's own audience as a case gives it (none: nobody's). */
    private fun mine(e: JsonElement?): AdAudience? = if (e == null || e is JsonNull) null else AdAudience.from(e)
    /** Number(v), as JavaScript reads a price that may be a string. */
    private fun js(e: JsonElement?): Double? = when {
        e == null || e is JsonNull -> null
        e is JsonPrimitive && e.isString -> e.content.trim().toDoubleOrNull()
        else -> e.num()
    }

    @Test fun whatASpotShowsIsTheWebsites() {
        val lists = cases.getValue("adLists").jsonObject
        val banners = lists.getValue("banners").jsonArray.map { l -> l.jsonArray.mapNotNull { AdBanner.from(it) } }
        val spots = lists.getValue("settings").jsonArray.map { it.jsonObject.getValue("spots").jsonObject }
        assertTrue(list("adFor").size >= 900)
        for (c in list("adFor")) {
            val data = AdsData(spots[c["set"].num()!!.toInt()], banners[c["list"].num()!!.toInt()])
            val now = c["now"].num()?.let { Instant.ofEpochMilli(it.toLong()) }
            val got = AdLines.pick(c["spot"].str() ?: "", data, words, now, c["n"].num()!!.toInt(), context(c["ctx"]), mine(c["mine"]))
            assertEquals("$c", c["out"].num()?.toLong(), got?.id)
        }
    }

    /** A business's Deal Booster (migration 149): shown only to its audience, and why it's theirs, held to the website's. */
    @Test fun aDealBoostersAudienceIsTheWebsites() {
        val lists = cases.getValue("adLists").jsonObject.getValue("banners").jsonArray
        assertEquals(3, lists.size)
        val boost = lists[2].jsonArray.mapNotNull { AdBanner.from(it) }
        val first = boost.first { it.id == 41L }
        assertEquals(AdAim(who = true, pcs = listOf("4350", "4352")), first.aim)
        assertEquals(41L, first.campaign)
        assertTrue(list("adChosen").size >= 40)
        for (c in list("adChosen")) {
            val b = boost.first { it.id == c["id"].num()!!.toLong() }
            assertEquals("$c", c["out"].str(), AdLines.chosen(b, context(c["ctx"]), mine(c["mine"])))
        }
        // a member's own audience as /api/ads/mine gives it: anything else is none
        assertEquals(AdAudience(true, listOf(41L), listOf(42L)), AdAudience.parse("""{"on":true,"place":[41,"x",-1,2.5],"looked":[42]}"""))
        assertEquals(AdAudience(), AdAudience.parse("""{"on":"true"}"""))
    }

    @Test fun theRestOfTheRulesAreTheWebsites() {
        assertTrue(list("feedAdSlots").size >= 80)
        for (c in list("feedAdSlots")) {
            val want = (c["out"] as JsonArray).map { val o = it.jsonObject; FeedAdSlot(o["after"].num()!!.toInt(), o["spot"].str()!!, o["n"].num()!!.toInt()) }
            assertEquals("$c", want, AdLines.feedSlots(c["count"].num()!!.toInt(), c["cols"].num()!!.toInt()))
        }
        assertEquals(60, list("adWhy").size)
        for (c in list("adWhy")) {
            val b = c.getValue("b").jsonObject
            assertEquals("$c", c["out"].str(), AdLines.why(b["kind"].str() ?: "", b["buy"].str(), AdAim.from(b["aim"]), words, c["chosen"].str()))
        }
        for (c in list("boxFor")) assertEquals("$c", c["out"].str(), AdLines.box(c["spot"].str() ?: "", c["width"].num()!!, words))
        for (c in list("searchContext")) {
            val f = c.getValue("f").jsonObject.mapValues { it.value.str() ?: "" }
            assertEquals("$c", context(c["out"]), AdLines.searchContext(f))
        }
        for (c in list("listingContext")) {
            val l = c.getValue("l").jsonObject
            assertEquals("$c", context(c["out"]), AdLines.listingContext(l["category"].str(), l["state"].str(), js(l["current_bid"]), js(l["start_price"])))
        }
        for (c in list("adSeenBody")) {
            val ctx = c["ctx"].takeIf { it != null && it !is JsonNull }?.let { context(it) }
            assertEquals("$c", c["out"], AdLines.seenBody(c["id"].num()!!.toLong(), c["spot"].str()!!, c["size"].str(), ctx))
        }
    }

    @Test fun theWordsAreTheWebsites() {
        val w = words
        assertEquals("Advertisement", w.label["paid"])
        assertEquals("From Tyrebiter", w.label["ours"])
        assertEquals("About this ad", w["title"])
        assertEquals("Report this ad", w["report"])
        assertTrue(w["aimed"].contains("{what}"))
        assertEquals(listOf("misleading", "offensive", "age", "other"), w.reasons.map { it.key })
        assertEquals(500, w.noteMax)
        assertEquals(AdWords.Size(702, 367), w.sizes["702x367"])
        assertEquals("200x200", w.native.logo)
        assertEquals(listOf("200x200"), w.also["native"])
        assertEquals(listOf("300x250", "728x90"), w.boxes["search"]?.map { it.size })
        assertEquals(true, w.defaults.spots["native"])
        assertEquals("Queensland", w.names.states["QLD"])
        // migration 149: why a Deal Booster is theirs, what advertisers never learn, and the switch on Recently viewed
        assertTrue(w["looked"].contains("looked at the business's listings") && w["never"].contains("never learn who you are") && w["personalLink"].isNotEmpty())
        assertEquals("Show me ads based on what I look at", w.switch["title"])
        assertTrue(!w.switch["off"].isNullOrEmpty())
    }

    @Test fun theApisOwnAnswerReads() {
        val ads = AdsData.parse(File("../../tests/fixtures/api/ads.json").readText())
        assertEquals(4, ads.banners.size)
        assertTrue(ads.on("native", words) && ads.on("search", words))
        val native = ads.banners.first { it.native != null }
        assertEquals("Tow it home for Christmas", native.native?.headline)
        assertTrue(native.urls["702x367"]!!.startsWith("https://"))
        assertEquals(AdAim(listOf("cars"), emptyList(), null, null), native.aim)
        assertEquals(96.25, native.weight!!, 0.0)
        val now = Words.instant("2026-12-23T12:00:00+10:00")!!
        val cars = AdLines.searchContext(mapOf("cat" to "cars", "state" to "QLD", "max" to "40000"))
        assertEquals(33L, AdLines.pick("native", ads, words, now, 0, cars)?.id)
        assertEquals(32L, AdLines.pick("search", ads, words, now, 0, cars)?.id)
        // a page about boats: Coast Utes' campaign isn't aimed at it, so ours shows
        assertEquals(31L, AdLines.pick("search", ads, words, now, 0, AdContext(cat = "boats"))?.id)
        assertEquals(34L, AdLines.pick("watch", ads, words, now, 0, AdContext.NONE)?.id)
        assertEquals("A business chose to show it on searches and listings for Cars in Queensland or New South Wales, priced \$15,000 to \$60,000.", AdLines.why(ads.banners[1], words))
        // a list the app can't read in places still gives what it can
        val odd = AdsData.parse("""{"settings":null,"banners":[{"id":1,"kind":"ours","spots":["home"]},{"nope":true}]}""")
        assertEquals(listOf(1L), odd.banners.map { it.id })
        assertTrue(odd.on("home", words) && odd.spots.isEmpty())
    }

    /** The network, pretended: each request kept, the saved answer for /api/ads, and where a tap goes. */
    class Net(private val down: Boolean = false) : Interceptor {
        val asked = mutableListOf<Pair<String, String>>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            if (down) throw IOException("offline")
            val body = r.body?.let { b -> Buffer().also { b.writeTo(it) }.readUtf8() } ?: ""
            synchronized(asked) { asked += r.url.encodedPath to body }
            val text = when (r.url.encodedPath) {
                "/api/ads" -> File("../../tests/fixtures/api/ads.json").readText()
                "/api/ads/click" -> """{"go":"https://tyrebiter.com.au/sell"}"""
                "/api/ads/report" -> """{"ok":true}"""
                else -> ""
            }
            return Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(if (text.isEmpty()) 204 else 200).message("answer")
                .body(text.toResponseBody("application/json".toMediaType())).build()
        }
    }

    @Test fun theCallsAreTheWebsites() = runBlocking {
        val net = Net()
        val api = TyrebiterApi("https://tyrebiter.com.au", OkHttpClient.Builder().addInterceptor(net).build())
        assertEquals(4, api.ads().banners.size)
        val body = AdLines.seenBody(31, "home", "300x250", AdContext.NONE, "android")
        api.adSeen(body)
        assertEquals("https://tyrebiter.com.au/sell", api.adClick(body))
        api.reportAd(31, "home", "age", "  ")
        assertEquals(listOf("/api/ads", "/api/ads/seen", "/api/ads/click", "/api/ads/report"), net.asked.map { it.first })
        assertEquals(TyrebiterApi.json.parseToJsonElement("""{"id":31,"s":"home","z":"300x250","app":"android"}"""), TyrebiterApi.json.parseToJsonElement(net.asked[1].second))
        assertEquals(TyrebiterApi.json.parseToJsonElement("""{"id":31,"s":"home","reason":"age","app":"android"}"""), TyrebiterApi.json.parseToJsonElement(net.asked[3].second))
        // offline, or an ad that's gone: nowhere to go
        val down = TyrebiterApi("https://tyrebiter.com.au", OkHttpClient.Builder().addInterceptor(Net(down = true)).build())
        assertNull(down.adClick(body))
        // the app's spots: a tap on our own page opens it in the app, by its path and query
        val spots = AdSpots(api, "https://tyrebiter.com.au")
        spots.load(Instant.parse("2026-12-23T02:00:00Z"))
        assertEquals(4, spots.data?.banners?.size)
        assertEquals("https://tyrebiter.com.au/sell", spots.target(body))
        // no ad with an audience: the member's own isn't asked for
        spots.loadMine(signedIn = true)
        assertTrue(net.asked.none { it.first == "/api/ads/mine" })
    }

    /** A member's own audience (migration 149): asked as the member, once there's an ad for one, and gone once they're signed out. */
    @Test fun theMembersOwnAudienceIsAskedAsThem() = runBlocking {
        val boost = cases.getValue("adLists").jsonObject.getValue("banners").jsonArray[2].toString()
        val fake = FakeApi { r ->
            when {
                r.path == "/api/ads" -> 200 to """{"settings":{"spots":{}},"banners":$boost}"""
                r.path == "/api/ads/mine" && r.token == "a1" -> 200 to """{"on":true,"place":[41],"looked":[]}"""
                else -> 401 to """{"error":"Log in"}"""
            }
        }
        val api = fake.api(MemoryTokenStore(Tokens("a1", "r1")))
        assertEquals(AdAudience(true, listOf(41L), emptyList()), api.adsMine())
        val spots = AdSpots(api, "https://tyrebiter.com.au")
        spots.load(Instant.parse("2026-12-23T02:00:00Z"))
        spots.loadMine(signedIn = true)
        spots.loadMine(signedIn = true)
        assertEquals(listOf(41L), spots.mine?.place)
        // asked once, unless it's asked again (the switch changed)
        assertEquals(2, fake.requests.count { it.path == "/api/ads/mine" })
        spots.loadMine(signedIn = true, again = true)
        assertEquals(3, fake.requests.count { it.path == "/api/ads/mine" })
        spots.loadMine(signedIn = false)
        assertNull(spots.mine)
    }

    @Test fun aTapOnOurOwnPageOpensInTheApp() {
        val site = "https://tyrebiter.com.au"
        assertEquals("/sell", AdSpots.ours("https://tyrebiter.com.au/sell", site))
        assertEquals("/auctions?cat=cars&q=ford%20ranger", AdSpots.ours("https://TYREBITER.com.au/auctions?cat=cars&q=ford%20ranger", site))
        assertEquals("/", AdSpots.ours("https://tyrebiter.com.au", site))
        // anyone else's page, or not https: the phone's browser
        assertNull(AdSpots.ours("https://www.coastutes.example/range?utm_source=tyrebiter", site))
        assertNull(AdSpots.ours("http://tyrebiter.com.au/sell", site))
        assertNull(AdSpots.ours("https://tyrebiter.com.au.example/sell", site))
        assertNull(AdSpots.ours("not a link", site))
    }
}
