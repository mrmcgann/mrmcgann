package au.com.tyrebiter.app.ui

import java.net.URI

/**
 * Where you are in the app. Each tab keeps its own stack of these, so going back works the Trade Me way. Every route
 * writes itself as a short key, so the stacks survive the phone turning or the app being put away.
 */
sealed interface Route {
    val key: String

    data object Discover : Route { override val key = "discover" }
    data object Categories : Route { override val key = "categories" }
    data object Search : Route { override val key = "search" }

    /** Results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending"). */
    data class Results(val query: String, val title: String) : Route { override val key = "results:$title\u0000$query" }
    data class Listing(val id: Long) : Route { override val key = "lot:$id" }

    data object Notifications : Route { override val key = "notifications" }
    data object Watchlists : Route { override val key = "watchlists" }
    data object Account : Route { override val key = "account" }

    // a member's own screens, on My Tyrebiter
    data object Details : Route { override val key = "details" }
    data object Alerts : Route { override val key = "alerts" }
    data object Balance : Route { override val key = "balance" }
    data object DeleteAccount : Route { override val key = "delete-account" }

    // buying: the member's purchases, one of them (paying the seller, pick-up, feedback), and a member's public page
    data object Purchases : Route { override val key = "purchases" }
    data class Purchase(val id: String) : Route { override val key = "purchase:$id" }
    data class Member(val name: String) : Route { override val key = "member:$name" }

    // signing in, joining and a forgotten password open over the top (never on a tab's stack)
    data object SignIn : Route { override val key = "signin" }
    /** Joining at a step: 1 the account, 2 details, 3 the mobile, 4 the top-up. */
    data class Join(val step: Int = 1) : Route { override val key = "join:$step" }
    data object Forgot : Route { override val key = "forgot" }

    /** The tab a member's screen belongs on (a link to the watchlist opens Watchlists, say), or none: it opens where you are. */
    val home: Tab? get() = when (this) {
        Notifications -> Tab.Notifications
        Watchlists -> Tab.Watchlists
        Account, Details, Alerts, Balance, DeleteAccount, Purchases, is Purchase -> Tab.Account
        else -> null
    }

    /** Opens over the top rather than on a tab. */
    val overlay: Boolean get() = this == SignIn || this == Forgot || this is Join

    companion object {
        fun from(key: String): Route? = when {
            key == "discover" -> Discover
            key == "categories" -> Categories
            key == "search" -> Search
            key == "notifications" -> Notifications
            key == "watchlists" -> Watchlists
            key == "account" -> Account
            key == "details" -> Details
            key == "alerts" -> Alerts
            key == "balance" -> Balance
            key == "delete-account" -> DeleteAccount
            key == "purchases" -> Purchases
            key.startsWith("purchase:") -> key.removePrefix("purchase:").takeIf { it.isNotEmpty() }?.let(::Purchase)
            key.startsWith("member:") -> key.removePrefix("member:").takeIf { it.isNotEmpty() }?.let(::Member)
            key == "signin" -> SignIn
            key == "forgot" -> Forgot
            key.startsWith("join:") -> key.removePrefix("join:").toIntOrNull()?.takeIf { it in 1..5 }?.let(::Join)
            key.startsWith("lot:") -> key.removePrefix("lot:").toLongOrNull()?.let(::Listing)
            key.startsWith("results:") -> key.removePrefix("results:").split('\u0000', limit = 2).takeIf { it.size == 2 }?.let { Results(it[1], it[0]) }
            else -> null
        }

        /**
         * A link to the website that the app opens itself (App Links, an alert's link): a listing, a search, the
         * watchlist, the account's pages, signing in and joining. The iPhone app reads them the same way.
         */
        fun fromLink(link: String?): Route? {
            if (link == null || !(link.startsWith("/") || link.startsWith("http"))) return null
            val uri = runCatching { URI(if (link.startsWith("/")) "https://tyrebiter.com.au$link" else link) }.getOrNull() ?: return null
            val parts = (uri.path ?: return null).split('/').filter { it.isNotEmpty() }
            return when {
                parts.size == 2 && parts[0] == "lot" -> parts[1].toLongOrNull()?.takeIf { it > 0 }?.let(::Listing)
                parts == listOf("auctions") -> (uri.rawQuery ?: "").let { q -> Results(q, if (q.isEmpty()) "All listings" else "Search results") }
                parts == listOf("watchlist") -> Watchlists
                parts == listOf("account") -> Account
                parts == listOf("account", "notifications") -> Notifications
                parts == listOf("account", "balance") -> Balance
                parts.size == 3 && parts[0] == "account" && parts[1] == "invoices" -> Purchase(parts[2])
                parts.size == 2 && parts[0] == "members" -> Member(parts[1])
                parts == listOf("signin") -> SignIn
                parts == listOf("join") -> Join(1)
                parts == listOf("forgot") -> Forgot
                else -> null
            }
        }
    }
}

/** The four tabs, as Trade Me's app has them. */
enum class Tab(val title: String, val icon: Ico, val root: Route) {
    Discover("Discover", Ico.Compass, Route.Discover),
    Notifications("Notifications", Ico.Bell, Route.Notifications),
    Watchlists("Watchlists", Ico.Heart, Route.Watchlists),
    Account("My Tyrebiter", Ico.User, Route.Account),
}
