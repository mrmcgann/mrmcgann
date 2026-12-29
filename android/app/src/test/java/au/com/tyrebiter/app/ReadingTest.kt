package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.Article
import au.com.tyrebiter.app.data.ArticleBlock
import au.com.tyrebiter.app.data.ArticleCard
import au.com.tyrebiter.app.data.ArticleListing
import au.com.tyrebiter.app.data.ArticleRun
import au.com.tyrebiter.app.data.ArticlesHome
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.NewCarVersions
import au.com.tyrebiter.app.data.ReadingWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Showroom
import au.com.tyrebiter.app.data.ShowroomHome
import au.com.tyrebiter.app.data.ShowroomMakePage
import au.com.tyrebiter.app.data.ShowroomModelPage
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.ui.Route
import java.io.File
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Reviews & advice, the New Car Showroom, and new, a demonstrator or used (migration 168): the lines word for word with the
 * website's (tests/fixtures/words/app.json), and the API's answers. The iPhone app's ReadingTests read the same.
 */
class ReadingTest {
    private val json = TyrebiterApi.json
    private val shared = json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
    private val reading = shared.words.reading
    private val showroom = shared.words.showroom
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/words/app.json").readText()).jsonObject
    private fun list(name: String, least: Int) = cases.getValue(name).jsonArray.map { it.jsonObject }.also { assertTrue(name, it.size >= least) }
    private fun fixture(name: String) = File("../../tests/fixtures/api/$name").readText()
    private fun JsonElement?.here() = this?.takeIf { it !is JsonNull }
    private fun JsonElement?.str() = (here() as? JsonPrimitive)?.contentOrNull
    private fun JsonElement?.int() = (here() as? JsonPrimitive)?.intOrNull
    private fun JsonElement?.num() = (here() as? JsonPrimitive)?.doubleOrNull
    private fun JsonElement?.strings() = (here() as? JsonArray).orEmpty().map { it.str() }

    @Test fun newADemonstratorOrUsed() {
        assertEquals("New or used", shared.words.condition.label)
        for (c in list("conditionTag", 20)) {
            val part = shared.category(c["category"].str())?.parts == true
            assertEquals("$c", c["out"].str(), shared.words.condition.tag(c["condition"].str(), part))
        }
        for (c in list("specLine", 9)) {
            val lot = JsonObject(c.getValue("lot").jsonObject + mapOf("id" to JsonPrimitive(1), "title" to JsonPrimitive("One"), "status" to JsonPrimitive("live")))
            assertEquals("$c", c["out"].str(), Words.specLine(json.decodeFromJsonElement(CardLot.serializer(), lot), shared))
        }
    }

    @Test fun choosingOneInTheForm() {
        val fields = shared.words.sell.fields
        for (c in list("pickCondition", 18)) {
            val f = ListingForm().with("registration", c["registration"].str() ?: "").picked(c["c"].str() ?: "", fields[c["category"].str()].orEmpty())
            val out = c["out"]!!.jsonObject
            assertEquals("$c", out["condition"].str(), f.text("condition"))
            assertEquals("$c", out["registration"].str() ?: c["registration"].str() ?: "", f.text("registration"))
        }
        // a vehicle starts as used, and only a business is offered a demonstrator; parts and gear start with nothing chosen
        val car = fields.getValue("cars").first()
        val part = fields.getValue("car-parts").first()
        assertTrue(car.key == "condition" && car.start == "used" && !car.hints["new"].isNullOrEmpty())
        assertEquals(listOf("new", "demo", "used"), car.choices(business = true).map { it.id })
        assertEquals(listOf("new", "used"), car.choices(business = false).map { it.id })
        assertTrue(part.key == "condition" && part.start == "" && part.choices(business = true).map { it.id } == listOf("new", "used"))
        // what never says isn't asked, and has no such filter
        assertTrue(fields.getValue("wrecked-cars").none { it.key == "condition" })
        assertTrue("cond" in shared.words.search.groups("cars") && "cond" !in shared.words.search.groups("wrecked-cars"))
        assertEquals(listOf("new", "demo", "used"), shared.words.search.conditions.map { it.value })
    }

    @Test fun anArticlesLines() {
        assertEquals(listOf("reviews", "news", "features", "buying", "selling"), reading.sections.map { it.key })
        assertEquals(listOf("buying", "selling"), reading.sections.filter { it.advice }.map { it.key })
        for (c in list("articles", 7)) {
            val a = c.getValue("a").jsonObject
            val card = json.decodeFromJsonElement(ArticleCard.serializer(), a)
            assertEquals("$a", c["line"].str(), reading.line(card))
            assertEquals("$a", c["by"].str(), reading.byline(card.author, a["author_role"].str(), card.publisher))
            assertEquals("$a", c["dates"].strings(), reading.dates(card))
            assertEquals("$a", c["minutes"].int(), reading.readMinutes(card.words))
            assertEquals("$a", c["art"].strings(), reading.art(card.id).let { listOf(it.drawing, it.colour) })
        }
        for (c in list("articleDay", 6)) assertEquals("$c", c["out"].str(), ReadingWords.day(c["at"].str()))
        for (c in list("articleCount", 4)) assertEquals("$c", c["out"].str(), reading.count(c["n"].int()!!))
        for (c in list("latestArticles", 3)) {
            val home = ArticlesHome(json.decodeFromJsonElement(ListSerializer(ArticlesHome.Section.serializer()), c.getValue("sections")))
            assertEquals("$c", c.getValue("out").jsonArray.map { it.int()!!.toLong() }, home.latest().map { it.id })
        }
    }

    @Test fun theShowroomsLines() {
        for (c in list("hereLine", 6)) assertEquals("$c", c["out"].str(), showroom.here(c["new"].int() ?: 0, c["demo"].int() ?: 0))
        for (c in list("fromLine", 5)) c.getValue("x").jsonObject.let { x -> assertEquals("$c", c["out"].str(), showroom.from(x["here_from"].num(), x["from"].num(), x["state"].str())) }
        for (c in list("modelCount", 3)) assertEquals("$c", c["out"].str(), showroom.models(c["n"].int()!!))
        for (c in list("versions", 3)) {
            val v = json.decodeFromJsonElement(NewCarVersions.serializer(), c.getValue("versions"))
            val want = c.getValue("rows").jsonArray.map { it.jsonObject }.map { Triple(it["key"].str(), it["label"].str(), it["cells"].strings()) }
            assertEquals("$c", want, showroom.rows(v).map { Triple(it.key, it.label, it.cells) })
            assertEquals("$c", c["note"].str(), showroom.note(v, c["place"].str()))
        }
    }

    @Test fun theApisArticles() {
        val home = json.decodeFromString(ArticlesHome.serializer(), fixture("articles.json"))
        assertEquals(listOf("reviews", "news", "features", "buying", "selling"), home.sections.map { it.section })
        assertTrue(home.sections[3].count == 11 && home.sections[3].items.size == 4 && home.latest().size == 4)
        assertEquals("Sample Tyres", home.sections[2].items.first().paidBy)
        val list = json.decodeFromString(ArticleListing.serializer(), fixture("articles-reviews.json"))
        assertTrue(list.total == 3 && list.pages == 1 && list.items.any { it.picture == null } && list.items.any { it.picture?.shape == 1.6f })
        assertEquals(listOf("Ford", "Toyota"), list.makes.map { it.make })
        assertEquals(listOf("Corolla", "HiLux"), list.makes.last().models.map { it.model })
        val advice = json.decodeFromString(ArticleListing.serializer(), fixture("articles-buying.json")).groups(reading, "buying")
        assertEquals(listOf("Getting ready to buy", "Closing the deal", "After you've bought", "Buying from a business"), advice.map { it.first })
        assertEquals(11, advice.sumOf { it.second.size })

        val a = Article.parse(fixture("article.json"))
        assertTrue(a.card.car == "Ford Ranger" && a.lentBy == "Bayside Cars" && a.card.paidBy == null && a.showroom == "/new-cars/ford/ranger" && a.theirs == null && a.related.size == 4)
        assertEquals("By Kai Reid, road tester", reading.byline(a))
        assertEquals(setOf("Heading", "Paragraph", "Note", "Quote", "Bullets", "Picture", "Table"), a.body.map { it::class.simpleName }.toSet())
        a.body.filterIsInstance<ArticleBlock.Bullets>().single().let { assertTrue(it.items.size == 3 && it.items[2].first().bold) }
        a.body.filterIsInstance<ArticleBlock.Picture>().single().let { assertTrue(it.picture.shape == 1.6f && reading.caption(it.picture) == "Picture: Jo Marsh") }
        a.body.filterIsInstance<ArticleBlock.Table>().single().let { assertTrue(it.head == listOf("What", "A year") && it.rows.size == 3) }
        val guide = Article.parse(fixture("article-guide.json"))
        assertTrue(guide.card.topic == "after" && reading.dates(guide.card).last().startsWith("Facts checked ") && reading.line(guide.card).startsWith("Buying guide, "))
        // a link that isn't a page of ours or a secure address is words only
        val runs = json.decodeFromString(ListSerializer(ArticleRun.serializer()), """[{"text":"a","href":"javascript:alert(1)"},{"text":"b","href":"//x.example"},{"text":"c","href":"/help"},{"text":"d","href":"https://x.example"}]""")
        assertEquals(listOf(null, null, "/help", "https://x.example"), runs.map { it.link })
        // and a kind of block it doesn't know yet is left out
        val odd = Article.parse("""{"id":1,"slug":"a","section":"news","title":"A","body":[{"t":"poll"},{"t":"p","runs":[{"text":"Hi"}]},{"t":"video","id":"dQw4w9WgXcQ","title":"One"}]}""")
        assertEquals(listOf(ArticleBlock.Paragraph(listOf(ArticleRun("Hi"))), ArticleBlock.Video("dQw4w9WgXcQ", "One")), odd.body)
    }

    @Test fun theApisShowroom() {
        val home = json.decodeFromString(ShowroomHome.serializer(), fixture("new-cars.json"))
        assertEquals(listOf("ford", "kia", "mazda", "toyota"), home.makes.map { it.slug })
        assertTrue(showroom.here(home.new, home.demo) == "8 new, 4 demonstrators" && home.kinds.first().kind == "suv" && home.latest.size == 4)
        val make = json.decodeFromString(ShowroomMakePage.serializer(), fixture("new-cars-make.json"))
        assertTrue(make.make == "Toyota" && make.models.size == 5 && make.dealers.items.first().name == "Southside Motors" && make.dealers.items.first().place == "Yatala, QLD")
        val hilux = make.models.first { it.slug == "hilux" }
        val camry = make.models.first { it.slug == "camry" }
        assertEquals("From $47,990 here", showroom.from(hilux.hereFrom, hilux.from, hilux.state))
        assertEquals("None here right now", showroom.here(camry.new, camry.demo))
        assertEquals("From $45,990 drive-away in QLD", showroom.from(camry.hereFrom, camry.from, camry.state))
        val model = json.decodeFromString(ShowroomModelPage.serializer(), fixture("new-cars-model.json"))
        assertTrue(model.name == "Toyota HiLux" && model.items.size == 3 && model.items.any { it.condition == "demo" } && model.used == 7 && model.articles.size == 1)
        assertEquals(listOf("$47,990", "$58,690", "$64,990"), showroom.rows(model.versions!!).first().cells)
        assertTrue(showroom.note(model.versions!!, "Queensland").contains("a private buyer in Queensland"))
    }

    @Test fun whatTheMenusOpen() {
        fun config(s: String) = json.decodeFromString(AppConfig.serializer(), s)
        assertTrue(config("{}").let { !it.reading && it.showroom == null } && config("""{"showroom":null}""").showroom == null)
        config("""{"reading":true,"showroom":{"show":"ours"}}""").let { assertTrue(it.reading && it.showroom == Showroom.Ours) }
        assertEquals(Showroom.Partner("Sample Motoring", "https://motoring.example/new"), config("""{"showroom":{"show":"partner","name":"Sample Motoring","url":"https://motoring.example/new"}}""").showroom)
        // only ever a secure page
        assertNull(config("""{"showroom":{"show":"partner","name":"X","url":"http://motoring.example"}}""").showroom)
    }

    @Test fun theirLinksOpenInTheApp() {
        val links = mapOf(
            "/reviews-advice" to Route.Reading,
            "/reviews-advice/search?q=tow+bar" to Route.ReadingList(null, q = "tow bar"),
            "/reviews-advice/reviews?make=toyota&model=hilux" to Route.ReadingList("reviews", make = "toyota", model = "hilux"),
            "/reviews-advice/buying" to Route.ReadingList("buying"),
            "https://tyrebiter.com.au/reviews-advice/buying/paying-safely" to Route.Article("buying", "paying-safely"),
            "/new-cars" to Route.Showroom,
            "/new-cars/toyota" to Route.ShowroomMake("toyota"),
            "/new-cars/Toyota/HiLux" to Route.ShowroomModel("toyota", "hilux"),
        )
        for ((link, route) in links) {
            assertEquals(link, route, Route.fromLink(link))
            // and it's kept while the app's put away
            assertEquals(link, route, Route.from(route.key))
        }
    }
}
