package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/*
 * Reviews & advice, the reference site's way (migration 168; register section 122; src/lib/articles.ts): car reviews, news and
 * features, then advice on buying and on selling, gathered under what people are up to. A piece is our own team's or a
 * publisher's we have written permission from, and always says which. It comes as blocks, never as markup. The words are
 * shared.json's words.reading; the lines are held to the website's by tests/fixtures/words/app.json's articles, articleDay,
 * articleCount and latestArticles cases.
 */

/** A piece's picture: where it is, what it shows for someone who can't see it, and whose it is. */
@Serializable
data class ArticlePicture(
    val url: String = "", val alt: String = "", val caption: String? = null, val credit: String? = null,
    @SerialName("w") val width: Int? = null, @SerialName("h") val height: Int? = null,
) {
    /** How wide it is for its height, when it says; else as wide as a card's picture. */
    val shape: Float get() = if (width != null && height != null && width > 0 && height > 0) width.toFloat() / height else 1.6f
}

/** A piece on a card (article_card()). */
@Serializable
data class ArticleCard(
    val id: Long = 0, val slug: String = "", val section: String = "", val topic: String? = null, val title: String = "", val standfirst: String? = null,
    val author: String? = null, val words: Int = 0, val picture: ArticlePicture? = null, val make: String? = null, val model: String? = null, val year: Int? = null,
    @SerialName("make_slug") val makeSlug: String? = null, @SerialName("model_slug") val modelSlug: String? = null,
    @SerialName("published_at") val publishedAt: String? = null, @SerialName("changed_at") val changedAt: String? = null,
    /** When our team last checked its facts (advice only). */
    @SerialName("checked_on") val checkedOn: String? = null,
    /** Who paid us to publish it: said on its card, and at the top of it. */
    @SerialName("paid_by") val paidBy: String? = null,
    /** Whose it is, when it isn't ours. */
    val publisher: String? = null,
) {
    /** "Toyota HiLux", when it's about one. */
    val car: String? get() = if (make.isNullOrEmpty()) null else listOfNotNull(make, model?.ifEmpty { null }).joinToString(" ")
}

/** A stretch of words: bold, leaning, or a link (to one of our own pages, or an https:// address). */
@Serializable
data class ArticleRun(val text: String = "", val bold: Boolean = false, val italic: Boolean = false, private val href: String? = null) {
    val link: String? get() = href?.takeIf { it.startsWith("https://") || (it.startsWith("/") && !it.startsWith("//")) }
}

/** One block of a piece, in the order it's read. */
sealed interface ArticleBlock {
    data class Heading(val text: String, val level: Int) : ArticleBlock
    data class Paragraph(val runs: List<ArticleRun>) : ArticleBlock
    data class Note(val runs: List<ArticleRun>) : ArticleBlock
    data class Quote(val runs: List<ArticleRun>) : ArticleBlock
    data class Bullets(val items: List<List<ArticleRun>>, val numbered: Boolean) : ArticleBlock
    data class Picture(val picture: ArticlePicture) : ArticleBlock
    data class Table(val head: List<String>, val rows: List<List<String>>) : ArticleBlock
    /** A YouTube video, by its id: it opens in YouTube. */
    data class Video(val id: String, val title: String) : ArticleBlock

    companion object {
        /** What the API sent; null for a kind this app doesn't know yet, which is left out. */
        internal fun of(b: JsonElement): ArticleBlock? {
            val o = b as? JsonObject ?: return null
            fun text(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull ?: ""
            fun <T> read(k: String, of: KSerializer<List<T>>): List<T> = o[k]?.let { v -> runCatching { TyrebiterApi.json.decodeFromJsonElement(of, v) }.getOrNull() }.orEmpty()
            val runs = ListSerializer(ArticleRun.serializer())
            val strings = ListSerializer(String.serializer())
            return when (text("t")) {
                "h2" -> Heading(text("text"), 2)
                "h3" -> Heading(text("text"), 3)
                "p" -> Paragraph(read("runs", runs))
                "note" -> Note(read("runs", runs))
                "quote" -> Quote(read("runs", runs))
                "ul", "ol" -> Bullets(read("items", ListSerializer(runs)), text("t") == "ol")
                "img" -> runCatching { TyrebiterApi.json.decodeFromJsonElement(ArticlePicture.serializer(), o) }.getOrNull()?.takeIf { it.url.isNotEmpty() }?.let(::Picture)
                "table" -> Table(read("head", strings), read("rows", ListSerializer(strings)))
                "video" -> Video(text("id"), text("title"))
                else -> null
            }
        }
    }
}

/** A piece, whole (GET /api/articles/{slug}). */
data class Article(val card: ArticleCard, val body: List<ArticleBlock>, private val more: More) {
    @Serializable
    data class More(
        @SerialName("author_role") val authorRole: String? = null, @SerialName("lent_by") val lentBy: String? = null, val site: String? = null, val original: String? = null,
        val related: List<ArticleCard> = emptyList(), val showroom: String? = null,
    )
    val authorRole: String? get() = more.authorRole
    /** Who lent us what it's about, with no say in what we wrote. */
    val lentBy: String? get() = more.lentBy
    val related: List<ArticleCard> get() = more.related
    /** The New Car Showroom's page for the car it's about ("/new-cars/toyota/hilux"), while there is one. */
    val showroom: String? get() = more.showroom
    /** The publisher's own page of it, or their website: only ever a secure address. */
    val theirs: String? get() = listOfNotNull(more.original, more.site).firstOrNull { it.startsWith("https://") }

    companion object {
        fun parse(text: String): Article {
            val o = TyrebiterApi.json.parseToJsonElement(text) as JsonObject
            return Article(
                TyrebiterApi.json.decodeFromJsonElement(ArticleCard.serializer(), o),
                (o["body"] as? JsonArray).orEmpty().mapNotNull(ArticleBlock::of),
                TyrebiterApi.json.decodeFromJsonElement(More.serializer(), o),
            )
        }
    }
}

/** The front page (GET /api/articles): each section there's something in, with its newest. */
@Serializable
data class ArticlesHome(val sections: List<Section> = emptyList()) {
    @Serializable
    data class Section(val section: String = "", val count: Int = 0, val items: List<ArticleCard> = emptyList())

    /** The newest few of every section's newest: Discover's row, as the website's home page has it (latestArticles()). */
    fun latest(most: Int = 4): List<ArticleCard> = sections.flatMap { it.items }
        .sortedWith(compareByDescending<ArticleCard> { Words.instant(it.publishedAt) ?: Instant.MIN }.thenByDescending { it.id }).take(most)
}

/** A section, or what a search found across all of it, a page at a time (GET /api/articles/list). */
@Serializable
data class ArticleListing(
    val total: Int = 0, val page: Int = 1, val pages: Int = 1, val items: List<ArticleCard> = emptyList(), val makes: List<Make> = emptyList(), val topics: List<Topic> = emptyList(),
) {
    @Serializable data class Model(val model: String = "", val slug: String = "", val n: Int = 0)
    /** A make there are pieces about, with how many and its models. */
    @Serializable data class Make(val make: String = "", val slug: String = "", val n: Int = 0, val models: List<Model> = emptyList())
    @Serializable data class Topic(val topic: String = "", val n: Int = 0)

    /** Advice, under what people are up to: the section's own order, then anything that isn't under one. */
    fun groups(words: ReadingWords, section: String): List<Pair<String?, List<ArticleCard>>> =
        (topics.map { it.topic } + null).map { t -> words.topic(section, t) to items.filter { it.topic == t } }.filter { it.second.isNotEmpty() }
}

/** Reviews & advice's words, and the lines put together from them. */
@Serializable
data class ReadingWords(
    val sections: List<Section> = emptyList(), val page: WordSet = WordSet(), val article: WordSet = WordSet(), val about: WordSet = WordSet(),
    private val art: List<Art> = emptyList(), private val pace: Int = 220,
) {
    @Serializable data class Topic(val key: String = "", val name: String = "")
    @Serializable data class Section(val key: String = "", val title: String = "", val one: String = "", val lede: String = "", val topics: List<Topic> = emptyList()) {
        /** Advice is gathered under what people are up to; the rest is about a make and model. */
        val advice: Boolean get() = topics.isNotEmpty()
    }
    /** What a piece without a picture shows: one of our own drawings on one of our colours. */
    @Serializable data class Art(val drawing: String = "car", val colour: String = "sky")

    fun section(key: String?): Section? = sections.firstOrNull { it.key == key }
    fun topic(section: String, key: String?): String? = section(section)?.topics?.firstOrNull { it.key == key }?.name

    /** How long it takes to read: "2 min read". */
    fun minutes(words: Int): String = MemberWords.fill(page["minutes"], mapOf("n" to readMinutes(words).toString()))
    fun readMinutes(words: Int): Int = maxOf(1, Math.round(words.toDouble() / maxOf(1, pace)).toInt())

    fun count(n: Int): String = if (n == 1) page["one"] else MemberWords.fill(page["many"], mapOf("n" to Words.count(n)))
    fun all(n: Int): String = MemberWords.fill(page["all"], mapOf("n" to Words.count(n)))

    fun art(id: Long): Art = if (art.isEmpty()) Art() else art[(Math.abs(id) % art.size).toInt()]

    /** The line under a card's title: what it is and how long it takes, or who wrote it and for whom (articleLine()). */
    fun line(a: ArticleCard): String {
        if (!a.paidBy.isNullOrEmpty()) return MemberWords.fill(article["paidTag"], mapOf("by" to a.paidBy))
        val s = section(a.section)
        if (s?.advice == true) return "${s.one}, ${minutes(a.words)}"
        return listOfNotNull(a.author, a.publisher).filter { it.isNotEmpty() }.joinToString(", ").ifEmpty { s?.one ?: "" }
    }

    /** Who wrote it, as its page says: "By Jo Marsh, road tester", or with the publisher's name (articleByline()). */
    fun byline(a: Article): String = byline(a.card.author, a.authorRole, a.card.publisher)
    internal fun byline(author: String?, role: String?, publisher: String?): String =
        listOfNotNull(author, role, publisher).filter { it.isNotEmpty() }.joinToString(", ").let { if (it.isEmpty()) "" else MemberWords.fill(article["by"], mapOf("author" to it)) }

    /** When it was published, changed and last checked, as its page says (articleDates()). */
    fun dates(a: ArticleCard): List<String> = buildList {
        val first = day(a.publishedAt)
        add(first)
        // a change on the day it went up says nothing
        val (up, changed) = Words.instant(a.publishedAt) to Words.instant(a.changedAt)
        if (up != null && changed != null && changed > up && day(a.changedAt) != first) add(MemberWords.fill(article["updated"], mapOf("day" to day(a.changedAt))))
        if (section(a.section)?.advice == true && !a.checkedOn.isNullOrEmpty()) add(MemberWords.fill(article["checked"], mapOf("day" to day(a.checkedOn))))
    }.filter { it.isNotEmpty() }

    /** The line under who wrote it: its dates, and how long it takes to read. It only ever breaks between them. */
    fun under(a: ArticleCard): String = (dates(a) + minutes(a.words)).joinToString(" · ") { it.replace(' ', '\u00a0') }

    /** Under a picture: what it's of, and whose it is. */
    fun caption(p: ArticlePicture): String =
        listOfNotNull(p.caption, p.credit?.ifEmpty { null }?.let { MemberWords.fill(article["picture"], mapOf("credit" to it)) }).filter { it.isNotEmpty() }.joinToString(" ")

    companion object {
        private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

        /** "30 December 2026", by Brisbane's day (a day on its own is that day): articleDay(). */
        fun day(at: String?): String {
            if (at.isNullOrEmpty()) return ""
            val d = (if (at.length == 10) runCatching { LocalDate.parse(at) }.getOrNull() else null)
                ?: Words.instant(at)?.atOffset(ZoneOffset.ofHours(10))?.toLocalDate() ?: return ""
            return "${d.dayOfMonth} ${MONTHS[d.monthValue - 1]} ${d.year}"
        }
    }
}

/** Reviews & advice's front page. */
suspend fun TyrebiterApi.articles(): ArticlesHome = TyrebiterApi.json.decodeFromString(ArticlesHome.serializer(), publicGet("/api/articles"))

/** A section, or a search across all of it, narrowed by the make and model it's about. */
suspend fun TyrebiterApi.articleList(section: String? = null, q: String? = null, make: String? = null, model: String? = null, page: Int = 1): ArticleListing {
    val asked = listOf("section" to section, "make" to make, "model" to model.takeIf { make != null }, "q" to q, "page" to page.takeIf { it > 1 }?.toString())
    val query = asked.filter { !it.second.isNullOrEmpty() }.joinToString("&") { (k, v) -> "$k=${TyrebiterApi.enc(v!!)}" }
    return TyrebiterApi.json.decodeFromString(ArticleListing.serializer(), publicGet("/api/articles/list" + if (query.isEmpty()) "" else "?$query"))
}

/** One piece, whole (not found once it's been taken down). */
suspend fun TyrebiterApi.article(slug: String): Article = Article.parse(publicGet("/api/articles/${TyrebiterApi.enc(slug)}"))
