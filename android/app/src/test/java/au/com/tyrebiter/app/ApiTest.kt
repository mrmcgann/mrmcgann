package au.com.tyrebiter.app

import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The app reads the API's own answers (saved in tests/fixtures/api, shared with the iPhone app) and the shared lists. */
class ApiTest {
    private fun resource(name: String) = File("../../tests/fixtures/api/$name").readText()

    @Test fun readsHome() {
        val home = TyrebiterApi.parseHome(resource("home.json"))
        assertEquals(2, home.ending.size)
        assertTrue(home.cats.getValue("cars") > 0)
        val lot = home.ending.first()
        assertTrue(lot.id > 0)
        assertTrue(lot.title.isNotBlank())
        assertEquals("live", lot.status)
        assertNotNull(lot.endsAt)
    }

    @Test fun readsAListing() {
        val listing = TyrebiterApi.parseListing(resource("lot.json"))
        val lot = listing.bundle.lot
        assertEquals("2018 Toyota HiLux SR5 dual cab", lot.title)
        assertEquals(2, listing.bundle.photos.size)
        assertTrue(listing.bundle.photos.all { it.url != null })
        assertEquals("rory_qld", listing.bundle.seller?.name)
        assertEquals(listOf("bank", "payid", "cash"), listing.facts.payMethods)
        assertEquals("allowed", listing.facts.pickup)
        assertTrue(listing.facts.take!!.startsWith("One owner"))
    }

    @Test fun cardWords() {
        val lot = TyrebiterApi.parseListing(resource("lot.json")).bundle.lot
        assertEquals(if (lot.bidCount == 0) "Starting price" else "Current bid · ${lot.bidCount} bid${if (lot.bidCount == 1) "" else "s"}", lot.priceLabel)
        val sold = lot.copy(status = "sold", soldPrice = 31000.0)
        assertEquals("Sold for", sold.priceLabel)
        assertEquals(31000.0, sold.shownPrice!!, 0.0)
        assertNull(sold.reserveLabel)
        assertNull(sold.buyNow)
        assertEquals("No reserve", lot.copy(status = "live", hasReserve = false).reserveLabel)
        assertEquals("Reserve met", lot.copy(status = "live", hasReserve = true, reserveMet = true).reserveLabel)
        assertNull(lot.copy(status = "live", hasReserve = true, reserveMet = false).reserveLabel)
        assertEquals(9000.0, lot.copy(status = "live", currentBid = 5000.0, buyNowPrice = 9000.0).buyNow!!, 0.0)
        assertNull(lot.copy(status = "live", currentBid = 9500.0, buyNowPrice = 9000.0).buyNow)
    }

    @Test fun sharedLists() {
        val shared = TyrebiterApi.json.decodeFromString(Shared.serializer(), File("src/main/assets/shared.json").readText())
        // the reference site's categories, with motorbike parts, motorbike gear and boat parts of their own, cars first
        assertEquals(16, shared.categories.size)
        assertEquals("cars", shared.categories.first().key)
        // one order everywhere, the reference site's own, and its six home tiles
        assertEquals(listOf("cars", "motorbikes", "boats", "car-parts"), shared.categories.take(4).map { it.key })
        assertEquals(listOf("cars", "motorbikes", "caravans", "boats", "trucks", "car-parts"), shared.tiles.map { it.key })
        assertEquals("All categories", shared.words.allCategories)
        assertEquals("Perth", shared.zone("wa").name)
        assertEquals("Brisbane", shared.zone(null).name)
        assertEquals("PayID", shared.words.pay["payid"])
        assertFalse(shared.words.authFree.isBlank())
        // logging in and out, the reference site's words (HEADER_WORDS)
        for (key in listOf("logIn", "loggingIn", "signUp", "logOut", "loggingOut", "backToLogIn")) assertFalse(key, shared.words.header[key].isNullOrBlank())
        assertEquals("Log in", shared.words.header["logIn"])
    }
}
