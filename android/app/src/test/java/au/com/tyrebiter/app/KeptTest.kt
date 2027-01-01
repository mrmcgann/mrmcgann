package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Birthday
import au.com.tyrebiter.app.data.Cashout
import au.com.tyrebiter.app.data.Details
import au.com.tyrebiter.app.data.SellerAccount
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Withdrawal
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * What we keep and what we don't (migrations 181 and 183): when a date of birth's asked for, a cash-out that waits, and an account that's
 * changed since somebody bought, word for word with the website's (tests/fixtures/words/app.json's sameName, newName, cashoutLines and
 * accountNote cases). The iPhone kit's KeptTests read the same.
 */
class KeptTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject?.str(k: String) = (this?.get(k) as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject?.yes(k: String) = (this?.get(k) as? JsonPrimitive)?.booleanOrNull == true

    @Test fun aDateOfBirthIsAskedForOnceAndWhenTheNameChanges() {
        assertEquals(9, list("sameName").size)
        assertEquals(6, list("newName").size)
        for (c in list("sameName")) assertEquals("$c", c.yes("out"), Birthday.sameName(c.str("a"), c.str("b")))
        for (c in list("newName")) {
            val p = c["p"] as? JsonObject
            assertEquals("$c", c.yes("out"), Birthday.newName(p.yes("details_done"), p.str("first_name"), p.str("last_name"), c.str("first").orEmpty(), c.str("last").orEmpty()))
        }
        // what's sent: one only when it's given
        val d = Details(firstName = "Mel")
        assertFalse("dob" in d.json())
        assertEquals("1990-01-02", d.copy(dob = "1990-01-02").json().str("dob"))
        assertTrue(Birthday.asked(null, d, refused = false) && Birthday.asked(null, d, refused = true) && !Birthday.renames(null, d))
        val w = shared.words.account.birthday
        assertTrue(w["label"] == "Date of birth" && "We don't keep it" in w["hint"] && w["renamed"].isNotEmpty())
    }

    @Test fun aCashOutSaysWhyItWaits() {
        val words = shared.words.balance.cashout
        assertEquals(9, list("cashoutLines").size)
        for (c in list("cashoutLines")) {
            val w = c["w"] as? JsonObject
            val want = (c["out"] as JsonArray).map { (it as JsonPrimitive).content }
            assertEquals("$c", want, Cashout.lines(w.str("wait_until"), w.str("wait_why"), w.yes("held"), Instant.parse(c.str("now")), words))
        }
        val out = json.decodeFromString(
            Withdrawal.serializer(),
            """{"id": 4, "payout": 25.9, "status": "requested", "account": "•••678", "wait_until": "2027-01-05T05:15:00Z", "wait_why": "reset", "held": true}""",
        )
        assertTrue(out.waitUntil == "2027-01-05T05:15:00Z" && out.waitWhy == "reset" && out.held)
    }

    @Test fun anAccountThatsChangedSaysSoBeforeItsPaid() {
        val words = shared.words.buy.purchase
        assertEquals(6, list("accountNote").size)
        for (c in list("accountNote")) {
            val p = c["pay"] as? JsonObject ?: continue
            assertEquals("$c", c.str("out"), json.decodeFromJsonElement(SellerAccount.serializer(), p).note(words))
        }
    }
}
