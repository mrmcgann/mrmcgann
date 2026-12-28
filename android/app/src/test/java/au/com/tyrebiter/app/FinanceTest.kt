package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.FinanceEstimate
import au.com.tyrebiter.app.data.FinanceLines
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Partner
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.partners
import au.com.tyrebiter.app.data.sendLead
import au.com.tyrebiter.app.ui.Route
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.abs

/**
 * Finance and insurance, word for word and sum for sum with the website (tests/fixtures/words/app.json, from
 * src/lib/finance.ts, pageWords.ts and partners.ts), and the API's own answers (tests/fixtures/api: partners.json, the
 * seed's sample lenders and insurers; lot-finance.json, a listing with its finance estimate). The iPhone app's tests read
 * the same cases.
 */
class FinanceTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull || it.isString }?.doubleOrNull
    private fun JsonObject.flag(k: String) = (this[k] as? JsonPrimitive)?.contentOrNull == "true"
    private fun JsonObject.obj(k: String) = this[k] as? JsonObject

    /** A partner as a case gives it (only the fields the sentences read). */
    private fun partner(j: JsonObject?, kind: String = "finance") = Partner(
        kind = j?.str("kind") ?: kind, name = j?.str("name") ?: "", licence = j?.str("licence"), blurb = j?.str("blurb"),
        commissionNote = j?.str("commission_note"), minAmount = j?.num("min_amount"), maxAmount = j?.num("max_amount"),
        minTermMonths = j?.num("min_term_months"), maxTermMonths = j?.num("max_term_months"),
        establishmentFee = j?.num("establishment_fee"), monthlyFee = j?.num("monthly_fee"),
    )

    @Test fun worksOutALoanTheWebsitesWay() {
        val all = list("loan")
        assertEquals(10, all.size)
        for (c in all) {
            val r = FinanceLines.loan(c.num("amount")!!, c.num("rate")!!, c.num("months")!!, c.str("freq")!!, c.num("balloon")!!, c.num("est")!!, c.num("monthly")!!)
            val out = c.obj("out")!!
            fun near(a: Double, b: Double?) = b != null && abs(a - b) <= 1e-6 * maxOf(1.0, abs(a))
            assertTrue("$c", near(r.perPeriod, out.num("perPeriod")) && near(r.totalPaid, out.num("totalPaid")) && near(r.totalInterest, out.num("totalInterest")))
            assertEquals("$c", out.num("periods"), r.periods.toDouble())
            assertEquals("$c", out.num("fees"), r.fees)
            // and what the page shows: whole dollars
            assertEquals(MemberWords.money(MemberWords.jsRound(out.num("perPeriod")!!), false), MemberWords.money(MemberWords.jsRound(r.perPeriod), false))
        }
    }

    @Test fun theFinancePagesSentences() {
        for (c in list("financeLines")) {
            c.num("id")?.let { assertEquals("$c", c.str("listing"), FinanceLines.listing(it.toLong(), c.flag("buyNow"), c.flag("asking"), c.str("way"))) }
            c.num("n")?.let {
                assertEquals(c.str("years"), FinanceLines.years(it.toInt()))
                assertEquals(c.str("interest"), FinanceLines.interest(it.toInt()))
            }
            if (c["lowest"] != null) assertEquals(c.str("rateHint"), FinanceLines.rateHint(c.flag("lowest")))
            c.str("freq")?.let { assertEquals(c.str("perPeriod"), FinanceLines.perPeriod(it)) }
            c.str("range")?.let { assertEquals(c.str("outside"), FinanceLines.outside(it)) }
            if (c["basisLine"] != null) assertEquals("$c", c.str("basisLine"), FinanceLines.basis(c.str("basis")))
            c.num("insuranceId")?.let { assertEquals(c.str("insuranceListing"), FinanceLines.insuranceListing(it.toLong())) }
        }
    }

    @Test fun eachLendersLines() {
        val all = list("partnerLines")
        assertEquals(4, all.size)
        for (c in all) {
            val p = partner(c.obj("p"))
            assertEquals("$c", c.str("about"), FinanceLines.about(p))
            assertEquals("$c", c.str("range"), FinanceLines.range(p))
            assertEquals("$c", c.str("fees"), FinanceLines.fees(p))
            for (f in c.getValue("fits").jsonArray.map { it.jsonObject }) {
                assertEquals("$f", f.flag("out"), FinanceLines.fits(p, f.num("amount")!!, f.num("months")!!))
            }
        }
    }

    @Test fun whereThePageStartsAndItsLinks() {
        for (c in list("financeStart")) {
            val lot = c.obj("lot")?.let { j ->
                FinanceLines.PriceOf(j.str("method"), j.num("asking_price"), j.num("start_price"), j.num("buy_now_price"), j.num("current_bid"))
            }
            assertEquals("$c", c.num("out"), FinanceLines.startPrice(lot, c.str("price")))
        }
        val links = list("financeLinks")
        assertEquals(7, links.size)
        for (c in links) {
            if (c.flag("insurance")) {
                val v = c.obj("v")!!
                assertEquals("$c", c.str("out"), FinanceLines.insuranceLink(c.str("slug")!!, v.str("make")!!, v.str("model")!!, v.str("year")!!, v.str("postcode")!!, c.obj("lot")?.num("id")?.toLong()))
            } else {
                val lot = c.obj("lot")?.let { FinanceLines.LinkLot(it.num("id")!!.toLong(), it.str("make"), it.str("model"), it.num("year")?.toInt()) }
                assertEquals("$c", c.str("out"), FinanceLines.financeLink(c.str("slug")!!, c.num("amount")!!, c.num("months")!!, lot))
            }
        }
    }

    @Test fun whatInsurersPublishAndWhatItsFor() {
        val words = shared.words.finance
        for (c in list("insuranceFeature")) assertEquals("$c", c.str("out"), FinanceLines.feature(c["v"], c.str("key")!!, words))
        assertEquals("Not stated", FinanceLines.feature(null, "x", words))
        for (c in list("insuranceFor")) {
            val lot = c.obj("lot")?.let { it.num("id")!!.toLong() to (it.str("title") ?: "") }
            assertEquals("$c", c.str("out"), FinanceLines.insuranceFor(lot, c.str("year")!!, c.str("make")!!, c.str("model")!!))
            if (lot != null) assertEquals(c.str("listing"), FinanceLines.listingFor(lot.first, lot.second))
        }
    }

    @Test fun askThemToCallMeInTheWebsitesWords() {
        val words = shared.words.finance
        val all = list("consentText")
        assertEquals(14, all.size)
        for (c in all) assertEquals("$c", c.str("out"), FinanceLines.consent(partner(c.obj("p")), c.flag("withVehicle"), words.kindNoun))
        for (c in list("leadWords")) {
            val kind = c.str("kind")
            if (kind != null) {
                assertEquals("$c", c.str("title"), FinanceLines.leadTitle(kind, "Sample Lender A"))
                assertEquals("$c", c.str("sent"), FinanceLines.leadSent("Sample Lender A", kind))
                assertEquals("$c", c.str("send"), FinanceLines.leadSend(kind))
                assertEquals("$c", c.str("postcode"), FinanceLines.leadPostcode(kind, true))
                assertEquals("$c", c.str("postcodeOptional"), FinanceLines.leadPostcode(kind, false))
            } else {
                val name = c.str("name")!!
                assertEquals(c.str("mobile"), FinanceLines.leadMobile(name))
                assertEquals(c.str("direct"), FinanceLines.leadDirect(name))
                assertEquals(c.str("theirPrivacy"), FinanceLines.theirPrivacy(name))
            }
        }
        for (c in list("isPostcode")) assertEquals("$c", c.flag("out"), FinanceLines.isPostcode(c.str("v")!!))
    }

    @Test fun theListingsBoxAndTheLawsWords() {
        val words = shared.words.finance
        for (c in list("financeBox")) {
            val e = c.obj("e")!!
            val est = FinanceEstimate(amount = e.num("amount")!!, months = e.num("months")!!, rate = e.num("rate")!!, basis = e.str("basis")!!)
            assertEquals("$c", c.str("out"), FinanceLines.boxNote(est, c.flag("buyNow"), c.flag("asking"), words.warning, c.str("way")))
        }
        // the comparison rate warning and the referrer notes are the law's words: exported, never retyped
        assertTrue(words.warning.startsWith("WARNING: This comparison rate is true only for the examples given"))
        assertTrue(words.referrer["finance"]!!.contains("doesn't hold an Australian Credit Licence"))
        assertTrue(words.referrer["insurance"]!!.contains("Product Disclosure Statement (PDS) and Target Market Determination (TMD)"))
        assertTrue(words.important.size == 2 && words.covers.size == 3 && words.types.size == 4 && words.types.all { it.size == 2 })
        assertEquals(listOf("agreed_value", "new_car_replacement", "choice_of_repairer", "hire_car", "excess_from", "monthly_payments", "roadside"), words.features.map { it.key })
        assertTrue(words.terms == listOf(1, 2, 3, 4, 5, 6, 7) && words.balloons == listOf(0, 10, 20, 30, 40) && words.freqs == listOf("weekly", "fortnightly", "monthly"))
        assertTrue(words.page("call") == "Ask them to call me" && words.insurance("call") == "Ask them to call me" && words.box["compare"] == "Calculate your rate")
        assertTrue(words.page("sponsored") == "Sponsored" && words.page("na") == "N/A" && words.insurance("pds") == "PDS")
        assertEquals("an insurance quote", words.kindNoun["insurance"])
    }

    @Test fun linksToFinanceAndInsurance() {
        assertEquals(Route.Finance(), Route.fromLink("/finance"))
        assertEquals(Route.Finance(10599), Route.fromLink("/finance?lot=10599"))
        assertEquals(Route.Finance(null, "30000"), Route.fromLink("/finance?price=30000&lot="))
        assertEquals(Route.Finance(), Route.fromLink("/finance?lot=abc"))
        assertEquals(Route.Finance(), Route.fromLink("/finance?lot=-3"))
        assertEquals(Route.Finance(1000), Route.fromLink("/finance?lot=1e3"))
        assertEquals(Route.Insurance(null, "Ford", "Ranger", "2016"), Route.fromLink("https://tyrebiter.com.au/insurance?make=Ford&model=Ranger&year=2016"))
        assertEquals(Route.Insurance(7), Route.fromLink("/insurance?lot=7"))
        // read as the website's URLSearchParams reads them: "+" a space, "%2B" a plus
        assertEquals(Route.Insurance(null, "Land Rover", "Defender 110", null), Route.fromLink("/insurance?make=Land+Rover&model=Defender%20110&year="))
        assertEquals(Route.Insurance(null, "A+B"), Route.fromLink("/insurance?make=A%2BB"))
        assertNull(Route.fromLink("/finance/more"))
        // each keeps itself through the phone turning
        for (r in listOf(Route.Finance(), Route.Finance(10599, "30000"), Route.Insurance(7), Route.Insurance(null, "Land Rover", "Defender 110", "2016"))) assertEquals(r, Route.from(r.key))
    }

    /** The API's own answers, as the app reads them. */
    @Test fun readsThePartnersAndAListingsEstimate() = runBlocking {
        fun saved(name: String) = File("../../tests/fixtures/api/$name").readText()
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/partners" -> 200 to saved("partners.json")
                "/api/lots/10599" -> 200 to saved("lot-finance.json")
                "/api/leads" -> 200 to """{"ref":"LD-104522"}"""
                else -> 404 to """{"error":"Not found"}"""
            }
        }
        val api = fake.api()
        val all = api.partners()
        val lenders = all.filter { it.kind == "finance" }
        val insurers = all.filter { it.kind == "insurance" }
        assertTrue(lenders.size == 3 && insurers.size == 3)
        val a = lenders.first { it.slug == "sample-lender-a" }
        assertTrue(a.rateFrom == 7.49 && a.comparisonRate == 8.12 && a.acceptsLeads && a.referralUrl != null && !a.commissionNote.isNullOrEmpty())
        assertTrue(FinanceLines.fits(a, 25000.0, 60.0) && !FinanceLines.fits(a, 250000.0, 60.0))
        val i = insurers.first { it.slug == "sample-insurer-a" }
        assertTrue(i.pdsUrl != null && i.tmdUrl != null)
        assertEquals("$600", FinanceLines.feature(i.features["excess_from"], "excess_from", null))
        // the listing: its estimate, worked out by the API on its price
        val est = api.lot(10599).bundle.finance
        assertNotNull(est)
        est!!
        assertTrue(est.weekly == 23.0 && est.amount == 5000.0 && est.months == 60.0 && est.rate == 6.99 && est.comparisonRate == 7.85 && est.basis.isNotEmpty())
        // "Ask them to call me": the consent and what's sent, the member's own details being the API's
        val ref = api.sendLead(a.id, "finance", 10599, "4006", JsonObject(mapOf("amount" to JsonPrimitive(20000), "term_months" to JsonPrimitive(60))))
        assertEquals("LD-104522", ref)
        val sent = fake.requests.last { it.path == "/api/leads" }.json!!
        assertTrue(sent.str("partnerId") == a.id && sent.str("kind") == "finance" && sent["lotId"]?.jsonPrimitive?.content == "10599")
        assertTrue(sent.str("consent") == "true" && sent.str("postcode") == "4006" && sent.obj("details")?.str("term_months") == "60")
        assertTrue(sent["name"] == null && sent["mobile"] == null && sent["email"] == null)
    }
}
