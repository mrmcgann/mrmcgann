package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BidAnswer
import au.com.tyrebiter.app.data.BidDraft
import au.com.tyrebiter.app.data.BidSide
import au.com.tyrebiter.app.data.Bidding
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Bidding, both ways (migration 154), word for word and dollar for dollar with the website (src/lib/bidding.ts, through
 * tests/fixtures/words/app.json): what a bid box starts at, says, refuses and asks, for each side of a listing. The iPhone
 * kit's BiddingTests read the same cases.
 */
class BiddingTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val words = Bidding(shared.words.buy.bidding)
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun JsonObject.yes(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true
    private fun side(s: JsonObject) = BidSide(
        s.num("bid") ?: 0.0, (s.num("bids") ?: 0.0).toInt(), s.num("start") ?: 0.0, s.yes("reserve"), s.num("buyNow"), s.yes("leading"), s.num("max"), s.yes("auto"),
    )

    @Test fun everySideOfAListing() {
        val all = list("bidding")
        assertTrue(all.size >= 20)
        for (c in all) {
            val s = side(c.getValue("s").jsonObject)
            assertEquals("$s", c.num("next")!!, s.next, 0.0)
            assertEquals("$s", c.num("most")!!, s.most, 0.0)
            assertEquals("$s", c.yes("either"), s.either)
            assertEquals("$s", c.str("front"), words.front(s))
            assertEquals("$s", c.str("tag"), words.tag(s))
            for (p in c.getValue("picks").jsonArray.map { it.jsonObject }) {
                val picked = (p["picked"] as? JsonPrimitive)?.booleanOrNull
                assertEquals("$s $picked", p.yes("auto"), s.isAuto(picked))
            }
            val ways = c.getValue("ways").jsonArray.map { it.jsonObject }
            assertEquals(2, ways.size)
            for (w in ways) {
                val auto = w.yes("auto")
                assertEquals("$s $auto", w.num("start")!!, s.starts(auto), 0.0)
                assertEquals("$s $auto", w.num("least")!!, s.least(auto), 0.0)
                assertEquals("$s $auto", w.str("hint"), words.hint(s, auto))
                assertEquals("$s $auto", w.str("button"), words.button(s, auto))
                for (a in w.getValue("amounts").jsonArray.map { it.jsonObject }) {
                    val n = a.num("n")!!
                    assertEquals("$s $auto $n", a.str("problem"), words.problem(s, n, auto))
                    val k = a["check"] as? JsonObject ?: continue
                    assertEquals(
                        "$s $auto $n",
                        Bidding.Check(k.str("title")!!, k.str("lead")!!, k.str("pay")!!, k.str("go")!!, k.str("spare"), k.str("sure")),
                        words.check(s, "2018 Toyota HiLux SR5", n, auto),
                    )
                }
            }
        }
        for (c in list("bidYours")) assertEquals("$c", c.str("out"), words.yours(c.num("max")!!, c.yes("auto")))
    }

    @Test fun howItWent() {
        val all = list("bidDone")
        assertEquals(48, all.size)
        for (c in all) {
            val d = c.getValue("d").jsonObject
            val (ok, text) = words.done(json.decodeFromJsonElement(BidAnswer.serializer(), d), d.num("max")!!, d.yes("auto"))
            val out = c.getValue("out").jsonObject
            assertEquals("$d", out.str("text"), text)
            assertEquals("$d", out.yes("ok"), ok)
        }
    }

    @Test fun theAmount() {
        var s = BidSide(500.0, 4, 100.0)
        var d = BidDraft()
        // the next bid until they type one
        assertTrue(d.amount(s) == "505" && !d.auto(s))
        s = s.copy(bid = 510.0)
        d = d.keep(s)
        assertEquals("515", d.amount(s))
        d = d.type("600")
        s = s.copy(bid = 550.0)
        d = d.keep(s)
        assertEquals(600.0, d.typed(s), 0.0)
        s = s.copy(bid = 650.0)   // it's been passed
        d = d.keep(s)
        assertEquals("655", d.amount(s))
        // held while they confirm it, whatever anyone else bids
        d = d.hold(s)
        s = s.copy(bid = 700.0)
        d = d.keep(s)
        assertEquals(655.0, d.typed(s), 0.0)
        d = d.back(s)
        assertEquals("705", d.amount(s))
        // an auto-bid they have already is on; in front, that's all there is, starting at the one they have
        s = s.copy(max = 690.0, auto = true)
        assertTrue(d.auto(s))
        d = d.pick(false)
        assertFalse(d.auto(s))
        s = s.copy(leading = true, max = 900.0)
        assertTrue(d.auto(s) && d.amount(s) == "900")
        assertTrue(BidDraft.digits("$1,250") == 1250.0 && BidDraft.digits("") == 0.0)
    }

    @Test fun theLimit() {
        assertTrue(BidSide.limit(500.0) == 5000.0 && BidSide.limit(0.0) == 1000.0 && BidSide.limit(99.0) == 1000.0 && BidSide.limit(24_950.0) == 249_500.0)
    }

    @Test fun fromTheWatchlist() {
        val item = TyrebiterApi.parseWatchlist(
            """{"items":[{"id":901,"title":"Winch","status":"live","method":"auction","start_price":100,"current_bid":400,"bid_count":5,"has_reserve":true,"reserve_met":false,"buy_now_price":900,"leader":"Lusa Tino","mask":"Lusa Tino","my_max":450,"my_auto":true,"watched":true}]}""",
        ).items.single()
        assertEquals(BidSide(400.0, 5, 100.0, reserve = true, buyNow = 900.0, leading = true, max = 450.0, auto = true), item.bidSide())
        assertTrue(!item.copy(side = item.side.copy(mask = null)).bidSide().leading && !item.copy(side = item.side.copy(leader = "Oure Snavi")).bidSide().leading)
    }
}
