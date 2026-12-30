package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Ask
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.Copies
import au.com.tyrebiter.app.data.Heard
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Steady
import au.com.tyrebiter.app.data.SteadyCalls
import au.com.tyrebiter.app.data.SteadyRules
import au.com.tyrebiter.app.data.SteadyWords
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.net.UnknownHostException

/**
 * Keeping on when an answer doesn't come (build 24): the rules held to the website's (app.json's noAnswer, waitBefore,
 * pressSaid, oldBy and steadyFrom cases), and the calls asked again, given the last good copy, and a press sent again under the
 * same name, with the network pretended. The iPhone app's SteadyTests are the same.
 */
class SteadyTest {
    @get:Rule val folder = TemporaryFolder()

    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull
    private fun JsonObject.long(k: String) = (this[k] as? JsonPrimitive)?.longOrNull
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonObject.said(): JsonElement? = this["said"].takeIf { it !is JsonNull }
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words: SteadyWords get() = shared.words.steady

    // ---- the rules

    @Test fun theRulesAreTheWebsites() {
        assertTrue(list("noAnswer").size >= 25)
        for (c in list("noAnswer")) {
            val status = c.long("status")!!.toInt()
            val out = c.getValue("out").jsonObject
            assertEquals("$c", out.bool("noAnswer"), SteadyRules.noAnswer(status, c.said()))
            assertEquals("$c", out.bool("saysNothing"), SteadyRules.saysNothing(status, c.said()))
            assertEquals("$c", out.bool("pressAgain"), SteadyRules.pressAgain(status, c.said()))
        }
        assertEquals(80, list("waitBefore").size)
        for (c in list("waitBefore")) {
            val got = SteadyRules.wait(if (c.str("kind") == "app") words.reads else words.presses, c.long("tries")!!.toInt(), c.num("random")!!, c.str("retryAfter"))
            assertEquals("$c", c.num("out"), got)
        }
        assertEquals(12, list("pressSaid").size)
        for (c in list("pressSaid")) {
            val heard = c.getValue("heard").jsonArray.map { h -> Heard(h.jsonObject.long("status")!!.toInt(), h.jsonObject.said()) }
            assertEquals("$c", c.str("out"), SteadyRules.pressSaid(heard, words.unsure))
        }
        for (c in list("oldBy")) assertEquals("$c", c.long("out"), SteadyRules.oldBy(c.str("oldCopy"), c.str("age")))
        assertEquals(6, list("steadyFrom").size)
        for (c in list("steadyFrom")) assertEquals("$c", c.str("out"), SteadyRules.fromLine(c.long("at"), c.long("now")!!, words.old, shared.words.status.from) { c.str("said")!! })
    }

    @Test fun theWordsAreTheWebsites() {
        assertEquals("Idempotency-Key", words.header)
        assertEquals(listOf(1.0, 2.0), words.reads)
        assertEquals(listOf(0.5, 1.0, 2.0, 4.0), words.presses)
        assertTrue(words.unsure.isNotEmpty() && words.bidIn.isNotEmpty() && words.bidOut.isNotEmpty() && words.topUp.isNotEmpty())
        assertEquals("You're offline", shared.words.status.offline)
    }

    // ---- the network, pretended

    private sealed interface Back {
        class Says(val status: Int, val body: String, val headers: Map<String, String> = emptyMap()) : Back
        data object Nothing : Back
        class Stuck(val after: Double) : Back
        data object NoNetwork : Back
    }

    /** What comes back, one after another (the last over and over), each with how long it took; what was asked, and for how long. */
    private class Net(vararg backs: Back) : Interceptor {
        private var backs = backs.toMutableList()
        val asked = mutableListOf<Request>()
        val seconds = mutableListOf<Double?>()
        val pauses = mutableListOf<Double>()
        var now = AT
        val client: OkHttpClient = OkHttpClient.Builder().addInterceptor(this).build()

        fun then(vararg next: Back) { backs = next.toMutableList() }
        fun pass(by: Double) { now += (by * 1000).toLong() }
        val names: List<String?> get() = asked.map { it.header("Idempotency-Key") }

        override fun intercept(chain: Interceptor.Chain): Response {
            asked += chain.request()
            val limit = chain.call().timeout().timeoutNanos().takeIf { it > 0 }?.let { it / 1e9 }
            seconds += limit
            return when (val back = if (backs.size > 1) backs.removeAt(0) else backs[0]) {
                is Back.Says -> {
                    val b = Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(back.status).message("answer")
                        .header("Cache-Control", "public, max-age=0") // (as the API marks what anyone can see)
                        .body(back.body.toResponseBody("application/json".toMediaType()))
                    back.headers.forEach { (k, v) -> b.header(k, v) }
                    b.build()
                }
                Back.Nothing -> throw IOException("connection reset")
                Back.NoNetwork -> throw UnknownHostException("tyrebiter.com.au")
                is Back.Stuck -> {
                    pass(minOf(back.after, limit ?: 20.0))
                    throw IOException("timeout")
                }
            }
        }
    }

    /** The calls with the waits taken off the clock, half way between the least and the most. */
    private inner class Rig(val net: Net, away: Boolean = false) {
        val steady = Steady(words, { net.now }, { 0.5 }) { net.pauses += it; net.pass(it) }
        val copies = Copies(folder.newFolder())
        val calls = SteadyCalls({ net.client }, steady, copies) { away }

        fun send(ask: Ask) = runBlocking { calls.send(ask) }
        fun fails(ask: Ask) { assertThrows(IOException::class.java) { send(ask) } }
    }

    private fun get(path: String, token: String? = null, once: Boolean = false, beside: Boolean = false) =
        Ask(Request.Builder().url(SITE + path).apply { if (token != null) header("Authorization", "Bearer $token") }.build(), once = once, beside = beside)

    private fun press(path: String, body: String = """{"a":1}""", within: Double? = null) =
        Ask(Request.Builder().url(SITE + path).header("Authorization", "Bearer t").post(body.toRequestBody("application/json".toMediaType())).build(), press = "POST $path $body", within = within)

    private val busy = """{"error":"Tyrebiter is very busy right now. Try again in a moment.","code":"busy"}"""

    // ---- what a screen shows

    @Test fun whatAScreenShowsIsAskedForAgainAndThenItSays() {
        // one that didn't come, one that was too busy, then it's there
        val net = Net(Back.Nothing, Back.Says(503, busy, mapOf("Retry-After" to "2")), Back.Says(200, "{}"))
        assertEquals(200, Rig(net).send(get("/api/me", "t")).status)
        assertEquals(3, net.asked.size)
        assertEquals(listOf(1.0, 2.0), net.pauses)
        assertEquals(listOf(null, null, null), net.names)
        assertEquals(listOf(null, null, null), net.seconds)
        // never: three tries, then what happened is the screen's to say
        val gone = Net(Back.Nothing)
        Rig(gone).fails(get("/api/me", "t"))
        assertEquals(3, gone.asked.size)
        // our own words when there are some
        val full = Net(Back.Says(503, busy))
        val said = Rig(full).send(get("/api/home"))
        assertEquals(503, said.status)
        assertEquals(busy, said.text)
        assertEquals(3, full.asked.size)
        // stuck: no third 20 seconds
        val stuck = Net(Back.Stuck(60.0))
        Rig(stuck).fails(get("/api/me", "t"))
        assertEquals(1, stuck.asked.size)
    }

    @Test fun aRefusalIsNeverAskedForAgain() {
        for (status in listOf(400, 401, 403, 404, 409, 410, 422)) {
            val net = Net(Back.Says(status, """{"error":"No."}"""))
            assertEquals(status, Rig(net).send(get("/api/lots/9")).status)
            assertEquals(1, net.asked.size)
        }
        // nor is a live price: the next look at it is a moment away
        val net = Net(Back.Nothing)
        Rig(net).fails(get("/api/lots/9/live", once = true))
        assertEquals(1, net.asked.size)
    }

    @Test fun theLastGoodCopyIsGivenWithWhenItsFrom() {
        val net = Net(Back.Says(200, """{"n":1}"""), Back.Nothing)
        val rig = Rig(net)
        // it came, so it's kept
        rig.send(get("/api/home"))
        assertEquals("""{"n":1}""", rig.copies.get("$SITE/api/home")?.body?.decodeToString())
        assertNull(rig.steady.oldest.value)
        // an hour later nothing comes: the copy, and the screen says it isn't new
        net.pass(3600.0)
        val a = rig.send(get("/api/home"))
        assertEquals(200, a.status)
        assertEquals("""{"n":1}""", a.text)
        assertEquals(4, net.asked.size) // three more tries, all inside six seconds
        assertEquals(AT, rig.steady.oldest.value)
        // a new one comes: nothing on the screen is old any more
        net.then(Back.Says(200, """{"n":2}"""))
        rig.send(get("/api/home"))
        assertNull(rig.steady.oldest.value)
        // another screen starts with nothing of the last one's, and going back to that one says it again
        net.then(Back.Nothing)
        net.pass(600.0)
        rig.send(get("/api/home"))
        val was = rig.steady.oldest.value
        assertTrue(was != null)
        rig.steady.turned("listing 9")
        assertNull(rig.steady.oldest.value)
        rig.steady.turned("")
        assertEquals(was, rig.steady.oldest.value)
    }

    @Test fun aCopyThatComesAfterTheyveGoneOnIsTheLastScreens() {
        lateinit var rig: Rig
        val net = Net(Back.Nothing)
        rig = Rig(net)
        rig.copies.put("$SITE/api/home", "{}".toByteArray(), AT - 600_000)
        // they open a listing while Discover's still being asked for
        val moving = SteadyCalls({ net.client }, Steady(words, { net.now }, { 0.5 }) { rig.steady.turned("listing 9"); net.pass(it) }.also { it.turned("discover") }, rig.copies)
        runBlocking { moving.send(get("/api/home")) }
        assertNull(rig.steady.oldest.value)
    }

    @Test fun aCopyIsGivenInSixSecondsAndStraightAwayOnceWeKnow() {
        // stuck: six seconds, never the usual twenty
        val net = Net(Back.Stuck(60.0))
        val rig = Rig(net)
        rig.copies.put("$SITE/api/home", "{}".toByteArray(), AT - 600_000)
        assertEquals(200, rig.send(get("/api/home")).status)
        assertEquals(listOf<Double?>(6.0), net.seconds)
        assertEquals(AT + 6_000, net.now)
        // we know that nothing's answering: one try, for two
        val known = Net(Back.Stuck(60.0))
        val k = Rig(known, away = true)
        k.copies.put("$SITE/api/home", "{}".toByteArray(), AT)
        assertEquals(200, k.send(get("/api/home")).status)
        assertEquals(listOf<Double?>(2.0), known.seconds)
        assertTrue(known.pauses.isEmpty())
        // over a day old: it isn't given
        val old = Rig(Net(Back.Nothing))
        old.copies.put("$SITE/api/home", "{}".toByteArray(), AT - 90_000_000)
        old.fails(get("/api/home"))
    }

    @Test fun aMembersOwnIsNeverKept() {
        val net = Net(Back.Says(200, """{"mine":true}"""))
        val rig = Rig(net)
        rig.send(get("/api/me", "t"))
        assertNull(rig.copies.get("$SITE/api/me"))
        // nor is anything the API doesn't say is anyone's, asked for by nobody we know
        net.then(Back.Says(200, "{}", mapOf("Cache-Control" to "private, no-store")))
        rig.send(get("/api/me"))
        assertNull(rig.copies.get("$SITE/api/me"))
        // and one that's kept from being asked for by anyone isn't given to a member's call either
        rig.copies.put("$SITE/api/me", "{}".toByteArray(), AT)
        net.then(Back.Nothing)
        rig.fails(get("/api/me", "t"))
    }

    @Test fun tyrebitersOwnOldCopySaysHowOldItIs() {
        // the edge's last good copy: nine minutes old
        val rig = Rig(Net(Back.Says(200, "{}", mapOf("X-Old-Copy" to "1", "Age" to "540"))))
        rig.send(get("/api/home"))
        assertEquals(AT - 541_000, rig.steady.oldest.value)
        // it isn't kept over a newer one of ours
        assertNull(rig.copies.get("$SITE/api/home"))
        // a minute old isn't worth saying
        val net = Net(Back.Says(200, "{}", mapOf("X-Old-Copy" to "60")))
        val quiet = Rig(net)
        quiet.send(get("/api/home"))
        // nor is what isn't on the screen (the app's settings, the ads)
        net.then(Back.Says(200, "{}", mapOf("X-Old-Copy" to "6000")))
        quiet.send(get("/api/ads", beside = true))
        assertNull(quiet.steady.oldest.value)
    }

    // ---- something pressed

    @Test fun aPressIsSentAgainUnderTheSameName() {
        val net = Net(
            Back.Nothing, Back.Says(502, "<html>Bad gateway</html>"), Back.Says(409, """{"error":"We're still working on that.","code":"running"}"""), Back.Says(200, """{"ok":true}"""),
        )
        val rig = Rig(net)
        val a = rig.send(press("/api/bid"))
        assertEquals(200, a.status)
        assertEquals("""{"ok":true}""", a.text)
        assertEquals(4, net.asked.size)
        assertEquals(listOf(0.5, 1.0, 2.0), net.pauses)
        assertEquals(1, net.names.toSet().size)
        assertEquals(36, net.names[0]?.length)
        assertEquals(List<Double?>(4) { 35.0 }, net.seconds)
        // the next press is another one
        rig.send(press("/api/bid"))
        assertNotEquals(net.names.first(), net.names.last())
    }

    @Test fun aPressNobodyAnsweredKeepsItsName() {
        val net = Net(Back.Nothing)
        val rig = Rig(net)
        val a = rig.send(press("/api/bid"))
        val failure = ApiFailure.from(a.text, a.status)
        assertEquals(0, a.status)
        assertTrue(failure.unanswered)
        assertEquals(words.unsure, failure.message)
        assertEquals("unsure", failure.code)
        assertEquals(5, net.asked.size) // sent, then four more times
        val name = net.names[0]
        // pressed again a few minutes on: the same one
        net.pass(300.0)
        net.then(Back.Says(200, "{}"))
        rig.send(press("/api/bid"))
        assertEquals(name, net.names.last())
        // answered now, so the next is new
        rig.send(press("/api/bid"))
        assertNotEquals(name, net.names.last())
        // and what was never heard about isn't remembered for good, nor is anything else pressed called the same
        net.then(Back.Nothing)
        rig.send(press("/api/bid"))
        val second = net.names.last()
        rig.send(press("/api/bid", """{"a":2}"""))
        assertNotEquals(second, net.names.last())
        net.pass(601.0)
        net.then(Back.Says(200, "{}"))
        rig.send(press("/api/bid"))
        assertNotEquals(second, net.names.last())
    }

    @Test fun aPressWeSaidWasntDoneSaysSo() {
        val net = Net(Back.Says(503, busy, mapOf("Retry-After" to "2")))
        val a = Rig(net).send(press("/api/bid"))
        val failure = ApiFailure.from(a.text, a.status)
        assertEquals(503, a.status)
        assertEquals("busy", failure.code)
        assertFalse(failure.unanswered)
        assertTrue(failure.message.startsWith("Tyrebiter is very busy"))
        assertEquals(listOf(2.0, 2.0, 2.0, 4.0), net.pauses)
        // the device never got as far as us, so nothing can have been done; once one try might have, we can't say
        val off = Net(Back.NoNetwork)
        val none = Rig(off).send(press("/api/bid"))
        val said = ApiFailure.from(none.text, none.status)
        assertTrue(said.offline)
        assertFalse(said.unanswered)
        assertEquals(ApiFailure.OFFLINE, said.message)
        assertEquals(5, off.asked.size)
        val some = Rig(Net(Back.NoNetwork, Back.Nothing, Back.NoNetwork)).send(press("/api/bid"))
        assertTrue(ApiFailure.from(some.text, some.status).unanswered)
        // stuck for good: no try begins once twenty seconds have gone
        val stuck = Net(Back.Stuck(100.0))
        Rig(stuck).send(press("/api/bid"))
        assertEquals(1, stuck.asked.size)
        assertEquals(AT + 35_000, stuck.now)
    }

    /** What's typed in an alert has most of a minute at most, however often it's sent. */
    @Test fun aPressWithOnlySoLongStopsInTime() {
        val stuck = Net(Back.Stuck(100.0))
        Rig(stuck).send(press("/api/chats/7", within = 25.0))
        assertEquals(listOf<Double?>(25.0), stuck.seconds)
        assertEquals(AT + 25_000, stuck.now)
        // each of these takes five seconds: the second has what's left, and there's no time for a third
        val slow = Net(Back.Stuck(5.0))
        Rig(slow).send(press("/api/chats/7", within = 14.0))
        assertEquals(listOf<Double?>(14.0, 8.5), slow.seconds)
        assertEquals(listOf(0.5), slow.pauses)
    }

    // ---- through the API

    private fun api(net: Net, steady: Steady, token: String? = "t") =
        TyrebiterApi(SITE, net.client, Auth(MemoryTokenStore(token?.let { Tokens(it, "r") })), steady = steady, copies = Copies(folder.newFolder()))

    @Test fun onlyWhatsPressedHasAName() {
        val net = Net(Back.Says(200, """{"ok":true}"""))
        val api = api(net, Steady(words, { net.now }, { 0.5 }) { net.pass(it) })
        runBlocking { api.call("POST", "/api/watch", JsonObject(mapOf("lotId" to JsonPrimitive(9)))) }
        assertEquals(36, net.names.last()?.length)
        // a file, what the app sends by itself, and anything with a password in it are sent once, with none
        runBlocking {
            api.callBody("POST", "/api/listings/photos", "x".toRequestBody("image/jpeg".toMediaType()))
            api.markNotificationsRead()
            runCatching { api.signIn("ben@example.com", "a long password") }
        }
        assertEquals(listOf("/api/listings/photos", "/api/notifications/read", "/api/auth/signin"), net.asked.drop(1).map { it.url.encodedPath })
        assertEquals(listOf(null, null, null), net.names.drop(1))
        // and the same thing pressed twice is the same to the letter
        net.then(Back.Nothing)
        val bid = { runBlocking { assertThrows(ApiFailure::class.java) { runBlocking { api.bid(9, 500.0, false) } } } }
        assertTrue(bid().unanswered)
        val name = net.names.last()
        assertTrue(bid().unanswered)
        assertEquals(name, net.names.last())
    }

    /** An unanswered bid: their side of the listing says whether it's in, once it comes. */
    @Test fun theirSideComesWhenItCan() {
        val net = Net(Back.Nothing)
        val api = api(net, Steady(words, { net.now }, { 0.5 }) { if (net.asked.size >= 6) net.then(Back.Says(200, """{"state":{"my_max":500,"my_auto":false}}""")); net.pass(it) })
        val mine = runBlocking { api.sideWhenItComes(9, waits = listOf(0.0), times = 5) }
        assertEquals(500.0, mine?.myMax)
        net.then(Back.Nothing)
        assertNull(runBlocking { api(net, Steady(words, { net.now }, { 0.5 }) { net.pass(it) }).sideWhenItComes(9, waits = listOf(0.0), times = 2) })
    }

    /** Only a 409 about nothing else is the Terms. */
    @Test fun onlyA409WithoutACodeIsTheTerms() {
        assertTrue(ApiFailure.from("""{"error":"The Terms have changed."}""", 409).terms)
        assertFalse(ApiFailure.from("""{"error":"We're still working on that.","code":"running"}""", 409).terms)
        assertFalse(ApiFailure.from("""{"error":"No."}""", 400).terms)
    }

    /** Copies on the device: by their address alone, with when they came, and the oldest gone once there's no room. */
    @Test fun copiesAreKeptWithWhenTheyCame() {
        val dir = folder.newFolder()
        val copies = Copies(dir, most = 100)
        assertNull(copies.get("$SITE/api/home"))
        copies.put("$SITE/api/home", "{}".toByteArray(), AT)
        assertEquals(AT, copies.get("$SITE/api/home")?.at)
        assertEquals("{}", copies.get("$SITE/api/home")?.body?.decodeToString())
        assertNull(copies.get("$SITE/api/home?x=1"))
        // (looked at every fifty: the newest hundred bytes stay)
        repeat(50) { copies.put("$SITE/api/lots/$it", ByteArray(10), AT + 1_000L * (it + 1)) }
        assertNull(copies.get("$SITE/api/home"))
        assertTrue(copies.get("$SITE/api/lots/49") != null)
        assertTrue((dir.listFiles()?.sumOf { it.length() } ?: 0) <= 110)
    }

    private companion object {
        const val SITE = "https://tyrebiter.com.au"
        const val AT = 1_797_951_600_000L // 2026-12-22T15:00:00Z
    }
}
