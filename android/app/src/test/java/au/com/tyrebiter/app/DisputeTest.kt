package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.DisputeForm
import au.com.tyrebiter.app.data.DisputeLines
import au.com.tyrebiter.app.data.DisputeMessage
import au.com.tyrebiter.app.data.DisputeParty
import au.com.tyrebiter.app.data.DisputeSale
import au.com.tyrebiter.app.data.DisputeView
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.addToDispute
import au.com.tyrebiter.app.data.closeDispute
import au.com.tyrebiter.app.data.dispute
import au.com.tyrebiter.app.data.disputeForm
import au.com.tyrebiter.app.data.disputePicture
import au.com.tyrebiter.app.data.fileDispute
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A dispute report (migration 96), as the website's pages have it: the form and the report as the API gives them
 * (tests/fixtures/api/dispute-form.json, dispute.json for its buyer and dispute-closed.json for its seller once it's closed),
 * the lines word for word with the website's (tests/fixtures/words/app.json's disputeWhen, reasonWhy, disputeFrom, partyName
 * and disputeFacts), what's checked before it's sent, and the calls. The iPhone kit's DisputeTests are the same.
 */
class DisputeTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val w = shared.words.buy.dispute
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun theLinesReadAsTheWebsites() {
        for (c in list("disputeWhen")) assertEquals("$c", c.str("out"), DisputeLines.whenSaid(c.str("iso")))
        for (c in list("reasonWhy")) assertEquals("$c", c.str("out"), DisputeLines.why(c.str("problem")))
        assertEquals(7, list("disputeFrom").size)
        for (c in list("disputeFrom")) {
            val m = json.decodeFromJsonElement(DisputeMessage.serializer(), c.getValue("m"))
            assertEquals("$c", c.str("out"), DisputeLines.from(m.role, m.to, m.mine, w))
        }
        for (c in list("partyName")) {
            val p = (c["p"] as? JsonObject)?.let { json.decodeFromJsonElement(DisputeParty.serializer(), it) }
            assertEquals("$c", c.str("out"), DisputeLines.party(p))
        }
        assertEquals(5, list("disputeFacts").size)
        for (c in list("disputeFacts")) {
            val sale = json.decodeFromJsonElement(DisputeSale.serializer(), c.getValue("sale"))
            val out = c.getValue("out").jsonArray.map { it.jsonObject }.map { it.str("label") to it.str("says") }
            assertEquals("$c", out, DisputeLines.facts(sale, c.str("seller") == "true", w).map { (label, says) -> label to says })
        }
        assertEquals("Filed on 21 December", w["filedOn", mapOf("day" to "21 December")])
        assertEquals("It's faulty", w.reason("faulty")?.label)
        assertEquals("other", w.reason("nope")?.key)
        assertTrue(w.outcomeWords("sorted").startsWith("It's been sorted out") && w.outcomeWords("nope").isEmpty())
    }

    @Test fun whatsCheckedBeforeItsSent() {
        assertEquals(w.problems["report"], w.textProblem("It's broken.", first = true))
        // spaces typed to fill it up don't count
        assertEquals(w.problems["report"], w.textProblem("It's    broken          ", first = true))
        assertNull(w.textProblem("It doesn't charge, and they won't answer.", first = true))
        assertEquals(w.problems["reply"], w.textProblem(" ", first = false))
        assertNull(w.textProblem("OK", first = false))
        assertEquals(w.problems["long"], w.textProblem("x".repeat(w.limits.max + 1), first = false))
        assertTrue(w.limits.pictures == 5 && w.limits.pictureBytes == 2 * 1024 * 1024)
    }

    @Test fun theApisAnswersDecode() {
        val f = json.decodeFromString(DisputeForm.serializer(), fixture("dispute-form.json"))
        assertTrue(f.ref == "TB-100042" && f.open == null && f.reasons.size == 6)
        assertEquals("From Monday 21 December, 7 days after you paid, if it hasn't arrived.", DisputeLines.why(f.reasons.first { it.key == "not_arrived" }.problem))
        assertNull(f.reasons.first { it.key == "faulty" }.problem)
        val v = json.decodeFromString(DisputeView.serializer(), fixture("dispute.json"))
        assertFalse(v.isSeller || v.closed)
        assertEquals("Westside Trucks Pty Ltd (Wes Ward)", DisputeLines.party(v.other))
        assertEquals(listOf("You", "The seller", "Tyrebiter (to the buyer only)"), v.messages.map { DisputeLines.from(it.role, it.to, it.mine, w) })
        assertEquals(listOf(501L, 502L, 503L), v.pictures.map { it.id })
        assertTrue(v.can.add && v.can.sorted && v.reviewBy == "2026-12-30")
        assertEquals("\$215 · Courier Australia-wide", DisputeLines.facts(v.sale, false, w).first().second)
        val c = json.decodeFromString(DisputeView.serializer(), fixture("dispute-closed.json"))
        assertTrue(c.isSeller && c.closed && !c.can.add && c.outcome == "sorted" && c.outcomeNote == "The seller sent a replacement, and the buyer has it.")
        assertEquals("Tia Tester", DisputeLines.party(c.other))
        // what our team wrote to the buyer alone isn't the seller's to read
        assertEquals(listOf("The buyer", "You"), c.messages.map { DisputeLines.from(it.role, it.to, it.mine, w) })
        assertEquals("24 December, 11:00 am · Tracking number: 33ABC1234567 (Australia Post).", DisputeLines.facts(c.sale, true, w).first { it.first == w["sent"] }.second)
    }

    @Test fun theCalls() = runBlocking {
        val fake = FakeApi { r ->
            when (r.method to r.path) {
                "GET" to "/api/purchases/inv/dispute" -> 200 to fixture("dispute-form.json")
                "GET" to "/api/disputes/31" -> 200 to fixture("dispute.json")
                "GET" to "/api/disputes/31/pictures/501" -> 200 to "JPEG"
                "POST" to "/api/disputes" -> 200 to """{"ok":true,"id":31,"pictures":"Each picture can be up to 2 MB."}"""
                "POST" to "/api/disputes/31" -> 200 to """{"ok":true,"message":104,"pictures":null}"""
                else -> 404 to """{"error":"We couldn't find that dispute report."}"""
            }
        }
        val api = fake.api()
        assertEquals(6, api.disputeForm("inv").reasons.size)
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte())
        val sent = api.fileDispute("inv", "faulty", "It doesn't charge, and they won't answer.", listOf(jpeg, jpeg))
        // filed, though a picture couldn't be kept
        assertTrue(sent.id == 31L && sent.pictures == "Each picture can be up to 2 MB.")
        val form = fake.requests.last().body.orEmpty()
        assertTrue(listOf("name=\"invoiceId\"", "name=\"reason\"", "name=\"body\"", "filename=\"picture-1.jpg\"", "filename=\"picture-2.jpg\"").all { it in form })
        assertEquals(3, api.dispute(31).messages.size)
        assertEquals("JPEG", api.disputePicture(31, 501).decodeToString())
        assertNull(api.addToDispute(31, "Here's the sheet.", listOf(jpeg)).pictures)
        assertTrue("name=\"op\"" in fake.requests.last().body.orEmpty())
        api.closeDispute(31)
        assertEquals("sorted", fake.requests.last().str("op"))
        val gone = failure { api.dispute(7) }
        assertTrue(gone.status == 404 && gone.message == w["notFound"])
    }

    @Test fun theirScreensAndLinks() {
        assertEquals(Route.Dispute(31), Route.fromLink("/account/disputes/31"))
        assertEquals(Route.FileDispute("5a0c"), Route.fromLink("https://tyrebiter.com.au/account/invoices/5a0c/dispute"))
        assertEquals(Route.Purchase("5a0c"), Route.fromLink("/account/invoices/5a0c"))
        assertNull(Route.fromLink("/account/disputes/nope"))
        for (r in listOf(Route.Dispute(31), Route.Dispute(31, picturesKept = false), Route.FileDispute("5a0c"))) {
            assertEquals(r, Route.from(r.key))
            assertEquals(Tab.Account, r.home)
        }
    }
}
