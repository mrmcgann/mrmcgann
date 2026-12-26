package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.PlanAnswer
import au.com.tyrebiter.app.data.PriceTestLines
import au.com.tyrebiter.app.data.PriceTestSaw
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.planViewOf
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

/**
 * Price tests (migration 145): the plan picker's line about a member's test prices and the usual price beside one, word
 * for word with the website's (tests/fixtures/words/app.json's priceTestLine and usualLine cases), and the plan picker's
 * answer with the usual prices and what it says. The iPhone kit's PriceTestTests read the same.
 */
class PriceTestTest {
    private val json = TyrebiterApi.json
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull
    private fun JsonObject.num(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.doubleOrNull
    private fun saw(j: JsonElement?): PriceTestSaw? = (j as? JsonObject)?.let { json.decodeFromJsonElement(PriceTestSaw.serializer(), it) }

    @Test fun theLinesAreTheWebsites() {
        val words = shared.words.sell.priceTest
        assertEquals(5, list("priceTestLine").size)
        for (c in list("priceTestLine")) assertEquals("$c", c.str("out"), PriceTestLines.line(saw(c["t"]), words))
        assertEquals(7, list("usualLine").size)
        for (c in list("usualLine")) assertEquals("$c", c.str("out"), PriceTestLines.usual(c.num("price")!!, c.num("usual"), words))
        assertEquals("Why is my price different?", words["why"])
        assertEquals("h-selling", PriceTestLines.helpAnchor(words))
    }

    @Test fun thePlanPickerHasTheUsualPricesAndWhatItSays() {
        val v = planViewOf(json.decodeFromString(PlanAnswer.serializer(), """
            {"lotId":7,"band":0,"packagePrices":{"basic":19,"standard":29,"premium":69},"extraPrices":{"subtitle":5,"highlight":9,"feature":19},
             "usualPackagePrices":{"basic":19,"standard":39,"premium":69},"usualExtraPrices":{"subtitle":5,"highlight":9,"feature":29},
             "test":{"lower":true,"higher":false,"until":null,"untilWords":null,"told":null,"toldWords":null}}
        """.trimIndent()))
        assertEquals(29.0, v.packagePrices["standard"])
        assertEquals(39.0, v.usualPackagePrices?.get("standard"))
        assertEquals(29.0, v.usualExtraPrices?.get("feature"))
        assertEquals(PriceTestSaw(lower = true), v.test)
        val words = shared.words.sell.priceTest
        assertEquals("Usually \$39", PriceTestLines.usual(v.packagePrices["standard"] ?: 0.0, v.usualPackagePrices?.get("standard"), words))
        assertNull(PriceTestLines.usual(v.packagePrices["basic"] ?: 0.0, v.usualPackagePrices?.get("basic"), words))
        // everyone else: no usual prices and nothing to say
        val other = planViewOf(json.decodeFromString(PlanAnswer.serializer(), """{"lotId":7,"usualPackagePrices":null,"usualExtraPrices":null,"test":null}"""))
        assertNull(other.usualPackagePrices)
        assertNull(other.usualExtraPrices)
        assertNull(other.test)
    }
}
