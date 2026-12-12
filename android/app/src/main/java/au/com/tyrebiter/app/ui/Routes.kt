package au.com.tyrebiter.app.ui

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

    companion object {
        fun from(key: String): Route? = when {
            key == "discover" -> Discover
            key == "categories" -> Categories
            key == "search" -> Search
            key == "notifications" -> Notifications
            key == "watchlists" -> Watchlists
            key == "account" -> Account
            key.startsWith("lot:") -> key.removePrefix("lot:").toLongOrNull()?.let(::Listing)
            key.startsWith("results:") -> key.removePrefix("results:").split('\u0000', limit = 2).takeIf { it.size == 2 }?.let { Results(it[1], it[0]) }
            else -> null
        }

        /** A link to the website that the app can open itself (App Links): a listing, for now. */
        fun fromLink(path: String?): Route? {
            val m = Regex("^/lot/(\\d+)/?$").find(path ?: return null) ?: return null
            return m.groupValues[1].toLongOrNull()?.let(::Listing)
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
