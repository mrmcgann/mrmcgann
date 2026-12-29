package au.com.tyrebiter.app

import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Tab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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
        // a business's 360° spins (build 17); the rest of its dashboard is the website's
        assertEquals(Route.DealerSpins, Route.fromLink("/dealer/spins"))
        assertNull(Route.fromLink("/dealer/inbox"))
        assertNull(Route.fromLink(null))
        assertNull(Route.from("join:9"))
    }

    /** Beside a wide window's menu, the page a screen is under is the one that's marked, however it was opened. */
    @Test fun theMenusPage() {
        for (r in listOf(Route.MyListings("sold"), Route.MyListing(10717), Route.ShippingTemplates)) assertEquals(Route.MyListings(), r.menu)
        for (r in listOf(Route.DealerSpins, Route.DealerSpin(10717))) assertTrue(r.menu == Route.DealerSpins && r.home == Tab.Account && Route.from(r.key) == r)
        for (r in listOf(Route.Purchases, Route.Purchase("5a0c"), Route.FileDispute("5a0c"))) assertEquals(Route.Purchases, r.menu)
        for (r in listOf(Route.Chats, Route.Chat(3), Route.LotChat(10716))) assertEquals(Route.Chats, r.menu)
        for (r in listOf(Route.Help("h-scams"), Route.Legal("terms"))) assertEquals(Route.Help(), r.menu)
        for (r in listOf(Route.Account, Route.Balance, Route.Dispute(31))) assertEquals(r, r.menu)
    }
}
