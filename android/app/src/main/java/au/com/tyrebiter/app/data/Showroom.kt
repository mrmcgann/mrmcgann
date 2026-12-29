package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/*
 * The New Car Showroom, the reference site's way (migration 168; register section 122; src/lib/newCars.ts): new and
 * demonstrator cars by make, then by model, with what businesses list here, who sells them and what there is to read; with
 * a data company's versions and drive-away prices once there's one. Or, while our team sends people to a partner's showroom,
 * their own site opens in the browser. The words are shared.json's words.showroom; the lines are held to the website's by
 * tests/fixtures/words/app.json's hereLine, fromLine, modelCount and versions cases.
 */

/** A make on the showroom's front page, with how many of its new cars and demonstrators are here. */
@Serializable
data class ShowroomMake(val make: String = "", val slug: String = "", val new: Int = 0, val demo: Int = 0, val models: Int = 0)

/** A model on its make's page: what's here, and what it starts from. */
@Serializable
data class ShowroomModel(
    val model: String = "", val slug: String = "", val kind: String? = null, val year: Int? = null, val new: Int = 0, val demo: Int = 0,
    /** The cheapest one here shows its price as (never one that's on application). */
    @SerialName("here_from") val hereFrom: Double? = null,
    /** A data company's cheapest drive-away price, while it's still fresh, and the state it was worked out for. */
    val from: Double? = null, val state: String? = null,
    @SerialName("picture_url") val pictureUrl: String? = null,
)

/** A business our team has checked is an authorised dealer for the make. */
@Serializable
data class ShowroomDealer(
    val slug: String = "", val name: String = "", @SerialName("logo_url") val logoUrl: String? = null, val colour: String? = null, val suburb: String? = null, val state: String? = null,
) {
    val place: String? get() = listOfNotNull(suburb, state).filter { it.isNotEmpty() }.joinToString(", ").ifEmpty { null }
}

@Serializable
data class ShowroomDealers(val total: Int = 0, val items: List<ShowroomDealer> = emptyList())

/** The showroom's front page (GET /api/new-cars). */
@Serializable
data class ShowroomHome(
    val makes: List<ShowroomMake> = emptyList(), val new: Int = 0, val demo: Int = 0, val kinds: List<Kind> = emptyList(), val latest: List<CardLot> = emptyList(),
) {
    /** A body style there are new cars or demonstrators in. */
    @Serializable data class Kind(val kind: String = "", val n: Int = 0)
}

/** A make's page (GET /api/new-cars/{make}), with who sells it, how many used ones are here, and what there is to read. */
@Serializable
data class ShowroomMakePage(
    val slug: String = "", val make: String = "", val new: Int = 0, val demo: Int = 0, val models: List<ShowroomModel> = emptyList(), val latest: List<CardLot> = emptyList(),
    val used: Int = 0, val dealers: ShowroomDealers = ShowroomDealers(), val articles: List<ArticleCard> = emptyList(),
)

/** A model's page (GET /api/new-cars/{make}/{model}). */
@Serializable
data class ShowroomModelPage(
    @SerialName("make_slug") val makeSlug: String = "", val slug: String = "", val make: String = "", val model: String = "", val new: Int = 0, val demo: Int = 0,
    val items: List<CardLot> = emptyList(), val versions: NewCarVersions? = null,
    val used: Int = 0, val dealers: ShowroomDealers = ShowroomDealers(), val articles: List<ArticleCard> = emptyList(),
) {
    val name: String get() = "$make $model"
}

/** A model's versions as a data company has them, for a year and the state its prices were worked out for. */
@Serializable
data class NewCarVersions(
    val year: Int = 0, val state: String? = null, val source: String = "", val at: String? = null,
    /** What each version says, by its name ("price", "engine"…): what it doesn't say isn't there. */
    val rows: List<JsonObject> = emptyList(),
)

/** A version's drive-away price, when it has one. */
private val JsonObject.price: Double? get() = (this["price"] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it > 0 }

/** The showroom's words, and the lines put together from them. */
@Serializable
data class ShowroomWords(val page: WordSet = WordSet(), private val facts: List<Fact> = emptyList()) {
    /** A thing a version can say, what it's called, and how it's said ("{v} kW"). */
    @Serializable data class Fact(val key: String = "", val label: String = "", val say: String = "{v}")

    /** A row of the versions' table: a cell for each version. */
    data class Row(val key: String, val label: String, val cells: List<String?>)

    operator fun get(key: String): String = page[key]
    fun fill(key: String, vararg blanks: Pair<String, String>): String = MemberWords.fill(page[key], mapOf(*blanks))

    /** What's here of a make or model: "3 new, 1 demonstrator" (hereLine()). */
    fun here(new: Int, demo: Int): String = listOfNotNull(
        fill("isNew", "n" to Words.count(new)).takeIf { new > 0 },
        (if (demo == 1) page["isDemoOne"] else fill("isDemo", "n" to Words.count(demo))).takeIf { demo > 0 },
    ).joinToString(", ").ifEmpty { page["nothing"] }

    /** The price on a model's card: what one here asks first, else a data company's cheapest with where it's for (fromLine()). */
    fun from(hereFrom: Double?, from: Double?, state: String?): String? = when {
        hereFrom != null && hereFrom > 0 -> fill("hereFrom", "price" to MemberWords.moneyAuto(hereFrom))
        from != null && from > 0 && !state.isNullOrEmpty() -> fill("from", "price" to MemberWords.moneyAuto(from), "state" to state)
        else -> null
    }

    fun models(n: Int): String = if (n == 1) page["oneModel"] else fill("manyModels", "n" to Words.count(n))

    /** A model's versions as a table: a row for each thing at least one of them says, the price first when any has one. The
     *  whole price, or "Ask the dealer": never a part of it (versionRows()). */
    fun rows(v: NewCarVersions): List<Row> = buildList {
        if (v.rows.any { it.price != null }) add(Row("price", page["price"], v.rows.map { r -> r.price?.let(MemberWords::moneyAuto) ?: page["noPrice"] }))
        for (f in facts) {
            val cells = v.rows.map { r -> said(r[f.key])?.let { MemberWords.fill(f.say, mapOf("v" to it)) } }
            if (cells.any { it != null }) add(Row(f.key, f.label, cells))
        }
    }

    /** Under them: where and when the prices are for, or only where the facts are from (versionNote()). */
    fun note(v: NewCarVersions, place: String?): String {
        val day = ReadingWords.day(v.at)
        return if (place.isNullOrEmpty() || v.rows.none { it.price != null }) fill("factsNote", "source" to v.source, "day" to day)
        else fill("priceNote", "place" to place, "source" to v.source, "day" to day)
    }

    // words as they are, and a number as the website's toLocaleString() writes it: three decimals at most, and none it doesn't need
    private fun said(e: JsonElement?): String? {
        val v = e as? JsonPrimitive ?: return null
        if (v.isString) return v.content.ifEmpty { null }
        val s = MemberWords.localeNumber(v.doubleOrNull ?: return null, 3)
        return s.trimEnd('0').trimEnd('.')
    }
}

/** What the menus open: our own showroom, a partner's site, or nothing (no entry at all). */
sealed interface Showroom {
    data object Ours : Showroom
    data class Partner(val name: String, val url: String) : Showroom
}

@Serializable
private data class ShowroomSaid(val show: String = "", val name: String? = null, val url: String? = null)

/** Reads /api/app/config's `showroom`: only ever ours, or a partner's secure page. */
internal object ShowroomReader : KSerializer<Showroom?> {
    override val descriptor: SerialDescriptor = ShowroomSaid.serializer().descriptor
    override fun deserialize(decoder: Decoder): Showroom? {
        val said = decoder.decodeSerializableValue(ShowroomSaid.serializer())
        val url = said.url?.takeIf { it.startsWith("https://") }
        return when {
            said.show == "ours" -> Showroom.Ours
            said.show == "partner" && !said.name.isNullOrEmpty() && url != null -> Showroom.Partner(said.name, url)
            else -> null
        }
    }
    override fun serialize(encoder: Encoder, value: Showroom?) = throw UnsupportedOperationException("read only")
}

/** The showroom's front page, a make's and a model's (not found for one there's nothing on). */
suspend fun TyrebiterApi.showroom(): ShowroomHome = TyrebiterApi.json.decodeFromString(ShowroomHome.serializer(), publicGet("/api/new-cars"))
suspend fun TyrebiterApi.showroomMake(make: String): ShowroomMakePage =
    TyrebiterApi.json.decodeFromString(ShowroomMakePage.serializer(), publicGet("/api/new-cars/${TyrebiterApi.enc(make)}"))
suspend fun TyrebiterApi.showroomModel(make: String, model: String): ShowroomModelPage =
    TyrebiterApi.json.decodeFromString(ShowroomModelPage.serializer(), publicGet("/api/new-cars/${TyrebiterApi.enc(make)}/${TyrebiterApi.enc(model)}"))
