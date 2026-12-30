package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AlertAct
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.AlertSaid
import au.com.tyrebiter.app.data.AlertStep
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.MemoryTokenStore
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShortcutWords
import au.com.tyrebiter.app.data.Tokens
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.answerAlert
import au.com.tyrebiter.app.push.Alert
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.BidModel
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.time.Instant

/**
 * What's done from an alert (migration 174; docs/legal-basis.md section 128): one with buttons as the API sends it, where each
 * button goes, what's typed in one sent as the member, and what the alert says then (tests/fixtures/words/app.json's
 * alertFailed cases); and the shortcuts under the app's icon. The iPhone kit's GlanceTests hold the same.
 */
class AlertActsTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words = shared.words.acts

    /** As the API sends one with buttons through Google (Services/Push.cs GooglePush): data alone, every value text. */
    private fun pushed(act: String, link: String = "/lot/10432") = mapOf(
        "link" to link, "kind" to "outbid", "title" to "You've been outbid", "body" to "2009 Toyota Corolla Ascent is at $620.", "channel" to "bids", "unread" to "3", "act" to act,
    )

    @Test fun anAlertAsItsSent() {
        val alert = Alert.from(pushed("""{"do":"again","lot":10432}"""))!!
        assertEquals(Alert("You've been outbid", "2009 Toyota Corolla Ascent is at $620.", "/lot/10432", Push.BIDS, 3, AlertAct(AlertAct.Kind.Again, lot = 10432)), alert)
        // one about something this app doesn't know yet still shows, without a button; and one that says nothing doesn't
        assertNull(Alert.from(pushed("""{"do":"fly","lot":1}"""))!!.act)
        assertNull(Alert.from(pushed(""))!!.act)
        assertNull(Alert.from(mapOf("act" to """{"do":"again","lot":1}""")))
        // as it's handed on to the app, and back
        for (a in listOf(AlertAct(AlertAct.Kind.Offers, lot = 5, offer = 9), AlertAct(AlertAct.Kind.Answer, question = "q-1"), AlertAct(AlertAct.Kind.Reply, chat = 7))) assertEquals(a, AlertAct.from(a.text))
    }

    @Test fun twoAboutTheSameThingAreOne() {
        fun tag(act: String, link: String = "/lot/10432") = Alert.from(pushed(act, link))!!.tag
        // outbid twice on one listing: the newer
        assertEquals(tag("""{"do":"again","lot":10432}"""), tag("""{"do":"again","lot":10432}"""))
        // two buyers' questions, and two offers, are each their own though they lead to the same page
        val mine = "/sell/dashboard"
        assertNotEquals(tag("""{"do":"answer","question":"a","lot":1}""", mine), tag("""{"do":"answer","question":"b","lot":1}""", mine))
        assertNotEquals(tag("""{"do":"offers","offer":8,"lot":1}""", mine), tag("""{"do":"offers","offer":9,"lot":1}""", mine))
    }

    @Test fun whereEachButtonGoes() {
        for (kind in AlertAct.Kind.entries) assertTrue("$kind", words.of(kind).isNotEmpty())
        assertEquals("Bid again", words.of(AlertAct.Kind.Again).single().label)
        val lot = 5L
        fun go(kind: AlertAct.Kind, press: AlertPress, offer: Long? = null) = Route.acting(AlertAct(kind, lot = lot, offer = offer), press)
        assertEquals(Route.Listing(5, AlertStep(AlertPress.Bid)), go(AlertAct.Kind.Again, AlertPress.Bid))
        assertEquals(Route.Listing(5, AlertStep(AlertPress.Accept)), go(AlertAct.Kind.Offer, AlertPress.Accept))
        assertEquals(Route.Listing(5, AlertStep(AlertPress.Decline)), go(AlertAct.Kind.Counter, AlertPress.Decline))
        assertEquals(Route.MyListing(5, AlertStep(AlertPress.Counter, 9)), go(AlertAct.Kind.Offers, AlertPress.Counter, 9))
        // what's typed is sent, not opened; and a button only does what its alert's about
        assertNull(go(AlertAct.Kind.Answer, AlertPress.Write))
        assertNull(go(AlertAct.Kind.Again, AlertPress.Accept))
        assertNull(go(AlertAct.Kind.Offers, AlertPress.Accept))
        assertNull(Route.acting(AlertAct(AlertAct.Kind.Bid), AlertPress.Bid))
        // every button there is either opens something or is typed in
        for (kind in AlertAct.Kind.entries) for (b in words.of(kind)) assertEquals("$kind ${b.press}", b.press != AlertPress.Write, go(kind, b.press, 9) != null)
    }

    /** Pressed twice, it's asked twice; put away and opened again, it's the same screen. */
    @Test fun aStepIsPartOfWhereYouAre() {
        val route = Route.MyListing(5, AlertStep(AlertPress.Counter, 9))
        assertNotEquals(route.pressed(1), route.pressed(2))
        assertNotEquals(route.pressed(1).key, route.pressed(2).key)
        assertEquals(Route.MyListing(5), route.pressed(2).page)
        assertEquals(Tab.Account, route.home)
        for (r in listOf(route.pressed(3), Route.Listing(10432, AlertStep(AlertPress.Bid, time = 4)), Route.Listing(10432))) assertEquals(r, Route.from(r.key))
        assertEquals(Route.Listing(10432), Route.from("lot:10432|Fly||1"))
        assertEquals(Route.Balance, Route.Balance.pressed(1))
    }

    private class Net(private val answer: (String) -> Pair<Int, String>) : Interceptor {
        val sent = mutableListOf<String>()
        override fun intercept(chain: Interceptor.Chain): Response {
            val r = chain.request()
            val body = Buffer().also { r.body?.writeTo(it) }.readUtf8()
            sent += "${r.method} ${r.url.encodedPath} $body"
            val (status, text) = answer(body)
            if (status == 0) throw IOException("no connection")
            return Response.Builder().request(r).protocol(Protocol.HTTP_2).code(status).message("").body(text.toResponseBody("application/json".toMediaType())).build()
        }
    }

    private fun api(net: Net) =
        TyrebiterApi("https://tyrebiter.example", OkHttpClient.Builder().addInterceptor(net).build(), auth = Auth(MemoryTokenStore(Tokens("a1", "r1"))))

    @Test fun whatsTypedInOneIsSent() = runBlocking {
        val net = Net { 200 to "{}" }
        val question = AlertAct(AlertAct.Kind.Answer, lot = 1, question = "q-1")
        assertEquals(AlertSaid(true, null, "Your answer's on the listing."), api(net).answerAlert(question, "  It does, yes. ", words))
        assertEquals(AlertSaid(true, null, "Sent."), api(net).answerAlert(AlertAct(AlertAct.Kind.Reply, chat = 9), "Is Saturday all right?", words))
        assertEquals(
            listOf("""POST /api/seller/questions {"id":"q-1","answer":"It does, yes."}""", """POST /api/chats/9 {"op":"send","body":"Is Saturday all right?"}"""),
            net.sent,
        )
        // nothing typed is never sent
        assertEquals("There was nothing to send.", api(net).answerAlert(question, "  \n", words).body)
        assertEquals(2, net.sent.size)
    }

    @Test fun whyOneDidntGo() = runBlocking {
        val question = AlertAct(AlertAct.Kind.Answer, lot = 1, question = "q-1")
        // the API's own words, with what they wrote
        val refused = api(Net { 400 to """{"error":"That question has been answered already."}""" }).answerAlert(question, "It does, yes.", words)
        assertEquals(AlertSaid(false, "Your answer didn't go", "That question has been answered already. You wrote: “It does, yes.”"), refused)
        val out = api(Net { 0 to "" }).answerAlert(AlertAct(AlertAct.Kind.Reply, chat = 9), "Yes", words)
        assertEquals(AlertSaid(false, "Your message didn't go", "${ApiFailure.OFFLINE} You wrote: “Yes”"), out)
        // logged out since: where to
        val gone = api(Net { 401 to """{"error":"Log in again.","code":"signed_out"}""" }).answerAlert(question, "Yes", words)
        assertEquals("Log in to Tyrebiter, then answer it there. You wrote: “Yes”", gone.body)
        val all = cases.getValue("alertFailed").jsonArray.map { it.jsonObject }
        assertTrue(all.size >= 4)
        for (c in all) {
            fun s(k: String) = c.getValue(k).jsonPrimitive.content
            val said = words.failed(if (s("act") == "answer") AlertAct.Kind.Answer else AlertAct.Kind.Reply, s("why"), s("text"))
            val want = c.getValue("out").jsonObject
            assertEquals("$c", AlertSaid(false, want.getValue("title").jsonPrimitive.content, want.getValue("body").jsonPrimitive.content), said)
        }
    }

    /** The step waits till the price is as it is now, then it's asked for once, and gone if there's no box to take it. */
    @Test fun aStepIsAskedOnce() = runBlocking {
        fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
        val net = Net { 200 to fixture("live.json") }
        val model = BidModel(api(net), TyrebiterApi.parseListing(fixture("lot.json")), { Instant.parse("2026-12-18T02:00:00Z") }, AlertPress.Bid)
        assertNull(model.asked)
        val asking = launch { model.ask() }
        withTimeout(5_000) { while (model.asked == null) delay(5) }
        assertEquals(AlertPress.Bid, model.asked)
        assertTrue(net.sent.first(), net.sent.first().startsWith("GET /api/lots/") && net.sent.first().contains("/live"))
        asking.join()
        assertNull(model.asked)
        model.ask()
        assertNull(model.asked)
    }

    @Test fun whatsUnderTheIcon() {
        assertEquals(listOf("search", "watchlist", "listings", "sell"), shared.words.shortcuts.keys.toList())
        assertEquals(ShortcutWords("Watchlist", "What you're watching and bidding on"), shared.words.shortcuts["watchlist"])
        assertEquals(listOf(Route.Search, Route.Watchlists, Route.MyListings()), listOf("search", "watchlist", "listings").map(Route::held))
        assertTrue(Route.held("sell") is Route.ListItem)
        assertNull(Route.held("fly"))
    }
}
