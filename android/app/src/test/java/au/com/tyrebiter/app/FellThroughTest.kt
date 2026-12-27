package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.FellThrough
import au.com.tyrebiter.app.data.FellThroughBuyerLines
import au.com.tyrebiter.app.data.FellThroughChoice
import au.com.tyrebiter.app.data.FellThroughOptions
import au.com.tyrebiter.app.data.FellThroughView
import au.com.tyrebiter.app.data.PurchaseDetail
import au.com.tyrebiter.app.data.RefundPaper
import au.com.tyrebiter.app.data.Refunds
import au.com.tyrebiter.app.data.SellerSale
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A sale that falls through, the reference site's way (migration 142), and refunds of our fees: the lines word for word with the
 * website's (tests/fixtures/words/app.json's brisbaneWhen, fellThroughSellerLine, fellThroughBuyerLines,
 * fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem and refundLines cases), the limits shared.json
 * gives, and the seller's sale and the buyer's purchase as the API sends them. The iPhone kit's FellThroughTests read the
 * same.
 */
class FellThroughTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val raw = json.parseToJsonElement(File("src/main/assets/shared.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun JsonObject.obj(k: String) = this[k] as? JsonObject

    private fun view(j: JsonElement?): FellThroughView? = (j as? JsonObject)?.let { json.decodeFromJsonElement(FellThroughView.serializer(), it) }
    private fun options(j: JsonElement?): FellThroughOptions? = (j as? JsonObject)?.let { json.decodeFromJsonElement(FellThroughOptions.serializer(), it) }

    @Test fun theLimitsAreTheWebsites() {
        for (side in listOf("mine", "buy")) {
            val limits = raw.getValue("words").jsonObject.getValue(side).jsonObject.getValue("fellThrough").jsonObject.getValue("limits").jsonObject
            assertEquals(FellThrough.ANSWER_DAYS, (limits["answerDays"] as JsonPrimitive).intOrNull)
            assertEquals(FellThrough.APPLY_DAYS, (limits["applyDays"] as JsonPrimitive).intOrNull)
            assertEquals(FellThrough.NOTE_MAX, (limits["noteMax"] as JsonPrimitive).intOrNull)
            assertEquals(FellThrough.ANSWER_MIN, (limits["answerMin"] as JsonPrimitive).intOrNull)
        }
    }

    @Test fun theLinesAreTheWebsites() {
        val mine = shared.words.mine
        val buy = shared.words.buy.fellThrough
        assertEquals(6, list("brisbaneWhen").size)
        for (c in list("brisbaneWhen")) assertEquals("$c", c.str("out").orEmpty(), FellThrough.whenText(c.str("iso")))
        assertEquals(11, list("fellThroughSellerLine").size)
        for (c in list("fellThroughSellerLine")) {
            assertEquals("$c", c.str("out"), FellThrough.sellerLine(view(c["v"]), Words.instant(c.str("now"))!!, mine.fellThrough))
        }
        assertEquals(10, list("fellThroughBuyerLines").size)
        for (c in list("fellThroughBuyerLines")) {
            val out = c.obj("out")
            val want = out?.let { o ->
                FellThroughBuyerLines(o.str("title").orEmpty(), (o["lines"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(),
                    (o["ask"] as? JsonPrimitive)?.booleanOrNull == true)
            }
            assertEquals("$c", want, FellThrough.buyerLines(view(c["v"]), c.num("total") ?: 0.0, Words.instant(c.str("now"))!!, buy))
        }
        assertEquals(12, list("fellThroughCancelledLine").size)
        for (c in list("fellThroughCancelledLine")) {
            val seller = (c["seller"] as? JsonPrimitive)?.booleanOrNull == true
            assertEquals("$c", c.str("out"), FellThrough.cancelledLine(view(c["v"]), c.str("day"), seller, if (seller) mine.fellThrough else buy))
        }
        assertEquals(4, list("fellThroughChoices").size)
        for (c in list("fellThroughChoices")) {
            val want = (c["out"] as JsonArray).map { it.jsonObject }.map { FellThroughChoice(it.str("reason").orEmpty(), it.str("label").orEmpty(), it.str("from")) }
            assertEquals("$c", want, FellThrough.choices(options(c["o"]), mine.failedReasons, mine.fellThrough))
        }
        assertEquals(6, list("fellThroughNoteProblem").size)
        for (c in list("fellThroughNoteProblem")) {
            assertEquals("$c", c.str("out"), FellThrough.noteProblem(c.str("note").orEmpty(), (c.num("min") ?: 0.0).toInt(), buy))
        }
    }

    @Test fun theRefundLinesAreTheWebsites() {
        val words = shared.words.balance.refunds
        assertTrue(words["title"] == "Refunds of our fees" && words.map("to")["card"] == "Back to your card")
        assertEquals(6, list("refundLines").size)
        for (c in list("refundLines")) {
            val r = c.obj("r")!!
            assertEquals("$c", c.str("where"), Refunds.whereLine(r.str("to").orEmpty(), r.str("status").orEmpty(), words))
            val want = c.obj("paper")?.let { RefundPaper(it.str("kind").orEmpty(), it.str("label").orEmpty()) }
            assertEquals("$c", want, Refunds.paper(r.str("note"), r.str("receipt"), r.str("invoice"), words))
            assertEquals("$c", c.str("why"), Refunds.why(r.str("why").orEmpty(), words))
        }
    }

    @Test fun theSaleAndThePurchaseDecode() {
        // the seller's sale (seller_lot_sale()), with where telling us is up to and what can be told now
        val sale = json.decodeFromString(SellerSale.serializer(), """
            {"invoice": "e1", "ref": "TB-1", "price": 15500, "status": "deposit_paid", "cancel_reason": null,
             "problem": {"id": 7, "reason": "pulled_out", "note": null, "status": "open", "how": null, "paid": false, "auto_at": "2026-12-28T15:27:00Z",
                         "answer": null, "staff_at": null, "relist": null},
             "fall_through": null}
        """)
        assertTrue(sale.problem?.id == 7L && sale.problemOpen && sale.fallThrough == null)
        val words = shared.words.mine.fellThrough
        assertEquals("We've asked your buyer to confirm. If they don't answer, the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time).",
            FellThrough.sellerLine(sale.problem, w = words))
        val fresh = json.decodeFromString(SellerSale.serializer(), """
            {"invoice": "e2", "ref": "TB-2", "price": 100, "status": "paid", "problem": null,
             "fall_through": {"until": "2027-02-03T00:00:00Z", "late": false, "paid": true, "reasons": [{"reason": "agreed", "from": null}]}}
        """)
        assertTrue(fresh.fallThrough?.canTell == true && fresh.fallThrough?.reasons?.map { it.reason } == listOf("agreed"))
        val cancelled = json.decodeFromString(SellerSale.serializer(), """
            {"invoice": "e3", "ref": "TB-3", "price": 100, "status": "cancelled", "cancelled_by": "seller", "cancelled_day": "2026-12-29", "cancel_reason": "agreed",
             "problem": {"id": 8, "reason": "agreed", "status": "approved", "how": "agreed", "relist": 10950}}
        """)
        assertTrue(cancelled.cancelReason == "agreed" && cancelled.problem?.relist == 10950L)
        assertEquals("You told us the sale wasn't going ahead and your buyer agreed, so it was cancelled on Tuesday 29 December.",
            FellThrough.cancelledLine(cancelled.problem, cancelled.cancelledDay, seller = true, w = words))
        // the buyer's purchase carries what the seller said
        val purchase = json.decodeFromString(PurchaseDetail.serializer(), """
            {"purchase": {"id": "inv-9", "ref": "TB-9", "lot_id": 10900, "status": "deposit_paid", "price": 289},
             "lot": {"title": "Bosch alternator"}, "contacts": {"total": 289},
             "problem": {"id": 7, "reason": "no_pay", "note": "Nothing in my account", "status": "open", "paid": false, "auto_at": "2026-12-28T15:27:00Z"}}
        """)
        val lines = FellThrough.buyerLines(purchase.problem, purchase.toPay, w = shared.words.buy.fellThrough)!!
        assertTrue(lines.ask)
        assertEquals(listOf("The seller says your payment hasn't arrived.", "They say: \"Nothing in my account.\"",
            "If that's right, you don't need to do anything: the sale is cancelled at 1:27am on Tuesday 29 December (Brisbane time). If you still want it, tell us before then."),
            lines.lines)
        // the seller confirming the payment closes what they told us: neither side's lines show it
        val paid = view(json.parseToJsonElement("""{"id": 9, "reason": "no_pay", "status": "rejected", "how": "paid", "decision_note": "The seller confirmed the payment"}"""))
        assertNull(FellThrough.sellerLine(paid, w = words))
        assertNull(FellThrough.buyerLines(paid, 100.0, w = shared.words.buy.fellThrough))
    }
}
