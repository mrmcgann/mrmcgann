package au.com.tyrebiter.app.ui

import au.com.tyrebiter.app.data.AlertAct
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.AlertStep
import au.com.tyrebiter.app.data.ListingStart
import java.net.URI
import java.util.concurrent.atomic.AtomicLong

/**
 * Where you are in the app. Each tab keeps its own stack of these, so going back works the reference site's way. Every route
 * writes itself as a short key, so the stacks survive the phone turning or the app being put away.
 */
sealed interface Route {
    val key: String

    data object Discover : Route { override val key = "discover" }
    data object Categories : Route { override val key = "categories" }
    data object Search : Route { override val key = "search" }

    /** Results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending"). */
    data class Results(val query: String, val title: String) : Route { override val key = "results:$title\u0000$query" }
    /** A listing, at a [step] when an alert's button asked for one (migration 174): its next bid ready to check, say. */
    data class Listing(val id: Long, val step: AlertStep? = null) : Route { override val key = "lot:$id${step.key}" }

    data object Notifications : Route { override val key = "notifications" }
    data object Watchlists : Route { override val key = "watchlists" }
    /** The member's saved searches on their own (the website's /watchlist#searches: migration 153), on Watchlists. */
    data object SavedSearches : Route { override val key = "saved-searches" }
    data object Account : Route { override val key = "account" }

    // a member's own screens, on My Tyrebiter
    data object Details : Route { override val key = "details" }
    data object Alerts : Route { override val key = "alerts" }
    data object Balance : Route { override val key = "balance" }
    data object DeleteAccount : Route { override val key = "delete-account" }
    /** Log-in and security, while our own sign-in is on. */
    data object Security : Route { override val key = "security" }
    /** The listings they've looked at while logged in (migration 122), as the reference site's account pages has them. */
    data object RecentlyViewed : Route { override val key = "recently-viewed" }
    /** The cards they pay Tyrebiter's fees with (migration 132), as the reference site's Payment methods. */
    data object SavedCards : Route { override val key = "saved-cards" }
    /** The vehicle history reports they've bought (migration 160): back from Stripe's page in the phone's browser ([session]),
     *  the one that's just been paid for. And one of them, read here. */
    data class Reports(val session: String? = null) : Route { override val key = "reports:${session.orEmpty()}" }
    data class Report(val id: String) : Route { override val key = "report:$id" }
    /** The couriers they've booked (migration 162; back from Stripe's page, the one that's just been paid for), one of them, and
     *  booking one: for a sale of theirs, or for anything else. */
    data class Couriers(val session: String? = null) : Route { override val key = "couriers:${session.orEmpty()}" }
    data class Courier(val id: Long) : Route { override val key = "courier:$id" }
    data class NewCourier(val sale: String? = null) : Route { override val key = "new-courier:${sale.orEmpty()}" }

    // buying: the member's purchases, one of them (paying the seller, pick-up, feedback), and a member's public page
    data object Purchases : Route { override val key = "purchases" }
    data class Purchase(val id: String) : Route { override val key = "purchase:$id" }
    data class Member(val name: String) : Route { override val key = "member:$name" }

    /** A dispute report (migration 96), for the buyer or the seller; one just filed says when a picture couldn't be kept. And
     *  filing one about a purchase. */
    data class Dispute(val id: Long, val picturesKept: Boolean = true) : Route { override val key = "dispute:$id:${if (picturesKept) "" else "no"}" }
    data class FileDispute(val invoice: String) : Route { override val key = "file-dispute:$invoice" }

    /** Live chat (migration 137): the member's chats with businesses, one of them, and a listing's (their open one about
     *  it, else a new one written into from the listing: never from a link). */
    data object Chats : Route { override val key = "chats" }
    data class Chat(val id: Int) : Route { override val key = "chat:$id" }
    data class LotChat(val lot: Long) : Route { override val key = "lot-chat:$lot" }

    /**
     * Selling: List an item, a new listing or a draft of theirs to finish. Each time it's opened is its own (the nonce),
     * so listing another starts afresh, while turning the phone or topping up on the way keeps where they were. A new one
     * can [start] with its details filled in, as a link has them ("title=2018+Toyota+HiLux&make=…": Value my car's).
     */
    data class ListItem(val id: Long? = null, val nonce: Long = Nonces.next(), val start: String = "") : Route { override val key = "list:${id ?: ""}:$nonce:$start" }

    /** My listings, at a tab ("referred", the website's ?tab=) or the one that needs them first. */
    data class MyListings(val tab: String? = null) : Route { override val key = "mine:${tab.orEmpty()}" }
    /** One of the seller's own listings, with what it needs next. */
    data class MyListing(val id: Long, val step: AlertStep? = null) : Route { override val key = "my-listing:$id${step.key}" }
    /** The seller's shipping templates (migrations 92 to 94): made here, put on as many listings as they like. */
    data object ShippingTemplates : Route { override val key = "shipping-templates" }
    /** A business's 360° spins (build 17), for whoever makes them on its team: its listings, and one of them, taken with this
     *  device's camera. */
    data object DealerSpins : Route { override val key = "dealer-spins" }
    data class DealerSpin(val id: Long) : Route { override val key = "dealer-spin:$id" }

    /** Every store, and a store's own page (from a banner's link: its listings in a category, or searched for words). */
    data object Stores : Route { override val key = "stores" }
    data class Store(val slug: String, val cat: String? = null, val q: String? = null) : Route {
        override val key = "store:$slug\u0000${cat.orEmpty()}\u0000${q.orEmpty()}"
    }

    /** Up to four listings side by side (the ones picked, or a link's ?ids=). */
    data class Compare(val ids: List<Long>) : Route { override val key = "compare:${ids.joinToString(",")}" }

    /** A legal document (terms, seller-terms, website-terms or privacy), at a section when the link names one, and Help. */
    data class Legal(val doc: String, val anchor: String? = null) : Route { override val key = "legal:$doc\u0000${anchor.orEmpty()}" }
    data class Help(val anchor: String? = null) : Route { override val key = "help:${anchor.orEmpty()}" }

    /**
     * Finance (a repayment calculator, then the lenders we compare) and insurance (the insurers we compare), from a
     * listing (?lot=), a price (?price=) or what's being insured (?make=&model=&year=).
     */
    data class Finance(val lot: Long? = null, val price: String? = null) : Route { override val key = "finance:${lot ?: ""}\u0000${price.orEmpty()}" }
    data class Insurance(val lot: Long? = null, val make: String? = null, val model: String? = null, val year: String? = null) : Route {
        override val key = "insurance:${lot ?: ""}\u0000${make.orEmpty()}\u0000${model.orEmpty()}\u0000${year.orEmpty()}"
    }

    /** Before you buy (migration 160): booking an inspection, for a listing or anywhere, and finding a mechanic near a place
     *  ("Toowoomba, QLD 4350"). */
    data class Inspections(val lot: Long? = null) : Route { override val key = "inspections:${lot ?: ""}" }
    data class Mechanics(val near: String? = null, val within: String? = null) : Route { override val key = "mechanics:${near.orEmpty()}\u0000${within.orEmpty()}" }

    /** Value my car (migration 161), asked for what a link says ("make=Toyota&model=HiLux&year=2018"), or nothing yet. */
    data class Value(val query: String = "") : Route { override val key = "value:$query" }

    /** Reviews & advice (migration 168): its front page, a section of it (or, without one, a search of all of it) narrowed by
     *  the make and model it's about, and one piece. */
    data object Reading : Route { override val key = "reading" }
    data class ReadingList(val section: String?, val q: String? = null, val make: String? = null, val model: String? = null) : Route {
        override val key = "reading-list:" + listOf(section, make, model, q).joinToString("\u0000") { it.orEmpty() }
    }
    data class Article(val section: String, val slug: String) : Route { override val key = "article:$section\u0000$slug" }

    /** The New Car Showroom (migration 168): its makes, one make's models, and one model. */
    data object Showroom : Route { override val key = "showroom" }
    data class ShowroomMake(val slug: String) : Route { override val key = "showroom-make:$slug" }
    data class ShowroomModel(val make: String, val slug: String) : Route { override val key = "showroom-model:$make\u0000$slug" }

    // signing in, joining and a forgotten password open over the top (never on a tab's stack)
    data object SignIn : Route { override val key = "signin" }
    /** Joining at a step: 1 the account, 2 details, 3 the mobile, 4 the top-up. */
    data class Join(val step: Int = 1) : Route { override val key = "join:$step" }
    data object Forgot : Route { override val key = "forgot" }

    /** The tab a member's screen belongs on (a link to the watchlist opens Watchlists, say), or none: it opens where you are. */
    val home: Tab? get() = when (this) {
        Notifications -> Tab.Notifications
        Watchlists, SavedSearches -> Tab.Watchlists
        Account, Details, Alerts, Balance, DeleteAccount, Security, RecentlyViewed, SavedCards, is Reports, is Report, is Couriers, is Courier, is NewCourier, Purchases, is Purchase,
        is Dispute, is FileDispute,
        is MyListings, is MyListing, ShippingTemplates, DealerSpins, is DealerSpin, Chats, is Chat -> Tab.Account
        else -> null
    }

    /** The page itself, whichever step it's opened at. */
    val page: Route get() = when (this) {
        is Listing -> Listing(id)
        is MyListing -> MyListing(id)
        else -> this
    }

    /** The step asked for the [n]th time ([AlertStep.time]): asked for again, it's asked again. */
    fun pressed(n: Int): Route = when (this) {
        is Listing -> copy(step = step?.copy(time = n))
        is MyListing -> copy(step = step?.copy(time = n))
        else -> this
    }

    /** Opens over the top rather than on a tab. */
    val overlay: Boolean get() = this == SignIn || this == Forgot || this is Join

    /** Shown beside My Tyrebiter's menu in a wide window: its own pages, and Help, the legal documents, Find a mechanic,
     *  Value my car, the New Car Showroom and Reviews & advice opened from it. */
    val beside: Boolean get() = home == Tab.Account || reading || this is Mechanics || this is Value || this == Showroom || this == Reading

    /** Help or a legal document: read in the app, whatever's on screen (the links in their copy, and to them). */
    val reading: Boolean get() = this is Legal || this is Help

    /** The page of My Tyrebiter's menu a screen is under: a purchase is under Purchases, shipping templates under My listings. */
    val menu: Route get() = when (this) {
        is Purchase, is FileDispute -> Purchases
        is Chat, is LotChat -> Chats
        is Reports, is Report -> Reports()
        is Couriers, is Courier, is NewCourier -> Couriers()
        is Mechanics -> Mechanics()
        is Value -> Value()
        is MyListings, is MyListing, ShippingTemplates -> MyListings()
        is DealerSpin -> DealerSpins
        is Legal, is Help -> Help()
        else -> this
    }

    companion object {
        fun from(key: String): Route? = when {
            key == "discover" -> Discover
            key == "categories" -> Categories
            key == "search" -> Search
            key == "notifications" -> Notifications
            key == "watchlists" -> Watchlists
            key == "saved-searches" -> SavedSearches
            key == "account" -> Account
            key == "details" -> Details
            key == "alerts" -> Alerts
            key == "balance" -> Balance
            key == "delete-account" -> DeleteAccount
            key == "security" -> Security
            key == "recently-viewed" -> RecentlyViewed
            key == "saved-cards" -> SavedCards
            key.startsWith("reports:") -> Reports(key.removePrefix("reports:").ifEmpty { null })
            key.startsWith("report:") -> key.removePrefix("report:").takeIf { it.isNotEmpty() }?.let(::Report)
            key.startsWith("couriers:") -> Couriers(key.removePrefix("couriers:").ifEmpty { null })
            key.startsWith("courier:") -> key.removePrefix("courier:").toLongOrNull()?.takeIf { it > 0 }?.let(::Courier)
            key.startsWith("new-courier:") -> NewCourier(key.removePrefix("new-courier:").ifEmpty { null })
            key.startsWith("inspections:") -> Inspections(key.removePrefix("inspections:").toLongOrNull()?.takeIf { it > 0 })
            key.startsWith("mechanics:") -> key.removePrefix("mechanics:").split('\u0000').takeIf { it.size == 2 }?.let { Mechanics(it[0].ifEmpty { null }, it[1].ifEmpty { null }) }
            key.startsWith("value:") -> Value(key.removePrefix("value:"))
            key == "reading" -> Reading
            key.startsWith("reading-list:") -> key.removePrefix("reading-list:").split('\u0000').takeIf { it.size == 4 }?.map { it.ifEmpty { null } }?.let { ReadingList(it[0], it[3], it[1], it[2]) }
            key.startsWith("article:") -> key.removePrefix("article:").split('\u0000').takeIf { it.size == 2 && it[1].isNotEmpty() }?.let { Article(it[0], it[1]) }
            key == "showroom" -> Showroom
            key.startsWith("showroom-make:") -> key.removePrefix("showroom-make:").takeIf { it.isNotEmpty() }?.let(::ShowroomMake)
            key.startsWith("showroom-model:") -> key.removePrefix("showroom-model:").split('\u0000').takeIf { it.size == 2 && it[1].isNotEmpty() }?.let { ShowroomModel(it[0], it[1]) }
            key == "purchases" -> Purchases
            key == "chats" -> Chats
            key.startsWith("chat:") -> key.removePrefix("chat:").toIntOrNull()?.takeIf { it > 0 }?.let(::Chat)
            key.startsWith("lot-chat:") -> key.removePrefix("lot-chat:").toLongOrNull()?.takeIf { it > 0 }?.let(::LotChat)
            key.startsWith("purchase:") -> key.removePrefix("purchase:").takeIf { it.isNotEmpty() }?.let(::Purchase)
            key.startsWith("dispute:") -> key.removePrefix("dispute:").split(':').takeIf { it.size == 2 }?.let { (id, kept) -> id.toLongOrNull()?.takeIf { it > 0 }?.let { Dispute(it, kept != "no") } }
            key.startsWith("file-dispute:") -> key.removePrefix("file-dispute:").takeIf { it.isNotEmpty() }?.let(::FileDispute)
            key == "shipping-templates" -> ShippingTemplates
            key == "dealer-spins" -> DealerSpins
            key.startsWith("dealer-spin:") -> key.removePrefix("dealer-spin:").toLongOrNull()?.takeIf { it > 0 }?.let(::DealerSpin)
            key.startsWith("member:") -> key.removePrefix("member:").takeIf { it.isNotEmpty() }?.let(::Member)
            key.startsWith("list:") -> key.removePrefix("list:").split(':', limit = 3).takeIf { it.size == 3 }?.let { (id, nonce, start) ->
                nonce.toLongOrNull()?.let { ListItem(id.toLongOrNull()?.takeIf { n -> n > 0 }, it, start) }
            }
            key.startsWith("mine:") -> MyListings(key.removePrefix("mine:").ifEmpty { null })
            key.startsWith("my-listing:") -> stepped(key.removePrefix("my-listing:"))?.takeIf { it.first > 0 }?.let { (id, step) -> MyListing(id, step) }
            key == "stores" -> Stores
            key.startsWith("store:") -> key.removePrefix("store:").split('\u0000').takeIf { it.size == 3 && it[0].isNotEmpty() }?.let {
                Store(it[0], it[1].ifEmpty { null }, it[2].ifEmpty { null })
            }
            key.startsWith("compare:") -> Compare(key.removePrefix("compare:").split(',').mapNotNull { it.toLongOrNull()?.takeIf { n -> n > 0 } })
            key.startsWith("legal:") -> key.removePrefix("legal:").split('\u0000').takeIf { it.size == 2 && it[0].isNotEmpty() }?.let { Legal(it[0], it[1].ifEmpty { null }) }
            key.startsWith("help:") -> Help(key.removePrefix("help:").ifEmpty { null })
            key.startsWith("finance:") -> key.removePrefix("finance:").split('\u0000').takeIf { it.size == 2 }?.let {
                Finance(it[0].toLongOrNull()?.takeIf { n -> n > 0 }, it[1].ifEmpty { null })
            }
            key.startsWith("insurance:") -> key.removePrefix("insurance:").split('\u0000').takeIf { it.size == 4 }?.let {
                Insurance(it[0].toLongOrNull()?.takeIf { n -> n > 0 }, it[1].ifEmpty { null }, it[2].ifEmpty { null }, it[3].ifEmpty { null })
            }
            key == "signin" -> SignIn
            key == "forgot" -> Forgot
            key.startsWith("join:") -> key.removePrefix("join:").toIntOrNull()?.takeIf { it in 1..5 }?.let(::Join)
            key.startsWith("lot:") -> stepped(key.removePrefix("lot:"))?.let { (id, step) -> Listing(id, step) }
            key.startsWith("results:") -> key.removePrefix("results:").split('\u0000', limit = 2).takeIf { it.size == 2 }?.let { Results(it[1], it[0]) }
            else -> null
        }

        /**
         * A link to the website that the app opens itself (App Links, an alert's link): a listing, a search, the
         * watchlist, the account's pages, a member's page, List an item, My listings, signing in and joining. The iPhone
         * app reads them the same way.
         */
        fun fromLink(link: String?): Route? {
            if (link == null || !(link.startsWith("/") || link.startsWith("http"))) return null
            val uri = runCatching { URI(if (link.startsWith("/")) "https://tyrebiter.com.au$link" else link) }.getOrNull() ?: return null
            val parts = (uri.path ?: return null).split('/').filter { it.isNotEmpty() }
            return when {
                parts.size == 2 && parts[0] == "lot" -> parts[1].toLongOrNull()?.takeIf { it > 0 }?.let(::Listing)
                parts == listOf("auctions") -> (uri.rawQuery ?: "").let { q -> Results(q, if (q.isEmpty()) "All listings" else "Search results") }
                // an alert about new matches opens the saved searches themselves
                parts == listOf("watchlist") -> if (uri.rawFragment == "searches") SavedSearches else Watchlists
                parts == listOf("account") -> Account
                parts == listOf("account", "notifications") -> Notifications
                parts == listOf("account", "balance") -> Balance
                parts == listOf("account", "security") -> Security
                parts == listOf("account", "recently-viewed") -> RecentlyViewed
                parts == listOf("account", "cards") -> SavedCards
                parts == listOf("account", "reports") -> Reports(query(uri, "session")?.takeIf { Regex("cs_[A-Za-z0-9_]+").matches(it) })
                parts.size == 3 && parts[0] == "account" && parts[1] == "reports" -> Report(parts[2])
                parts == listOf("account", "couriers") -> Couriers(query(uri, "session")?.takeIf { Regex("cs_[A-Za-z0-9_]+").matches(it) })
                parts == listOf("account", "couriers", "new") -> NewCourier(query(uri, "sale")?.ifEmpty { null })
                parts.size == 3 && parts[0] == "account" && parts[1] == "couriers" -> parts[2].toLongOrNull()?.takeIf { it > 0 }?.let(::Courier)
                parts == listOf("account", "chats") -> Chats
                parts.size == 3 && parts[0] == "account" && parts[1] == "chats" -> parts[2].toIntOrNull()?.takeIf { it > 0 }?.let(::Chat)
                parts.size == 3 && parts[0] == "account" && parts[1] == "invoices" -> Purchase(parts[2])
                parts.size == 4 && parts[0] == "account" && parts[1] == "invoices" && parts[3] == "dispute" -> FileDispute(parts[2])
                parts.size == 3 && parts[0] == "account" && parts[1] == "disputes" -> parts[2].toLongOrNull()?.takeIf { it > 0 }?.let(::Dispute)
                parts.size == 2 && parts[0] == "members" -> Member(parts[1])
                parts == listOf("sell", "new") -> query(uri, "id")?.toLongOrNull()?.takeIf { it > 0 }.let { id ->
                    ListItem(id, start = if (id == null) ListingStart.from(uri.rawQuery)?.query.orEmpty() else "")
                }
                parts == listOf("sell", "dashboard") -> MyListings(
                    (uri.rawQuery ?: "").split('&').firstNotNullOfOrNull { p -> p.split('=', limit = 2).takeIf { it.size == 2 && it[0] == "tab" }?.get(1) }?.ifEmpty { null },
                )
                parts == listOf("sell", "shipping-templates") -> ShippingTemplates
                parts == listOf("dealer", "spins") -> DealerSpins
                parts == listOf("signin") -> SignIn
                parts == listOf("join") -> Join(1)
                parts == listOf("forgot") -> Forgot
                parts == listOf("stores") -> Stores
                parts.size == 2 && parts[0] == "stores" -> query(uri, "cat").let { cat -> Store(parts[1].lowercase(), cat, query(uri, "q")) }
                parts == listOf("compare") -> Compare(au.com.tyrebiter.app.data.Compare.ids(query(uri, "ids")))
                parts.size == 1 && parts[0] in LEGAL_DOCS -> Legal(LEGAL_DOCS.getValue(parts[0]), uri.rawFragment?.ifEmpty { null })
                parts == listOf("help") -> Help(uri.rawFragment?.ifEmpty { null })
                parts == listOf("finance") -> Finance(lotParam(uri), query(uri, "price"))
                parts == listOf("inspections") -> Inspections(lotParam(uri))
                parts == listOf("mechanics") -> Mechanics(query(uri, "near"), query(uri, "within"))
                parts == listOf("value-my-car") -> Value(uri.rawQuery ?: "")
                parts == listOf("reviews-advice") -> Reading
                parts == listOf("reviews-advice", "search") -> ReadingList(null, q = query(uri, "q"))
                parts.size == 2 && parts[0] == "reviews-advice" -> query(uri, "make").let { make -> ReadingList(parts[1], make = make, model = make?.let { query(uri, "model") }) }
                parts.size == 3 && parts[0] == "reviews-advice" -> Article(parts[1], parts[2])
                parts == listOf("new-cars") -> Showroom
                parts.size == 2 && parts[0] == "new-cars" -> ShowroomMake(parts[1].lowercase())
                parts.size == 3 && parts[0] == "new-cars" -> ShowroomModel(parts[1].lowercase(), parts[2].lowercase())
                parts == listOf("insurance") -> Insurance(lotParam(uri), query(uri, "make"), query(uri, "model"), query(uri, "year"))
                else -> null
            }
        }

        /**
         * The page a button on an alert opens, at its step (migration 174): the listing's bid step, or the offer it's about.
         * Null for one that opens nothing of its own (an answer typed in the alert, or a button this app doesn't know).
         */
        fun acting(act: AlertAct, press: AlertPress): Route? {
            val lot = act.lot ?: return null
            return when (act.does) {
                AlertAct.Kind.Again, AlertAct.Kind.Bid -> if (press == AlertPress.Bid) Listing(lot, AlertStep(press)) else null
                AlertAct.Kind.Offer, AlertAct.Kind.Counter -> if (press == AlertPress.Accept || press == AlertPress.Decline) Listing(lot, AlertStep(press)) else null
                AlertAct.Kind.Offers -> act.offer?.takeIf { press == AlertPress.Accept || press == AlertPress.Counter || press == AlertPress.Decline }?.let { MyListing(lot, AlertStep(press, it)) }
                AlertAct.Kind.Answer, AlertAct.Kind.Reply -> null
            }
        }

        /** What a shortcut under the app's icon opens ([au.com.tyrebiter.app.IconShortcuts]). */
        fun held(shortcut: String): Route? = when (shortcut) {
            "search" -> Search
            "watchlist" -> Watchlists
            "listings" -> MyListings()
            "sell" -> ListItem()
            else -> null
        }

        /** The legal documents' pages on the website, by the document each shows (LEGAL_PAGES' paths). */
        val LEGAL_DOCS = mapOf("terms" to "terms", "seller-agreement" to "seller-terms", "website-terms" to "website-terms", "privacy" to "privacy")
    }
}

/** A listing's step, after its number in its key ("lot:10716|Accept|31|2"), or nothing. */
private val AlertStep?.key: String get() = if (this == null) "" else "|${press.name}|${offer ?: ""}|$time"

/** A listing's number and its step, as its key has them. */
private fun stepped(text: String): Pair<Long, AlertStep?>? {
    val parts = text.split('|')
    val id = parts[0].toLongOrNull() ?: return null
    if (parts.size != 4) return id to null
    val press = AlertPress.entries.firstOrNull { it.name == parts[1] } ?: return id to null
    return id to AlertStep(press, parts[2].toLongOrNull(), parts[3].toIntOrNull() ?: 0)
}

/** A link's value for [name] ("?cat=trailers"), read the way a browser reads it, or null when it's not there or empty. */
private fun query(uri: URI, name: String): String? = (uri.rawQuery ?: "").split('&').firstNotNullOfOrNull { p ->
    p.split('=', limit = 2).takeIf { it.size == 2 && it[0] == name }?.get(1)?.let { runCatching { java.net.URLDecoder.decode(it, "UTF-8") }.getOrNull() }
}?.ifEmpty { null }

/** The listing's number in a link (?lot=) as the website reads it (Number(), a whole number above nought), else none. */
private fun lotParam(uri: URI): Long? = query(uri, "lot")?.let { au.com.tyrebiter.app.data.FinanceLines.jsNumber(it) }
    ?.takeIf { it.isFinite() && it > 0 && it == Math.floor(it) && it <= 9_007_199_254_740_991.0 }?.toLong()

/** A new number each time a screen is opened afresh (List an item). */
private object Nonces {
    private val last = AtomicLong(System.nanoTime())
    fun next(): Long = last.incrementAndGet()
}

/** The four tabs, as the reference site's app has them. */
enum class Tab(val title: String, val icon: Ico, val root: Route) {
    Discover("Discover", Ico.Compass, Route.Discover),
    Notifications("Notifications", Ico.Bell, Route.Notifications),
    Watchlists("Watchlists", Ico.Heart, Route.Watchlists),
    Account("My Tyrebiter", Ico.User, Route.Account),
}
