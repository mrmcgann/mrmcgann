package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer

/** A store as the list shows it (GET /api/stores): its name and colours, its logo, and where it is. */
@Serializable
data class StoreCard(
    val slug: String = "",
    val name: String = "",
    val tagline: String? = null,
    @SerialName("logo_url") val logoUrl: String? = null,
    val colour: String? = null,
    val suburb: String? = null,
    val state: String? = null,
    val licence: String? = null,
)

/** A store's own page (GET /api/stores/{slug}): its branding and words, its pages and banners, its record, and what it has live (best placed first). */
@Serializable
data class StorePage(
    val store: Store = Store(),
    val member: String? = null,
    @SerialName("id_verified") val idVerified: Boolean = false,
    val since: String? = null,
    val summary: FeedbackSummary = FeedbackSummary(),
    val lots: List<CardLot> = emptyList(),
    /** Its top picks (migration 108; the "Top picks" on a reference-site dealer's store page): the listings it chose to
     *  show first, still live, in its own order. Each is in [lots] too. */
    val picks: List<CardLot> = emptyList(),
    /** Its other locations (migration 109), by name: none when it isn't linked with any on show. */
    val locations: List<Location> = emptyList(),
    /** The makes it's an authorised dealer for (migration 111), A to Z: none until our team has checked one. */
    val makes: List<Make> = emptyList(),
) {
    /**
     * A make it's an authorised dealer for (migration 111; the reference site's "Dealers by Make"), checked by our team on the
     * maker's own dealer list: the make, its address, and what for, in the marketplace's order.
     */
    @Serializable
    data class Make(val make: String = "", val slug: String = "", val categories: List<String> = emptyList())

    /**
     * One of its other locations (migration 109; "Explore our ranges at other locations" on a reference-site dealer's
     * store page): another store on show that the business has linked with its own, by name, in its own colours, with
     * where it is and how many listings it has live.
     */
    @Serializable
    data class Location(
        val slug: String = "",
        val name: String = "",
        @SerialName("logo_url") val logoUrl: String? = null,
        val colour: String? = null,
        val suburb: String? = null,
        val state: String? = null,
        val listings: Int = 0,
    )

    /** One of the store's own pages (opening hours, payment and pick-up): plain text. */
    @Serializable
    data class InfoPage(val title: String = "", val body: String = "")

    /** A banner taking turns above the listings: its picture, what it says, and the category or search it narrows to. */
    @Serializable
    data class Promo(val path: String = "", val alt: String = "", val cat: String? = null, val q: String? = null, val url: String? = null)

    @Serializable
    data class Store(
        val slug: String = "",
        val name: String = "",
        val tagline: String? = null,
        val colour: String? = null,
        val abn: String? = null,
        val licence: String? = null,
        val phone: String? = null,
        val website: String? = null,
        val suburb: String? = null,
        val state: String? = null,
        /** Its street address and postcode (migration 110), when the business gives them. */
        val street: String? = null,
        val postcode: String? = null,
        val about: String? = null,
        @SerialName("logo_url") val logoUrl: String? = null,
        @SerialName("banner_url") val bannerUrl: String? = null,
        val pages: List<InfoPage> = emptyList(),
        val promos: List<Promo> = emptyList(),
        /** Its opening hours (migration 79): each open day's opening and closing ("mon": ["08:30", "17:30"]); a day not
         *  there, or null, is closed. On its own state's clock. */
        val hours: Map<String, List<String>?> = emptyMap(),
        /** Whether it takes trade-ins (its listings' trade-in form, migration 79). */
        @SerialName("trade_ins") val tradeIns: Boolean = false,
        /** What else it offers (migration 107; the reference site's Dealer Services), while its package includes them: none otherwise. */
        val services: List<DealerService> = emptyList(),
        /** Where it is on the map (migration 166), once the business has put its pin there. */
        val map: StoreMap? = null,
    )
}

/**
 * Stores' words (assets/shared.json "words.stores", from src/lib/pageWords.ts' STORES_PAGE and STORE_PAGE): the list's and a
 * store page's, with the sentences that have a name or a number in them written here (held by app.json).
 */
@Serializable
data class StoreWords(
    val list: Map<String, String> = emptyMap(),
    val page: Map<String, String> = emptyMap(),
    /** The search box shows on a store with this many live (STORE_SEARCH_FROM). */
    val searchFrom: Int = 7,
    /** Each banner shows this long before the next (STORE_PROMO_SECONDS). */
    val promoSeconds: Int = 6,
    /** The days of the week, Monday first, as a store's opening hours list them (HOURS_DAYS). */
    val days: List<Choice> = emptyList(),
    /** Its dealer services' tiles (migration 107). */
    val services: ServiceWords = ServiceWords(),
    /** What a make it's an authorised dealer for can be for, in the marketplace's order (MAKE_CATEGORIES), and each as a
     *  sentence says it (MAKE_KINDS; migration 111). */
    val makeCategories: List<String> = emptyList(),
    val makeKinds: Map<String, String> = emptyMap(),
) {
    operator fun get(key: String): String = page[key] ?: ""

    /** The makes a store is an authorised dealer for, as a sentence (authorisedSentence()): "Authorised dealer for Toyota
     *  (cars and buses) and Isuzu (trucks).", or nothing without one. */
    fun authorised(makes: List<StorePage.Make>): String {
        fun and(items: List<String>) = if (items.size < 2) items.joinToString("") else "${items.dropLast(1).joinToString(", ")} and ${items.last()}"
        val line = and(makes.filter { it.make.isNotEmpty() }.map { m ->
            val kinds = and(makeCategories.filter { it in m.categories }.mapNotNull { makeKinds[it] })
            if (kinds.isEmpty()) m.make else "${m.make} ($kinds)"
        })
        return if (line.isEmpty()) "" else "${this["authorised"]} $line."
    }
    fun aboutDefault(name: String) = "$name sells on Tyrebiter."
    fun selling(n: Int) = "Selling now${if (n > 0) " ($n)" else ""}."
    fun all(n: Int) = "All ($n)"
    fun category(name: String, n: Int) = "$name ($n)"
    fun bannerOf(i: Int, n: Int) = "$i of $n"
    fun showBanner(i: Int, n: Int) = "Show banner $i of $n"
    /** One of its other locations' listings live (migration 109): "12 listings", "1 listing" or "Nothing live right now". */
    fun locationCount(n: Int) = when (n) { 0 -> "Nothing live right now"; 1 -> "1 listing"; else -> "$n listings" }
    /** Where one of its other locations is and how many it has live: "Yatala QLD · 12 listings" (storeLocationLine()). */
    fun locationLine(suburb: String?, state: String?, listings: Int): String =
        listOf(listOfNotNull(suburb, state).filter { it.isNotEmpty() }.joinToString(" "), locationCount(listings)).filter { it.isNotEmpty() }.joinToString(" · ")
    fun locationLine(l: StorePage.Location) = locationLine(l.suburb, l.state, l.listings)
}

/** A store's lines and its search, the website's own (src/lib/pageWords.ts, stores.ts, abn.ts), held by app.json. The iPhone app's are the same. */
object StoreLines {
    /** One day's opening hours in words (hoursLine()): "8:30 am to 5:30 pm", or "Closed". */
    fun hoursLine(hours: Map<String, List<String>?>, day: String): String {
        val h = hours[day]
        return if (h != null && h.size == 2) "${BuyLines.enquiryTime(h[0])} to ${BuyLines.enquiryTime(h[1])}" else "Closed"
    }

    /** "51 824 753 556": an ABN's digits in fours after the first two (formatAbn()). */
    fun formatAbn(v: String?): String {
        val d = (v ?: "").filter { !(it.isWhitespace() || it == '-') }
        return if (d.length == 11 && d.all { it in '0'..'9' }) "${d.substring(0, 2)} ${d.substring(2, 5)} ${d.substring(5, 8)} ${d.substring(8, 11)}" else d
    }

    private fun join(parts: List<String?>, sep: String) = parts.filterNotNull().filter { it.isNotEmpty() }.joinToString(sep)

    /** The line under a store's name: where it is, its licence and its ABN (storeMeta()). */
    fun meta(suburb: String?, state: String?, licence: String?, abn: String?): String =
        join(listOf(join(listOf(suburb, state), " "), licence, if (abn.isNullOrEmpty()) null else "ABN ${formatAbn(abn)}"), " · ")

    /** A store's address on its page (storeAddress(), migration 110): "12 Example Street, Launceston TAS 7250", or
     *  "Launceston TAS" without a street address; nothing without a place. */
    fun address(street: String?, suburb: String?, state: String?, postcode: String?): String =
        join(listOf(street?.trim(), join(listOf(suburb?.trim(), state?.trim(), postcode?.trim()), " ")), ", ")

    /** A store in the list: where it is and its licence (storePlace()). */
    fun place(suburb: String?, state: String?, licence: String?): String = join(listOf(join(listOf(suburb, state), " "), licence), " · ")

    /** Its record: its ID checked, and how long it's been a member (storeRecord()). */
    fun record(idVerified: Boolean, since: String?, words: StoreWords): String =
        join(listOf(if (idVerified) words["idVerified"] else null, Words.sinceLine(since)), " · ")

    /** What a store's search reads of a listing. */
    data class Fields(val title: String?, val make: String?, val model: String?, val year: String?, val subtitle: String?, val category: String?)

    /** A store's own listings that match: every word typed is in the title, make, model, year or subtitle, in the category picked (storeSearch()). */
    fun <T> search(lots: List<T>, text: String, category: String?, fields: (T) -> Fields): List<T> {
        val words = text.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        return lots.filter { lot ->
            val l = fields(lot)
            if (!category.isNullOrEmpty() && l.category != category) return@filter false
            val hay = listOf(l.title, l.make, l.model, l.year, l.subtitle).filterNotNull().filter { it.isNotEmpty() }.joinToString(" ").lowercase()
            words.all { hay.contains(it) }
        }
    }

    /** The categories a store has live, with how many in each, most first (ties in the order they first appear). */
    fun <T> categories(lots: List<T>, fields: (T) -> Fields): List<Pair<String, Int>> {
        val n = LinkedHashMap<String, Int>()
        for (lot in lots) fields(lot).category?.takeIf { it.isNotEmpty() }?.let { n[it] = (n[it] ?: 0) + 1 }
        return n.entries.toList().sortedByDescending { it.value }.map { it.key to it.value }
    }

    /** The search a store's page starts with, from its link (?cat= and ?q=, as a banner links): a category the marketplace sells, and the words (storeStart()). */
    fun start(cat: String?, q: String?, sold: List<String>): Pair<String?, String> = (cat?.takeIf { it in sold }) to (q ?: "").take(40)
}

/** What a store's search reads of the listing. */
val CardLot.storeFields: StoreLines.Fields get() = StoreLines.Fields(title, make, model, year?.toString(), subtitle, category)

/** Every store on show, newest first. */
suspend fun TyrebiterApi.stores(): List<StoreCard> = TyrebiterApi.json.decodeFromString(ListSerializer(StoreCard.serializer()), publicGet("/api/stores"))

/** A store's own page (not found unless it's on show). */
suspend fun TyrebiterApi.store(slug: String): StorePage =
    TyrebiterApi.json.decodeFromString(StorePage.serializer(), publicGet("/api/stores/${TyrebiterApi.enc(slug.lowercase())}"))
