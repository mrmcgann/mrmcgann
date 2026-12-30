package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.BalanceRules
import au.com.tyrebiter.app.data.Details
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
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
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * The website's own sums and sentences for members (tests/fixtures/words/app.json, written from src/lib by
 * api/tools/export-shared.mjs), word for word. The iPhone app's tests read the same cases.
 */
class MemberWordsTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val now = Instant.parse(cases.getValue("now").jsonPrimitive.content)
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun JsonObject.bool(k: String) = (this[k] as? JsonPrimitive)?.booleanOrNull == true

    @Test fun money() {
        assertTrue(list("money").size > 30)
        for (c in list("money")) {
            val n = c.num("n")!!
            val got = if (c.bool("auto")) MemberWords.moneyAuto(n) else MemberWords.money(n, c.bool("cents"))
            assertEquals("money($n)", c.str("out"), got)
        }
    }

    @Test fun times() {
        for (c in list("ago")) assertEquals("ago ${c.str("iso")}", c.str("out"), MemberWords.ago(c.str("iso"), now))
        for (c in list("dateTime")) assertEquals(c.str("out"), MemberWords.dateTime(c.str("iso")))
        for (c in list("dateLong")) assertEquals(c.str("out"), MemberWords.dateLong(c.str("iso")))
        for (c in list("day")) assertEquals(c.str("out"), MemberWords.day(c.str("iso")))
        assertEquals(21, list("dateTime").size)
    }

    @Test fun account() {
        for (c in list("maskMobile")) assertEquals(c.str("out"), MemberWords.maskMobile(c.str("m")))
        for (c in list("accountStatus")) {
            val p = c.getValue("profile").jsonObject
            val balance = (p["balance"] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.let { if (it.isString) it.content.toDoubleOrNull() else it.doubleOrNull }
            val (title, body) = MemberWords.accountStatus(p.bool("details_done"), p.bool("mobile_verified"), balance, c.num("missing")!!.toInt(), c.num("min")!!)
            assertEquals(c.str("title"), title)
            assertEquals(c.str("body"), body)
        }
        for (c in list("suspended")) assertEquals(c.str("out"), MemberWords.suspendedLine(c.str("reason")))
        for (c in list("joinSteps")) {
            val steps = MemberWords.joinSteps(c.num("min")!!)
            val want = c.getValue("steps").jsonArray.map { it.jsonObject }
            assertEquals(want.size, steps.size)
            steps.zip(want).forEach { (s, w) ->
                assertEquals(w.num("n")!!.toInt(), s.n)
                assertEquals(w.str("title"), s.title)
                assertEquals(w.str("detail"), s.detail)
            }
        }
    }

    /** Personal and business memberships (migration 87): My Tyrebiter's line, List an item's, what a profile says and what joining sends. */
    @Test fun memberships() {
        val words = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words.account.membership
        assertEquals(listOf("personal", "business"), words.kinds.map { it.value })
        assertTrue(words.switchAgree.isNotEmpty() && words.agreeError.isNotEmpty())
        assertEquals(5, list("membershipLine").size)
        for (c in list("membershipLine")) assertEquals(c.str("out"), MemberWords.membershipLine(c.str("membership"), c.str("since"), words))
        assertEquals(3, list("sellingAsLine").size)
        for (c in list("sellingAsLine")) assertEquals(c.str("out"), MemberWords.sellingAsLine(c.str("name"), words))
        val business = TyrebiterApi.json.decodeFromString(Profile.serializer(),
            """{"id":"u1","membership":"business","business_since":"2026-12-21T01:00:00Z","gst_registered":true,"company_name":"Mel Motors"}""")
        assertTrue(business.isBusiness && business.gstRegistered && business.businessSince != null && Details.of(business).company == "Mel Motors")
        val personal = TyrebiterApi.json.decodeFromString(Profile.serializer(), """{"id":"u2"}""")
        assertTrue(!personal.isBusiness && !personal.gstRegistered && "membership" !in Details.of(personal).json())
        val joining = Details(business = true, company = "Mel Motors", gst = true).json()
        assertEquals("business", joining.str("membership"))
        assertEquals("Mel Motors", joining.str("company"))
        assertTrue(joining.bool("gst"))
    }

    @Test fun watchlist() {
        val buy = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText()).words.buy
        val asking = buy.asking
        assertTrue(list("watchState").size > 100 && list("watchState").any { it.getValue("lot").jsonObject.str("method") == "classified" })
        assertTrue(list("watchState").count { it.getValue("lot").jsonObject.str("method") == "buynow" } >= 12)
        // the board's own defaults are the website's words
        assertTrue(buy.buyOnly["label"] == "Buy Now" && buy.buyOnly["type"] == "Buy Now only" && asking["label"] == "Asking price")
        for (c in list("watchState")) {
            val l = c.getValue("lot").jsonObject
            val s = MemberWords.watchState(l.str("status") ?: "", l.str("ends_at"), l.num("my_max"), l.str("leader"), l.str("winner"), l.str("mask"), l.str("invoice_id"), now,
                method = l.str("method"), soldPrice = l.num("sold_price"), askingLabel = asking["label"], buyLabel = buy.buyOnly["label"])
            assertEquals("$l", c.str("k"), s.k)
            assertEquals("$l", c.str("t"), s.t)
            assertEquals("$l", c.str("tone"), s.tone)
            assertEquals(c.str("result"), MemberWords.watchResult(l.str("status") ?: "", s.k, l.num("sold_price"), l.num("current_bid"), method = l.str("method"), buyType = buy.buyOnly["type"]))
        }
        for (c in list("watchSummary")) {
            val n = c.getValue("counts").jsonObject
            assertEquals(c.str("out"), MemberWords.watchSummary(n.num("total")!!.toInt(), n.num("live")!!.toInt(), n.num("soon")!!.toInt(), n.num("winning")!!.toInt(), n.num("outbid")!!.toInt()))
        }
        for (c in list("outbidOn")) assertEquals(c.str("out"), MemberWords.outbidOn(c.num("n")!!.toInt()))
        for (c in list("reserveTag")) assertEquals(c.str("out"), MemberWords.reserveTag(c.bool("has_reserve"), c.bool("reserve_met")).first)
        for (c in list("removed")) assertEquals(c.str("out"), MemberWords.removed(c.str("title") ?: ""))
        val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
        for (c in list("remind")) {
            val hours = c.num("hours")?.toInt()
            val option = c.str("option")
            if (option != null) assertEquals(option, MemberWords.remindOption(hours, c.str("label") ?: ""))
            else assertEquals(c.str("label"), MemberWords.remindLabel(hours, shared.words.remind.choices))
        }
    }

    @Test fun alerts() {
        assertEquals(168, list("alertOn").size)
        for (c in list("alertOn")) {
            val prefs = (c["prefs"] as? JsonObject)?.mapValues { (_, v) -> (v as JsonObject).mapNotNull { (k, b) -> (b as? JsonPrimitive)?.booleanOrNull?.let { k to it } }.toMap() }
            assertEquals("$c", c.bool("out"), MemberWords.alertOn(prefs, c.str("kind") ?: "", c.str("ch") ?: "", c.bool("market")))
        }
    }

    @Test fun balance() {
        for (c in list("balance")) {
            val settings = (c["settings"] as? JsonObject)?.let { o -> o.mapValues { it.value } } as Map<String, JsonElement>?
            val r = BalanceRules(settings)
            val want = c.getValue("rules").jsonObject
            assertEquals(want.num("minTopup")!!, r.minTopup, 0.0)
            assertEquals(want.num("maxTopup")!!, r.maxTopup, 0.0)
            assertEquals(want.num("feeRate")!!, r.feeRate, 0.0)
            assertEquals(want.num("feeMin")!!, r.feeMin, 0.0)
            assertEquals(want.num("withdrawalFee")!!, r.withdrawalFee, 0.0)
            assertEquals(want.num("minWithdrawal")!!, r.minWithdrawal, 0.0)
            assertEquals(c.num("minWithdrawal")!!, r.leastWithdrawal, 0.0)
            assertEquals(c.str("authenticate"), r.authenticateLine)
            assertEquals(c.str("feeLine"), r.feeLine)
            assertEquals(c.str("withdraw"), r.withdrawLine)
            for (f in (c.getValue("fees") as JsonArray).map { it.jsonObject }) {
                val amount = f.num("amount")!!
                assertEquals("fee $amount", f.num("fee")!!, r.fee(amount), 0.0)
                assertEquals("payout $amount", f.num("payout")!!, r.payout(amount), 0.0)
            }
            // in debt, the least a top-up can be is what's owed (migration 133)
            for (l in (c["least"] as? JsonArray ?: JsonArray(emptyList())).map { it.jsonObject }) {
                val balance = l.num("balance")
                assertEquals("least $balance", l.num("out")!!, r.least(balance), 0.0)
            }
        }
        for (c in list("gstMonth")) assertEquals(c.str("out"), MemberWords.gstMonthName(c.str("month") ?: ""))
    }
}
