package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.CategoryIdea
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TitleSays
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.filledFrom
import au.com.tyrebiter.app.data.filledIn
import au.com.tyrebiter.app.data.offerTitle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * A category from a listing's title (register section 105): what the API answers, what it fills in on the next step (the
 * website's fillFromTitle() and offerTitle(), word for word: tests/fixtures/words/app.json), and the words both apps ship
 * with. The iPhone kit's TitleIdeasTests read the same.
 */
class TitleIdeasTest {
    private val json = TyrebiterApi.json
    private val sell = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject.getValue("sell").jsonObject
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = sell.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.map(key: String) = getValue(key).jsonObject.mapValues { it.value.jsonPrimitive.content }

    @Test fun whatTheApiSaysAboutATitle() {
        val says = json.decodeFromString(TitleSays.serializer(), File("../../tests/fixtures/api/listing-category.json").readText())
        assertEquals(listOf(CategoryIdea("car-parts", "exterior"), CategoryIdea("cars", "ute")), says.ideas)
        assertEquals(Triple("2018", "Toyota", "HiLux"), Triple(says.year, says.make, says.model))
        assertEquals(TitleSays(), json.decodeFromString(TitleSays.serializer(), """{"ideas":[],"year":"","make":"","model":""}"""))
    }

    @Test fun whatItFillsInIsTheWebsites() {
        assertTrue(list("fillFromTitle").size >= 9)
        for (c in list("fillFromTitle")) {
            var form = ListingForm()
            for ((k, v) in c.map("form")) form = form.with(k, v)
            val s = c.map("says")
            val asks = shared.words.sell.fields[form.category].orEmpty().map { it.key }.toSet()
            val (got, filled) = form.filledFrom(TitleSays(year = s["year"].orEmpty(), make = s["make"].orEmpty(), model = s["model"].orEmpty()), c.map("before"), asks)
            assertEquals("$c", c.map("filled"), filled)
            assertEquals("$c", c.map("out"), TitleSays.FILLS.associateWith { got.text(it) })
            assertEquals("$c", c.str("shown") == "true", got.filledIn(filled))
        }
    }

    @Test fun aTitleIsOnlyOfferedWhileTheirsLeavesSomethingOut() {
        assertTrue(list("offerTitle").size >= 12)
        for (c in list("offerTitle")) {
            val f = c.map("form")
            fun t(k: String) = f[k].orEmpty()
            assertEquals("$c", c.str("out"), SellLines.offerTitle(t("title"), t("year"), t("make"), t("model"), t("variant"), t("category") == "car-parts"))
        }
    }

    @Test fun theWordsTheAppShipsWith() {
        val w = shared.words.sell
        assertEquals("The one buyers see in search. Type it and we'll suggest a category.", w.list["whatHint"])
        assertEquals(listOf("Suggested categories", "Or choose a category", "Choose a different category"), listOf(w.list["ideas"], w.list["orChoose"], w.list["chooseOther"]))
        assertEquals("We've filled in what your title says. Check it's right.", w.list["fromTitle"])
        // a ute's own picture, and one for every kind it names
        assertEquals(mapOf("ute" to "ute", "van" to "van"), w.kindArt)
        for (k in w.kindArt.keys) assertTrue(w.kinds.getValue("cars").any { it.id == k })
    }
}
