package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.BidBox
import au.com.tyrebiter.app.data.BidRow
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.CardPrices
import au.com.tyrebiter.app.data.ClockRules
import au.com.tyrebiter.app.data.Followed
import au.com.tyrebiter.app.data.LiveNews
import au.com.tyrebiter.app.data.LivePrices
import au.com.tyrebiter.app.data.LiveRules
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.MyListing
import au.com.tyrebiter.app.data.OurClock
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ServerClock
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.now
import au.com.tyrebiter.app.ui.BidModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.yield
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs

/**
 * Live prices and our clock (build 25), held to the website's own answers (app.json's toFollow, liveAddress, askAgainIn,
 * lookAgainIn, lookAsWell, bidsNow, inFront, bidSaid and ourClock); and following what's on a screen, with the network pretended and the waits made
 * small. How long things take is by a clock the test moves ([steady]), so a busy machine changes nothing. The iPhone app's LiveTests are
 * the same.
 */
class LiveTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun JsonObject.at(k: String) = Instant.ofEpochMilli(num(k)!!.toLong())
    private fun lots(j: JsonElement?) = (j as? JsonArray).orEmpty().map { it.jsonObject }.map { l ->
        Followed(l.num("id")!!.toLong(), l.num("rev")?.toLong() ?: 0, l.str("status").orEmpty(), l.str("method"), Words.instant(l.str("ends_at")))
    }

    @Test fun whatsFollowedAndAskedIsTheWebsites() {
        val rules = shared.words.live
        assertEquals(LiveRules(most = 60, wait = 26.0, gap = 0.5, near = 120.0, close = 2.0, otherwise = 5.0, again = listOf(2.0, 5.0, 15.0, 30.0), soon = 60.0), rules)
        assertTrue(list("toFollow").size == 12 && list("liveAddress").size == 12)
        for (c in list("toFollow")) {
            val got = rules.toFollow(lots(c["list"]), c.at("now"), c.bool("own"))
            assertEquals("$c", c.getValue("out").jsonArray.map { (it as JsonPrimitive).content.toLong() }, got.map { it.id })
        }
        for (c in list("liveAddress")) {
            assertEquals("$c", c.str("out"), LiveRules.address(lots(c["list"]), c.bool("bids"), c.bool("extra")))
            assertEquals("$c", c.str("look"), LiveRules.look(lots(c["list"]), c.bool("bids")))
        }
        for (c in list("askAgainIn")) assertEquals("$c", c.num("out")!!, rules.askAgain(c.num("tries")!!.toInt(), c.num("random")!!), 1e-9)
        for (c in list("lookAgainIn")) assertEquals("$c", c.num("out")!!, rules.lookAgain(lots(c["list"]), c.at("now")), 0.0)
        for (c in list("lookAsWell")) assertEquals("$c", c.bool("out"), rules.looksAsWell(lots(c["list"]), c.at("now"), c.num("tries")!!.toInt()))
    }

    @Test fun theBidsAndWhosInFrontAreTheWebsites() {
        fun rows(j: JsonElement?) = json.decodeFromJsonElement(ListSerializer(BidRow.serializer()), j ?: JsonArray(emptyList()))
        assertEquals(6, list("bidsNow").size)
        for (c in list("bidsNow")) assertEquals("$c", rows(c["out"]), LiveRules.bidsNow(rows(c["last"]), rows(c["had"])))
        assertEquals(6, list("inFront").size)
        for (c in list("inFront")) {
            assertEquals("$c", c.bool("leading"), LiveRules.leading(c.str("name"), c.str("mask")))
            assertEquals("$c", c.bool("winner"), LiveRules.won(c.str("name"), c.str("mask"), c.str("invoice")))
        }
        val label = shared.words.buy.bid["current"]
        assertEquals(4, list("bidSaid").size)
        for (c in list("bidSaid")) assertEquals("$c", c.str("out"), BuyLines.bidSaid(label, c.num("current_bid")!!, c.num("bid_count")!!.toInt(), c.str("tag")))
    }

    @Test fun ourClockIsHeardAsTheWebsiteHearsIt() {
        val all = cases.getValue("ourClock").jsonArray
        assertEquals(3, all.size)
        for (heard in all) {
            var known: OurClock? = null
            for (a in heard.jsonArray.map { it.jsonObject }) {
                known = ClockRules.heard(known, a.num("sent")!!, a.num("got")!!, a.str("now"), a.str("date"), a.str("cache"))
                val out = a["out"] as? JsonObject
                assertEquals("$a", out?.let { OurClock(it.num("low")!!, it.num("high")!!, it.bool("exact")) }, known)
                if (out != null) assertEquals("$a", out.num("ahead")!!, known!!.ahead, 0.0)
            }
        }
    }

    /** The device's own clock can be minutes out, or put forward: what we say goes, by a clock nobody can set. */
    @Test fun theTimeIsOursNotTheDevices() {
        var steady = 50_000.0
        val clock = ServerClock({ steady }, { 1_700_000_000_000 })
        assertTrue(clock.now() == Instant.ofEpochMilli(1_700_000_000_000) && !clock.sure)
        // asked at 49.9 s and answered 100 ms later, half-way through the second
        clock.heard(49_900.0, "1800000000540 1800000000560", null, null)
        assertTrue(clock.sure && abs(clock.now().toEpochMilli() - 1_800_000_000_600) < 60)
        steady += 3_600_000
        assertTrue(abs(clock.now().toEpochMilli() - 1_800_003_600_600) < 60)
        // a countdown's drawn again a moment after each second begins, never before it
        assertEquals(listOf(1_010L, 410L, 11L), listOf(0L, 600L, 999L).map { ServerClock.untilNext(Instant.ofEpochMilli(1_800_000_000_000 + it)) })
    }

    /** Part of a second left is a second left: it never says nothing's left while it's open. */
    @Test fun theCountdownRoundsUp() {
        val ends = "2027-06-15T09:00:00Z"
        val at = Words.instant(ends)!!
        assertTrue(Words.countdown(ends, at.minusMillis(200)) == "0m 01s" && Words.countdown(ends, at) == "Ended" && Words.countdown(ends, at.minusSeconds(60)) == "1m 00s")
        assertEquals("1 minute, 2 seconds", Words.timeLeft(java.time.Duration.between(at.minusMillis(61_500), at)))
    }

    /** The news as the live service gives it. */
    @Test fun theNewsAsItsSent() {
        val news = json.decodeFromString(LiveNews.serializer(), fixture("live-news.json")).lots
        assertTrue(news.map { it.id } == listOf(10599L, 10760L) && news[0].currentBid == 6250.0 && news[0].leader == "Bilohi Trkuoduo" && news[0].bids?.size == 5)
        assertTrue(news[1].left == 9 && news[1].bids == emptyList<BidRow>() && news[1].leader == null)
        val l = TyrebiterApi.parseListing(fixture("lot-bid.json"))
        val box = BidBox(LiveState.of(l.bundle.lot, l.trade), l.bundle.lot.startPrice ?: 0.0)
        assertTrue(box.leading("Seelh Nvmtem") && !box.older(news[0]))
        val after = box.apply(news[0])
        assertTrue(!after.leading("Seelh Nvmtem") && after.minNext == 6300.0)
        assertEquals(listOf(6250.0, 6000.0, 5750.0, 5500.0, 5000.0), LiveRules.bidsNow(news[0].bids!!, l.bundle.history).map { it.amount })
        assertTrue(LiveRules.theirs(news[0].bids, "Seelh Nvmtem") == 6000.0 && LiveRules.theirs(news[0].bids, null) == 0.0 && LiveRules.theirs(null, "x") == 0.0)
    }

    /** A seller's own listing: its price, bids and close as they change, and when the rest of the page is worth reading again. */
    @Test fun aSellersOwnListing() {
        val all = json.parseToJsonElement(fixture("seller-listings.json")).jsonObject.getValue("listings")
        val l = json.decodeFromJsonElement(ListSerializer(MyListing.serializer()), all).first { it.id == 10717L }
        assertTrue(l.status == "live" && l.followed.canMove && l.bidCount == 1)
        val bid = LiveState(status = "live", currentBid = 22_000.0, bidCount = 2, endsAt = l.endsAt, id = 10717, rev = 5, bids = listOf(BidRow(22_000.0, "2026-12-18T10:00:00Z", "Lusa Tino")))
        val now = l.now(bid)
        assertTrue(!l.more(bid) && now.currentBid == 22_000.0 && now.bidCount == 2 && now.bids.first().bidder == "Lusa Tino" && now.rev == 5L)
        // an older copy, or another listing's, changes nothing
        for (next in listOf(bid.copy(rev = 4, currentBid = 1.0, status = "sold"), bid.copy(id = 1, rev = 6, status = "sold"))) assertTrue(!now.more(next) && now.now(next) == now)
        // sold: who to is read with the rest
        val sold = bid.copy(rev = 6, status = "sold", soldPrice = 22_000.0)
        assertTrue(now.more(sold) && now.now(sold).status == "sold" && now.now(sold).shownPrice == 22_000.0)
    }

    // ---- following what's on a screen

    /** The live service and the API, pretended: /api/live answers when there's news (or as it's told to), /api/lots/live at once. */
    private class Answers(@Volatile var mode: Mode) : Interceptor {
        enum class Mode { Told, Away, Stuck, Empty }

        /** The listing's copy as it is now. */
        val rev = AtomicLong(1)
        val paths: MutableList<String> = Collections.synchronizedList(mutableListOf())
        /** How many questions it's keeping waiting now. */
        val holding = AtomicInteger()
        /** Looking says nothing's new, whatever is: only being told does. */
        @Volatile var blind = false
        fun count(start: String) = synchronized(paths) { paths.count { it.startsWith(start) } }

        /** One listing's asked about in these: news when there's a newer copy than theirs. */
        private fun lots(theirs: Long): String {
            val now = rev.get()
            return if (theirs < now) """{"id":7,"rev":$now,"status":"live","current_bid":${now * 100},"bid_count":$now,"leader":"Lusa Tino"}""" else ""
        }

        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            paths += r.url.encodedPath + (r.url.encodedQuery?.let { "?$it" } ?: "")
            val theirs = r.url.queryParameter("l")!!.substringAfter('.').substringBefore(',').toLong()
            fun say(lots: String) = Response.Builder().request(r).protocol(Protocol.HTTP_2).code(200).message("")
                .body("""{"now":1,"lots":[$lots]}""".toResponseBody("application/json".toMediaType())).build()
            if (r.url.encodedPath == "/api/lots/live") return say(if (blind) "" else lots(theirs))
            holding.incrementAndGet()
            try {
                while (true) {
                    if (chain.call().isCanceled()) throw IOException("Canceled")
                    when (mode) {
                        Mode.Away -> throw IOException("away")
                        Mode.Empty -> return say("")
                        Mode.Told -> lots(theirs).let { if (it.isNotEmpty()) return say(it) }
                        Mode.Stuck -> Unit
                    }
                    Thread.sleep(3)
                }
            } finally {
                holding.decrementAndGet()
            }
        }
    }

    private val quick = LiveRules(most = 60, wait = 60.0, gap = 0.02, near = 120.0, close = 0.03, otherwise = 0.06, again = listOf(10.0, 20.0), soon = 60.0)
    @Volatile private var steady = 50_000.0

    private fun api(net: Interceptor, sure: Boolean = true): TyrebiterApi {
        val clock = ServerClock({ steady })
        if (sure) System.currentTimeMillis().let { clock.heard(steady, "$it $it", null, null) }
        return TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build(), Auth(MemoryTokenStore()), clock = clock)
    }

    private suspend fun until(seconds: Double = 60.0, so: () -> Boolean) {
        val began = System.nanoTime()
        while (!so() && System.nanoTime() - began < seconds * 1e9) delay(5)
    }

    /** Follows one listing until [enough], and says what it was told. */
    private fun follow(
        service: Answers, sure: Boolean = true, own: Boolean = true, extra: Boolean = false, endsIn: Long = 3_600, seconds: Double = 60.0, enough: (List<LiveState>) -> Boolean,
    ): List<LiveState> = runBlocking {
        val api = api(service, sure)
        val told = mutableListOf<LiveState>()
        val ends = api.clock.now().plusSeconds(endsIn)
        val going = launch {
            LivePrices(api, quick) { 0.5 }.follow(own = own, extra = extra, lots = { listOf(Followed(7, told.lastOrNull()?.rev ?: 0, "live", "auction", ends)) }, news = { told += it })
        }
        until(seconds) { enough(told) }
        going.cancelAndJoin()
        told
    }

    /** Told as soon as there's something new, and asked again from the copy it was told; nothing's looked for meanwhile. */
    @Test fun itsToldAsItHappens() {
        val service = Answers(Answers.Mode.Told)
        val told = follow(service) { got ->
            if (got.size == 1) service.rev.set(2)
            got.size >= 2
        }
        assertTrue("$told", told.map { it.rev } == listOf(1L, 2L) && told.last().currentBid == 200.0 && told.last().leader == "Lusa Tino")
        assertTrue("${service.paths}", service.paths.take(2) == listOf("/api/live?l=7.0", "/api/live?l=7.1") && service.count("/api/lots/live") == 0)
        // and it's let go of with the screen
        val after = service.paths.size
        Thread.sleep(80)
        assertEquals(after, service.paths.size)
    }

    /** Not sure what time it is yet: it asks what's so now first, once, whatever that says. */
    @Test fun itLooksFirstWhileItIsntSureOfTheTime() {
        val service = Answers(Answers.Mode.Told)
        val told = follow(service, sure = false) { service.count("/api/live") >= 1 }
        assertTrue("${service.paths}", told.first().rev == 1L && service.paths.take(2) == listOf("/api/lots/live?l=7.0", "/api/live?l=7.1"))
    }

    /** It can't be told: it looks for itself every little while, and asks again to be told in ten seconds, then twenty. Once it's told
     *  again it stops looking. */
    @Test fun itLooksForItselfWhileItCantBeTold() {
        val service = Answers(Answers.Mode.Away)
        fun looks() = service.count("/api/lots/live")
        fun asks() = service.count("/api/live")
        var before = 0
        var since = 0L
        val steps = listOf<(List<LiveState>) -> Boolean>(
            { got ->
                (looks() >= 3).also { if (it) assertTrue("${service.paths}", asks() == 1 && service.paths.first() == "/api/live?l=7.0" && got.map { l -> l.rev } == listOf(1L)); if (it) service.rev.set(2) }
            },
            { got -> (got.last().rev == 2L).also { if (it) { assertEquals(1, asks()); steady += 10_000 } } },
            // (it's looking again, so when it's next to ask has been settled)
            { (asks() == 2 && service.paths.last().startsWith("/api/lots/live")).also { if (it) { before = looks(); steady += 10_000 } } },
            { (looks() >= before + 3).also { if (it) { assertEquals(2, asks()); service.mode = Answers.Mode.Told; steady += 10_000 } } },
            { (service.holding.get() == 1).also { if (it) { service.blind = true; service.rev.set(3) } } },
            { got -> (got.last().rev == 3L && asks() == 4).also { if (it) { before = looks(); since = System.nanoTime() } } },
            { System.nanoTime() - since > 250_000_000 },
        )
        var step = 0
        val told = follow(service) { got ->
            if (steps[step](got)) step++
            step == steps.size
        }
        assertTrue("step $step: ${service.paths}", told.map { it.rev } == listOf(1L, 2L, 3L) && asks() == 4 && looks() == before)
    }

    /** Once it couldn't be told it looks as well while it waits, until it has been again: whoever's keeping it waiting may be stuck. */
    @Test fun onceItCouldntBeToldItLooksAsWell() {
        val service = Answers(Answers.Mode.Away)
        fun asks() = service.count("/api/live")
        val steps = listOf<(List<LiveState>) -> Boolean>(
            { got -> (got.size == 1).also { if (it) { service.mode = Answers.Mode.Stuck; steady += 10_000 } } },
            // (waiting to be told again, by something that never will: each new price is found all the same)
            { (asks() == 2 && service.holding.get() == 1).also { if (it) service.rev.set(2) } },
            { got -> (got.last().rev == 2L && asks() == 3 && service.holding.get() == 1).also { if (it) service.rev.set(3) } },
            { got -> got.last().rev == 3L },
        )
        var step = 0
        val told = follow(service) { got ->
            if (steps[step](got)) step++
            step == steps.size
        }
        assertTrue("step $step: ${service.paths}", told.map { it.rev } == listOf(1L, 2L, 3L))
    }

    /** "Nothing new" at once isn't being kept waiting for news: whoever's saying so isn't who should be. */
    @Test fun anAnswerThatDidntWaitIsntBeingTold() {
        val service = Answers(Answers.Mode.Empty)
        follow(service) { service.count("/api/lots/live") >= 3 }
        assertTrue("${service.paths}", service.count("/api/live") == 1 && service.count("/api/lots/live") >= 3)
    }

    /** In an auction's last two minutes it looks as well as waiting, since a live service that's stuck can't say that it is. */
    @Test fun inTheLastMinutesItLooksAsWell() {
        val service = Answers(Answers.Mode.Stuck)
        val told = follow(service, endsIn = 90) { got ->
            if (got.size == 1) service.rev.set(2)
            got.size >= 2
        }
        assertTrue("${service.paths}", told.map { it.rev } == listOf(1L, 2L) && service.count("/api/lots/live") >= 2)
        // with hours to go it only waits
        val patient = Answers(Answers.Mode.Stuck)
        assertTrue(follow(patient, endsIn = 7_200, seconds = 0.3) { false }.isEmpty() && patient.count("/api/lots/live") == 0 && patient.count("/api/live") == 1)
    }

    /** A list anybody has follows only what closes within the hour; a member's own, all of it. */
    @Test fun aListFollowsWhatsClosing() {
        val service = Answers(Answers.Mode.Told)
        assertTrue(follow(service, own = false, endsIn = 7_200, seconds = 0.2) { false }.isEmpty() && service.paths.isEmpty())
        assertTrue(follow(service, own = false, extra = true, endsIn = 1_800) { it.isNotEmpty() }.size == 1 && service.paths.first() == "/api/live?l=7.0&x=1")
    }

    /** The cards on a screen are asked about together, once they've settled; each hears of its own; and none are once they've gone, or
     *  nobody's looking. */
    @Test fun theCardsOnAScreen() = runBlocking {
        val service = Answers(Answers.Mode.Told)
        val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
        val api = api(service)
        val cards = CardPrices(LivePrices(api, quick) { 0.5 }, CoroutineScope(main))
        fun soon(id: Long, minutes: Long) = CardLot(id = id, title = "x", status = "live", category = "cars", method = "auction", endsAt = Instant.now().plusSeconds(minutes * 60).toString())
        suspend fun <T> onMain(does: () -> T): T = withContext(main) { does() }
        val seven = onMain {
            cards.active = true
            cards.show(soon(7, 20))
        }
        val later = onMain { cards.show(soon(9, 300)) }
        until { seven.live.value != null }
        assertTrue("${service.paths}", seven.live.value?.rev == 1L && later.live.value == null && service.paths.first() == "/api/live?l=7.0&x=1")
        assertEquals(1, soon(7, 20).now(seven.live.value).bidCount)
        // the same one twice on a screen is one card to us, till the last of it's gone
        onMain {
            assertSame(seven, cards.show(soon(7, 20)))
            cards.hide(7)
        }
        service.rev.set(2)
        until { seven.live.value?.rev == 2L }
        assertEquals(2L, seven.live.value?.rev)
        // nobody's looking
        until { service.holding.get() == 1 }
        onMain { cards.active = false }
        until { service.holding.get() == 0 }
        val quiet = service.paths.size
        service.rev.set(3)
        delay(150)
        assertTrue(service.paths.size == quiet && seven.live.value?.rev == 2L)
        onMain { cards.active = true }
        until { seven.live.value?.rev == 3L }
        assertEquals(3L, seven.live.value?.rev)
        // scrolled away, and back as it was left
        until { service.holding.get() == 1 }
        onMain {
            cards.hide(7)
            assertSame(seven, cards.show(soon(7, 20)))
            cards.hide(7)
            cards.hide(9)
        }
        until { service.holding.get() == 0 }
        val over = service.paths.size
        delay(150)
        assertEquals(over, service.paths.size)
        main.close()
    }

    /** One that's kept waiting on purpose says nothing about whether we're answering. */
    @Test fun oneThatsHeldSaysNothingAboutUs() = runBlocking {
        val reach = Reach("https://tyrebiter.example", "https://status.tyrebiter.example", shared.words.status)
        val service = Answers(Answers.Mode.Away)
        val api = TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(reach.interceptor).addInterceptor(service).build(), Auth(MemoryTokenStore()))
        val failed = runCatching { api.hear("/api/live?l=7.0", 1.0) }
        assertTrue(failed.isFailure && service.paths.toList() == listOf("/api/live?l=7.0") && reach.state.value == Reach.State.Fine)
    }

    /** The listing's own box: told of each bid, with the bids; lit up; who's in front by the member's own name on it; their side of it
     *  asked for again when they've bid from somewhere else. */
    @Test fun aListingWhileItsLookedAt() = runBlocking {
        val asked = Collections.synchronizedList(mutableListOf<String>())
        val news = AtomicInteger()
        val ends = "2026-12-23T18:00:00+10:00"
        fun live(rev: Int, bid: Int, leader: String, rows: String) =
            """{"now":1,"lots":[{"id":10599,"rev":$rev,"status":"live","current_bid":$bid,"bid_count":$rev,"ends_at":"$ends","has_reserve":true,"leader":"$leader","bids":[$rows]}]}"""
        val net = Interceptor { chain ->
            val r = chain.request()
            asked += r.method + " " + r.url.encodedPath
            val body = when (r.url.encodedPath) {
                "/api/live" -> {
                    while (news.get() == 0 && !chain.call().isCanceled()) Thread.sleep(3)
                    if (chain.call().isCanceled()) throw IOException("Canceled")
                    if (r.url.queryParameter("l") != "10599.50") live(50, 6_250, "Lusa Tino", """{"amount":6250,"created_at":"2026-12-18T09:00:00Z","bidder_mask":"Lusa Tino"},{"amount":6200,"created_at":"2026-12-18T08:59:00Z","bidder_mask":"Seelh Nvmtem"}""")
                    else {
                        while (!chain.call().isCanceled()) Thread.sleep(3)
                        throw IOException("Canceled")
                    }
                }
                "/api/lots/10599/me" -> """{"state":{"my_max":6200,"my_auto":false,"watched":true,"mask":"Seelh Nvmtem"}}"""
                else -> "{}"
            }
            Response.Builder().request(r).protocol(Protocol.HTTP_2).code(200).message("").body(body.toResponseBody("application/json".toMediaType())).build()
        }
        val api = api(net)
        val model = BidModel(api, TyrebiterApi.parseListing(fixture("lot-bid.json"))) { Instant.parse("2026-12-18T02:00:00Z") }
        // signed in, and in front with what they bid here
        model.loadMe(true)
        assertTrue(model.leading && model.side.max == 6_200.0 && !model.ended && model.moves == 0)
        model.myMax = 6_000.0
        val going = launch { model.run(LivePrices(api, quick) { 0.5 }) { "Current bid ${model.box.live.currentBid}" } }
        until { "GET /api/live" in asked }
        val before = asked.count { it.endsWith("/me") }
        news.set(1)
        until { model.box.live.rev == 50L }
        assertTrue(model.box.live.currentBid == 6_250.0 && !model.leading && model.moves == 1 && model.history.first().bidder == "Lusa Tino" && model.box.minNext == 6_300.0)
        // one of theirs in the bids is more than this screen knew of
        until { asked.count { it.endsWith("/me") } == before + 1 && model.myMax == 6_200.0 }
        assertEquals(before + 1, asked.count { it.endsWith("/me") })
        assertEquals(6_200.0, model.myMax!!, 0.0)
        until { model.said.isNotEmpty() }
        assertEquals("Current bid 6250.0", model.said)
        going.cancelAndJoin()
        // signed out: nobody's in front
        model.loadMe(false)
        assertTrue(!model.leading && model.mask == null && model.myMax == null)
        assertNull(model.me)
    }

    /** It closes on the second it closes by our clock, whatever's heard and however often it's looked at. */
    @Test fun aListingClosesOnTheSecond() = runBlocking {
        val listing = TyrebiterApi.parseListing(fixture("lot-bid.json"))
        val ends = Words.instant(listing.bundle.lot.endsAt)!!
        var now = ends.minusMillis(300)
        val model = BidModel(api(Answers(Answers.Mode.Away)), listing) { now }
        val going = launch { model.run(null) }
        yield()
        assertFalse(model.ended)
        // (one of these waits 300 ms and the other 800, however long that takes here: a look a second would come after both)
        now = ends
        launch { delay(800); assertTrue(model.ended) }.join()
        going.cancelAndJoin()
        // open again: a bid in its last two minutes had moved its close
        now = ends.minusMillis(1)
        model.seed(listing)
        assertFalse(model.ended)
    }
}
