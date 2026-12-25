package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.HelpDoc
import au.com.tyrebiter.app.data.LegalRun
import au.com.tyrebiter.app.data.LegalText
import au.com.tyrebiter.app.data.NotFound
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.help
import au.com.tyrebiter.app.data.legal
import au.com.tyrebiter.app.ui.Route
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Help and the legal pages, word for word with the website (tests/fixtures/words/app.json, from src/lib/pageWords.ts:
 * LEGAL_PAGES, HELP_PAGE, helpSearch() and legalRuns()), and the API's own answers (tests/fixtures/api). The iPhone app's
 * tests read the same cases.
 */
class LegalTest {
    private val cases = TyrebiterApi.json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private fun list(key: String) = cases.getValue(key).jsonArray.map { it.jsonObject }
    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.contentOrNull

    @Test fun readsTheCopysBoldAndLinksTheWebsitesWay() {
        val all = list("legalRuns")
        assertTrue(all.size >= 40)
        for (c in all) {
            val want = c.getValue("runs").jsonArray.map { r ->
                val o = r.jsonObject
                LegalRun(o.str("text") ?: "", o["bold"]?.jsonPrimitive?.contentOrNull == "true", o.str("href"))
            }
            assertEquals(c.str("html"), want, LegalText.runs(c.str("html") ?: ""))
        }
    }

    @Test fun searchesHelpTheWebsitesWay() {
        val s = cases.getValue("helpSearch").jsonObject
        val items = s.getValue("items").jsonArray.map { HelpDoc.Item(it.jsonObject.str("q") ?: "", it.jsonObject.str("a") ?: "") }
        val all = s.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(items.size > 30 && all.size >= 12)
        for (c in all) {
            val (words, hits) = LegalText.search(items, c.str("query") ?: "") { it.q to it.a }
            assertEquals("$c", c.getValue("words").jsonArray.map { it.jsonPrimitive.content }, words)
            assertEquals("$c", c.getValue("hits").jsonArray.map { it.jsonPrimitive.content.toInt() }, hits.map { items.indexOf(it) })
        }
    }

    @Test fun theLegalPagesAndHelpsWords() {
        val words = shared.words.legal
        assertEquals(setOf("terms", "seller-terms", "website-terms", "privacy"), words.pages.keys)
        assertEquals(12, list("legalPages").size)
        for (c in list("legalPages")) {
            val page = words.pages.getValue(c.str("doc")!!)
            assertEquals("$c", c.str("lede"), page.lede(c.str("version")))
            assertEquals("$c", c.str("notice"), page.notice?.invoke(c.str("version")))
        }
        val help = words.help
        assertTrue(help.heading == "How can we help?" && help.tiles.size == 7)
        for (c in list("helpWords")) {
            c.str("n")?.let { assertEquals(c.str("answers"), help.answers(it.toDouble().toInt())) }
            c.str("email")?.let { assertEquals("$c", c.str("still"), help.still(c.str("phone"), it)) }
        }
        // each page's own address opens it in the app
        for ((doc, page) in words.pages) {
            assertEquals(Route.Legal(doc), Route.fromLink(page.path))
            assertTrue(Route.fromLink(page.path)!!.reading)
        }
    }

    @Test fun linksToHelpAndTheLegalPages() {
        assertEquals(Route.Legal("terms", "m-rights"), Route.fromLink("/terms#m-rights"))
        assertEquals(Route.Legal("seller-terms"), Route.fromLink("https://tyrebiter.com.au/seller-agreement"))
        assertEquals(Route.Help("h-feedback"), Route.fromLink("/help#h-feedback"))
        assertEquals(Route.Help(), Route.fromLink("/help"))
        assertEquals(Route.Help(), Route.fromLink("/help#"))
        assertNull(Route.fromLink("/terms/extra"))
        assertTrue(Route.fromLink("/stores")?.reading == false)
        // each keeps itself through the phone turning
        for (r in listOf(Route.Legal("terms", "m-rights"), Route.Legal("privacy"), Route.Help("h-feedback"), Route.Help())) assertEquals(r, Route.from(r.key))
    }

    /** The API's own answers, as the app reads them. */
    @Test fun readsTheApisDocuments() = runBlocking {
        fun saved(name: String) = File("../../tests/fixtures/api/$name").readText()
        val fake = FakeApi { r ->
            when (r.path) {
                "/api/legal/terms" -> 200 to saved("legal-terms.json")
                "/api/legal/website-terms" -> 200 to saved("legal-website-terms.json")
                "/api/legal/privacy" -> 200 to saved("legal-privacy.json")
                "/api/legal/help" -> 200 to saved("help.json")
                else -> 404 to """{"error":"Not found"}"""
            }
        }
        val api = fake.api()
        val terms = api.legal("terms")
        assertTrue(terms.doc == "terms" && terms.html && terms.version?.startsWith("Version ") == true)
        assertTrue(terms.sections.size >= 10 && terms.sections.all { it.id.isNotEmpty() && it.title.isNotEmpty() && it.paras.isNotEmpty() })
        assertTrue(terms.sections.any { it.id == "m-rights" })
        // bold in the terms, links in the website terms, nothing left over of either
        val runs = terms.sections.flatMap { it.paras }.flatMap { LegalText.runs(it) }
        assertTrue(runs.any { it.bold } && runs.none { "<" in it.text })
        val links = api.legal("website-terms").sections.flatMap { it.paras }.flatMap { LegalText.runs(it) }.mapNotNull { it.href }
        assertTrue(links.contains("/terms") && links.contains("/privacy") && links.filter { it != "/api-terms" }.all { Route.fromLink(it)?.reading == true })
        // the API terms (migration 140) are the website's, for developers: they open there
        assertTrue(links.contains("/api-terms") && Route.fromLink("/api-terms")?.reading != true)
        // the privacy policy: a heading and its text each
        val privacy = api.legal("privacy")
        assertTrue(!privacy.html && privacy.version == null && privacy.sections.size >= 8 && privacy.sections.all { it.id == it.title && it.paras.size == 1 })
        val help = api.help()
        assertTrue(help.sections.size >= 5 && help.items.size > 30 && help.sections.any { it.id == "h-feedback" })
        assertEquals("Are there any buyer fees?", LegalText.search(help.items, "buyer fees") { it.q to it.a }.second.firstOrNull()?.q)
        assertTrue(runCatching { api.legal("nope") }.exceptionOrNull() is NotFound)
    }
}
