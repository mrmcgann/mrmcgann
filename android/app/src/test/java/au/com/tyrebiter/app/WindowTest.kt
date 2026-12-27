package au.com.tyrebiter.app

import android.view.KeyEvent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.ui.AppWindow
import au.com.tyrebiter.app.ui.Layouts
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Shortcut
import au.com.tyrebiter.app.ui.Spread
import au.com.tyrebiter.app.ui.Tab
import au.com.tyrebiter.app.ui.Zoom
import au.com.tyrebiter.app.ui.across
import au.com.tyrebiter.app.ui.spread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** How the app lays itself out by its window, whatever it's in (src/lib/appLayout.ts), and how the photo viewer zooms. */
class WindowTest {
    /** A window with the side menu's share taken off, as AppFrame measures it. */
    private fun window(w: Int, h: Int): AppWindow {
        val whole = AppWindow(w.dp, h.dp)
        return whole.copy(pane = whole.width - if (whole.named) Layouts.menuNamed else if (whole.side) Layouts.menu else 0.dp)
    }

    @Test
    fun aPhoneIsAsItWas() {
        for ((w, h) in listOf(320 to 568, 360 to 780, 412 to 915, 480 to 1040)) {
            val phone = window(w, h)
            assertFalse("$w", phone.side || phone.named || phone.two || phone.paired)
            // one card across, however big the phone
            assertEquals(1, across(phone.pane - 40.dp))
        }
    }

    @Test
    fun itGoesByTheWindowAndNeverTheDevice() {
        // a tablet either way up, a folding phone opened out, a phone on its side
        val across = window(1280, 800)
        assertTrue(across.side && across.two && across.paired && !across.named)
        val upright = window(800, 1280)
        assertTrue(upright.side && !upright.two && !upright.paired)
        val folding = window(841, 701)
        assertTrue(folding.side && !folding.two && folding.paired)
        val sideways = window(915, 412)
        assertTrue(sideways.side && !sideways.two && sideways.paired && sideways.low)
        // a Chromebook's screen, a small window on it, and one dragged as narrow as a phone
        assertTrue(window(1600, 900).named)
        assertTrue(window(1024, 640).two)
        assertFalse(window(1600, 480).named)
        assertFalse(window(420, 900).side)
    }

    @Test
    fun cardsGoAsManyAcrossAsFit() {
        assertEquals(1, across(497.dp))
        assertEquals(2, across(498.dp))
        assertEquals(4, across(1128.dp))
        assertEquals(5, across(1296.dp))
    }

    @Test
    fun everyScreenSaysHowFarItSpreads() {
        assertEquals(Spread.Full, Route.Discover.spread)
        assertEquals(Spread.Page, Route.Help("h-scams").spread)
        assertEquals(Spread.Form, Route.Balance.spread)
        assertEquals(Spread.Narrow, Route.Join(2).spread)
        // My Tyrebiter's menu stays beside its own pages and what they lead to read, never beside a listing
        assertTrue(listOf(Route.Account, Route.Balance, Route.Purchase("1"), Route.MyListing(1), Route.Help(), Route.Legal("terms")).all { it.beside })
        assertTrue(listOf(Route.Listing(1), Route.Results("", ""), Route.ListItem(), Route.Compare(emptyList()), Route.Discover, Route.Watchlists).none { it.beside })
    }

    @Test
    fun aPhotoZoomsRoundTheFingersAndStopsAtItsEdges() {
        val room = IntSize(1000, 800)
        val zoom = Zoom().apply { photo = Size(1200f, 900f) }
        // the place tapped stays where it was: 200 across from the middle is still under the finger
        zoom.by(2f, Offset(200f, 100f), Offset.Zero, room)
        assertEquals(2f, zoom.scale, 0.001f)
        assertEquals(Offset(-200f, -100f), zoom.move)
        // dragged past its edge, it stops there: as it's shown it's 1000 by 750, so 2000 by 1500 at twice the size
        zoom.by(1f, Offset.Zero, Offset(5000f, -5000f), room)
        assertEquals(500f, zoom.move.x, 0.01f)
        assertEquals(-350f, zoom.move.y, 0.01f)
        // never smaller than it was, or more than five times
        zoom.by(0.01f, Offset.Zero, Offset.Zero, room)
        assertEquals(1f, zoom.scale, 0.001f)
        assertEquals(0f, zoom.move.getDistance(), 0.001f)
        assertFalse(zoom.zoomed)
        zoom.by(100f, Offset.Zero, Offset.Zero, room)
        assertEquals(Zoom.MOST, zoom.scale, 0.001f)
        // a tall photo on a wide screen stays in the middle until it's wider than the screen
        val tall = Zoom().apply { photo = Size(600f, 1200f) }
        tall.by(2f, Offset.Zero, Offset(300f, 0f), room)
        assertEquals(0f, tall.move.x, 0.001f)
        zoom.reset()
        assertEquals(1f, zoom.scale, 0.001f)
    }

    @Test
    fun theKeyboardsShortcuts() {
        assertEquals(Shortcut.Search, Shortcut.of(KeyEvent.KEYCODE_F))
        assertNull(Shortcut.of(KeyEvent.KEYCODE_C))
        assertEquals(Tab.entries, Shortcut.entries.mapNotNull { it.tab })
        // each its own key, and nothing's done with one before the app's there to hear it
        assertEquals(Shortcut.entries.size, Shortcut.entries.map { it.key }.toSet().size)
        assertFalse(Shortcut.press(Shortcut.Search))
    }
}
