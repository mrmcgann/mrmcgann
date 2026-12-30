package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiSaw
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ReachBanner
import au.com.tyrebiter.app.data.ReachLines
import au.com.tyrebiter.app.data.ReachTop
import au.com.tyrebiter.app.data.ReachWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant

/**
 * When the app can't reach Tyrebiter (docs/legal-basis.md section 59): the banner held to the website's rules
 * (app.json's appBanner, statusPageFor, serverNow, readHealth, appReach and troubled cases), its words, and Reach finding
 * out, with the network pretended. The iPhone app's ReachTests are the same.
 */
class ReachTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.longOrNull ?: -1
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words: ReachWords get() = shared.words.status

    @Test fun theBannerIsTheWebsites() {
        assertTrue(list("appBanner").size >= 40)
        for (c in list("appBanner")) {
            val got = ReachLines.banner(c["status"], c["notice"], Instant.ofEpochMilli(c.long("now")), words)
            val out = c.getValue("out").jsonObject
            assertEquals("$c", ReachBanner(out.str("title") ?: "", out.str("line")), got)
        }
    }

    @Test fun theRestOfTheRulesAreTheWebsites() {
        assertEquals(10, list("statusPageFor").size)
        for (c in list("statusPageFor")) assertEquals("$c", c.str("out"), ReachLines.statusPage(c.str("url") ?: ""))
        assertEquals(10, list("serverNow").size)
        for (c in list("serverNow")) assertEquals("$c", c.long("out"), ReachLines.serverNow(c.str("date"), c.str("age"), c.long("fallback")))
        assertTrue(list("readHealth").size >= 10)
        for (c in list("readHealth")) assertEquals("$c", c.str("out"), ReachLines.health(c.long("status").toInt(), c.str("body") ?: "").key)
        assertEquals(10, list("appReach").size)
        for (c in list("appReach")) {
            val saw = ApiSaw.entries.first { it.key == c.str("health") }
            assertEquals("$c", c.str("out"), ReachLines.reach(saw, c.bool("answered")).name.lowercase())
        }
        for (c in list("troubled")) assertEquals("$c", c.bool("out"), ReachLines.troubled(c.long("status").toInt()))
    }

    @Test fun theWordsAreTheWebsites() {
        val w = words
        assertEquals("We can't reach Tyrebiter right now", w.unreachable)
        assertEquals("Try again in a few minutes.", w.tryAgain)
        assertEquals("See what's happening ›", w.link)
        assertEquals("Tyrebiter may not be working properly", w.staleState)
        assertEquals(15, w.staleMinutes)
        assertEquals("Tyrebiter isn't working properly", w.pageStates["major"])
        assertEquals("Looking into it", w.postStatuses["incident"]?.first()?.label)
        assertEquals(ReachWords.Times(gap = 10, again = listOf(1.0, 2.0, 4.0, 8.0, 15.0, 30.0), timeout = 10), w.times)
        assertEquals("You're offline", w.offline)
        assertEquals("We'll carry on once you're connected again.", w.offlineLine)
        assertEquals("Load it again", w.reload)
        assertTrue("{time}" in w.from)
    }

    /** What's across the top: what's wrong, how old what's on the screen is, and what can be pressed. */
    @Test fun whatsAcrossTheTopIsTheWebsites() {
        assertEquals(12, list("appTop").size)
        for (c in list("appTop")) {
            val banner = (c["banner"] as? JsonObject)?.let { ReachBanner(it.str("title") ?: "", it.str("line")) }
            val state = when (c.str("found")) {
                "down" -> Reach.State.Down(banner!!)
                "offline" -> Reach.State.Offline
                else -> Reach.State.Fine
            }
            val got = ReachLines.top(state, (c["from"] as? JsonPrimitive)?.longOrNull, c.long("now"), shared.words.steady.old, words) { c.str("said") ?: "" }
            val out = (c["out"] as? JsonObject)?.let { o -> ReachTop(o.str("title"), o.str("line"), o.str("old"), ReachTop.Press.entries.firstOrNull { it.key == o.str("press") }) }
            assertEquals("$c", out, got)
        }
    }

    @Test fun theConfigSaysWhereTheStatusPageIs() {
        fun config(text: String) = TyrebiterApi.json.decodeFromString(AppConfig.serializer(), text)
        assertEquals("https://status.tyrebiter.com.au", config("""{"minVersion":{"android":"1.0.0"},"status":"https://status.tyrebiter.com.au"}""").statusPage)
        // none yet, and never anything but a web page of our own
        assertNull(config("""{"status":null}""").statusPage)
        assertNull(config("""{"status":"javascript:alert(1)"}""").statusPage)
        assertNull(config("""{}""").statusPage)
    }

    /** The network, pretended: /api/health, the status page's two files, and each address asked for. */
    class Net : Interceptor {
        @Volatile var health: Pair<Int, String>? = 503 to "<html>Service Unavailable</html>"
        @Volatile var status: Triple<Int, String, Map<String, String>>? = null
        @Volatile var notice: Pair<Int, String>? = null
        /** Something the API answered while it looked (a call that went through in the meantime). */
        @Volatile var during: (() -> Unit)? = null
        private val seen = mutableListOf<String>()
        val asked: List<String> get() = synchronized(seen) { seen.toList() }
        val count: Int get() = synchronized(seen) { seen.size }

        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            synchronized(seen) { seen += r.url.toString() }
            val path = r.url.encodedPath
            fun answer(code: Int, body: String, headers: Map<String, String> = emptyMap()): Response {
                val b = Response.Builder().request(r).protocol(Protocol.HTTP_1_1).code(code).message("answer").body(body.toResponseBody("application/json".toMediaType()))
                headers.forEach { (k, v) -> b.header(k, v) }
                return b.build()
            }
            return when {
                path.endsWith("/api/health") -> {
                    during?.invoke()
                    val h = health ?: throw IOException("offline")
                    answer(h.first, h.second)
                }
                path.endsWith("/status.json") -> status?.let { answer(it.first, it.second, it.third) } ?: throw IOException("no such host")
                else -> notice?.let { answer(it.first, it.second) } ?: throw IOException("no such host")
            }
        }
    }

    private val site = "https://tyrebiter.com.au"
    private val page = "https://status.tyrebiter.com.au"
    private val at = 1_797_951_600_000L // 2026-12-22T15:00:00Z
    private val incident = """{"at":"2026-12-22T14:59:00+00:00","state":"major","parts":[],"past":[],"current":[{"id":7,"kind":"incident","title":"Bidding isn't working","status":"investigating"}]}"""

    private fun reach(net: Net, statusPage: String? = page, clock: () -> Long = { at }) =
        Reach(site, statusPage, words, probe = OkHttpClient.Builder().addInterceptor(net).build(), clock = clock, lookAgain = false)

    /** Waits up to two seconds for something that happens in the background. */
    private fun until(done: () -> Boolean) {
        repeat(200) {
            if (done()) return
            Thread.sleep(10)
        }
        assertTrue(done())
    }

    @Test fun tyrebiterDownWhileTheStatusPageAnswersIsTheBannerUntilItsBack() {
        val net = Net()
        net.status = Triple(200, incident, mapOf("Date" to "Tue, 22 Dec 2026 15:00:00 GMT"))
        net.notice = 200 to "null"
        val r = reach(net)
        runBlocking { r.check() }
        assertEquals(Reach.State.Down(ReachBanner("Bidding isn't working", "Looking into it.")), r.state.value)
        assertEquals(listOf("$page/notice.json", "$page/status.json", "$site/api/health"), net.asked.sorted())
        // more trouble while it's up looks no more; an answer from the API takes it away
        r.saw(503)
        r.saw(0)
        Thread.sleep(50)
        assertEquals(3, net.count)
        r.saw(404)
        assertEquals(Reach.State.Fine, r.state.value)
    }

    @Test fun staffsNoticeAndTheServersOwnTime() {
        val net = Net()
        // the page last written a minute ago by its server's clock, though the phone's is a year out
        net.status = Triple(200, """{"at":"2026-12-22T14:59:00+00:00","state":"ok","current":[]}""", mapOf("Date" to "Tue, 22 Dec 2026 15:00:00 GMT", "Age" to "12"))
        val r = reach(net) { 1_830_000_000_000L }
        runBlocking { r.check() }
        assertEquals(Reach.State.Down(ReachBanner("We can't reach Tyrebiter right now", "Try again in a few minutes.")), r.state.value)
        // without the server's time, the phone's: a year since it was written
        net.status = Triple(200, """{"at":"2026-12-22T14:59:00+00:00","state":"ok","current":[]}""", emptyMap())
        runBlocking { r.check() }
        assertEquals(Reach.State.Down(ReachBanner("Tyrebiter may not be working properly", "Try again in a few minutes.")), r.state.value)
        // staff's notice first
        net.notice = 200 to """{"title":"Tyrebiter is down for maintenance","body":"Back at 2 pm.","at":null}"""
        runBlocking { r.check() }
        assertEquals(Reach.State.Down(ReachBanner("Tyrebiter is down for maintenance", null)), r.state.value)
    }

    @Test fun theApiAnsweringIsFineAndNothingAnsweringIsOffline() {
        val net = Net()
        net.status = Triple(200, incident, emptyMap())
        // a check failing, or the clock stopped: the API still answers, so the app works
        for (body in listOf("""{"ok":true}""", """{"ok":false,"reason":"check"}""", """{"ok":false,"reason":"clock"}""")) {
            net.health = (if (body.contains("true")) 200 else 503) to body
            val r = reach(net)
            runBlocking { r.check() }
            assertEquals(body, Reach.State.Fine, r.state.value)
        }
        // the database down is as bad as no answer
        net.health = 503 to """{"ok":false,"reason":"database"}"""
        val r = reach(net)
        runBlocking { r.check() }
        assertEquals("Bidding isn't working", (r.state.value as? Reach.State.Down)?.banner?.title)
        // nothing answering: the device is offline
        net.health = null
        net.status = null
        val off = reach(net)
        runBlocking { off.check() }
        assertEquals(Reach.State.Offline, off.state.value)
        // the status page not set up (it answers, but not with the page): offline too
        net.status = Triple(404, "Not found", emptyMap())
        runBlocking { off.check() }
        assertEquals(Reach.State.Offline, off.state.value)
        // no status page known at all
        val none = reach(net, statusPage = null)
        runBlocking { none.check() }
        assertEquals(Reach.State.Offline, none.state.value)
    }

    @Test fun anAnswerWhileItLooksMeansItsBack() {
        val net = Net()
        net.status = Triple(200, incident, emptyMap())
        val r = reach(net)
        net.during = { r.saw(200) }
        runBlocking { r.check() }
        assertEquals(Reach.State.Fine, r.state.value)
    }

    @Test fun callsThatFailStartACheckNoMoreThanOnceInAWhile() {
        val net = Net()
        net.health = 200 to """{"ok":true}"""
        var now = at
        val r = reach(net) { synchronized(this) { now } }
        fun api(answer: Int) = TyrebiterApi(site, OkHttpClient.Builder().addInterceptor(r.interceptor).addInterceptor(FakeApi { answer to "" }).build(), Auth(MemoryTokenStore()))
        runBlocking { runCatching { api(503).home() } }
        until { net.count == 3 }
        assertEquals(Reach.State.Fine, r.state.value)
        // within 10 seconds: no look
        synchronized(this) { now = at + 9_000 }
        runBlocking { runCatching { api(503).home() } }
        Thread.sleep(100)
        assertEquals(3, net.count)
        // after them, a call that couldn't connect looks again
        synchronized(this) { now = at + 11_000 }
        runBlocking { runCatching { api(-1).home() } }
        until { net.count == 6 }
        // and answers never look
        synchronized(this) { now = at + 120_000 }
        runBlocking { runCatching { api(404).home() } }
        Thread.sleep(100)
        assertEquals(6, net.count)
    }

    /** A call that ran out of time is cancelled by OkHttp itself, and still says that nothing answered; one the app gave up on doesn't. */
    @Test fun aCallThatRanOutOfTimeSaysSo() {
        val net = Net()
        net.status = Triple(200, incident, emptyMap())
        val r = reach(net)
        val stuck = Interceptor { chain ->
            while (!chain.call().isCanceled()) Thread.sleep(5)
            throw IOException("Canceled")
        }
        fun client() = OkHttpClient.Builder().addInterceptor(r.interceptor).addInterceptor(stuck).build()
        val given = client().newCall(okhttp3.Request.Builder().url("$site/api/home").build())
        Thread { Thread.sleep(50); given.cancel() }.start()
        assertTrue(runCatching { given.execute() }.isFailure)
        Thread.sleep(50)
        assertEquals(0, net.count)
        val late = client().newCall(okhttp3.Request.Builder().url("$site/api/home").build())
        late.timeout().timeout(120, java.util.concurrent.TimeUnit.MILLISECONDS)
        assertTrue(runCatching { late.execute() }.isFailure)
        until { r.state.value is Reach.State.Down }
    }

    /** While it can't be reached it's looked at again, a little later each time, until it answers. */
    @Test fun itLooksAgainUntilItsBack() {
        val net = Net()
        net.health = null
        val soon = words.copy(times = words.times.copy(again = listOf(0.02, 0.04)))
        val r = Reach(site, page, soon, probe = OkHttpClient.Builder().addInterceptor(net).build(), clock = { at }, random = { 0.5 })
        runBlocking { r.check() }
        assertEquals(Reach.State.Offline, r.state.value)
        until { net.count >= 12 } // four looks, three questions each
        net.health = 200 to """{"ok":true}"""
        until { r.state.value == Reach.State.Fine }
        // and then it stops
        Thread.sleep(100)
        val asked = net.count
        Thread.sleep(200)
        assertEquals(asked, net.count)
    }

    /** Tyrebiter's own database away: what it has by heart still comes, so an answer isn't taken for everything being back
     *  until it says so; and a last good copy never is. */
    @Test fun whatItHasByHeartDoesntMeanItsBack() {
        val net = Net()
        net.health = 503 to """{"ok":false,"reason":"database"}"""
        net.status = Triple(200, incident, emptyMap())
        val r = reach(net)
        runBlocking { r.check() }
        assertTrue(r.state.value is Reach.State.Down)
        r.saw(200)
        until { net.count == 6 }
        Thread.sleep(50)
        assertTrue(r.state.value is Reach.State.Down)
        // (a copy, or what the edge kept, says nothing new)
        r.saw(200, old = true)
        Thread.sleep(50)
        assertEquals(6, net.count)
        net.health = 200 to """{"ok":true}"""
        r.saw(200)
        until { net.count == 9 && r.state.value == Reach.State.Fine }
        // all's well, and an old copy comes: it's asked how things are (once in a while)
        val later = reach(net) { at + 60_000 }
        later.saw(200, old = true)
        until { net.count == 12 }
    }

    /** The device's own word: back when it was away is looked at straight away, and so is gone when it wasn't. */
    @Test fun theDevicesOwnWordIsLookedAt() {
        val net = Net()
        net.health = 200 to """{"ok":true}"""
        val r = reach(net)
        r.network(true)
        Thread.sleep(50)
        assertEquals(0, net.count)
        net.health = null
        r.network(false)
        until { r.state.value == Reach.State.Offline }
        net.health = 200 to """{"ok":true}"""
        r.network(true)
        until { r.state.value == Reach.State.Fine }
    }
}
