package au.com.tyrebiter.app

import au.com.tyrebiter.app.ui.Route
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Every screen can be saved as its key and restored (the phone turning, the app put away), and listing links open. */
class RoutesTest {
    @Test fun keysRoundTrip() {
        val routes = listOf(
            Route.Discover, Route.Categories, Route.Search, Route.Notifications, Route.Watchlists, Route.Account,
            Route.Listing(10716), Route.Results("cat=cars&sort=ending", "Cars"), Route.Results("q=hilux+under+30k", "HiLux under 30k"),
            Route.Details, Route.Alerts, Route.Balance, Route.DeleteAccount, Route.SignIn, Route.Join(3), Route.Forgot,
        )
        routes.forEach { assertEquals(it, Route.from(it.key)) }
        assertNull(Route.from("nowhere"))
        assertNull(Route.from("lot:abc"))
    }

    @Test fun links() {
        assertEquals(Route.Listing(10716), Route.fromLink("/lot/10716"))
        assertEquals(Route.Listing(10716), Route.fromLink("/lot/10716/"))
        assertNull(Route.fromLink("/lot/10716/photos"))
        assertEquals(Route.Results("", "All listings"), Route.fromLink("/auctions"))
        assertNull(Route.fromLink("/sell"))
        assertNull(Route.fromLink(null))
        assertNull(Route.from("join:9"))
    }
}
