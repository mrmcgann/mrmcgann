package au.com.tyrebiter.app.ui

import android.view.KeyEvent
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * Ctrl and a key, on a Chromebook or a tablet with a keyboard: searching, starting a listing, loading what's on screen again
 * (there's no pulling it down with a mouse) and the four tabs. MainActivity hears them once nothing on screen wanted the key
 * itself (a text box keeps Ctrl+C), and lists them in Android's own shortcuts helper. The iPhone app's are the same, with
 * Command.
 */
enum class Shortcut(val key: Int, val label: String) {
    Search(KeyEvent.KEYCODE_F, "Search"),
    StartListing(KeyEvent.KEYCODE_N, "Start a listing"),
    Refresh(KeyEvent.KEYCODE_R, "Load it again"),
    Discover(KeyEvent.KEYCODE_1, Tab.Discover.title),
    Notifications(KeyEvent.KEYCODE_2, Tab.Notifications.title),
    Watchlists(KeyEvent.KEYCODE_3, Tab.Watchlists.title),
    Account(KeyEvent.KEYCODE_4, Tab.Account.title);

    /** The tab it opens, if it's a tab's. */
    val tab: Tab? get() = when (this) {
        Discover -> Tab.Discover
        Notifications -> Tab.Notifications
        Watchlists -> Tab.Watchlists
        Account -> Tab.Account
        Search, StartListing, Refresh -> null
    }

    companion object {
        private val keys = MutableSharedFlow<Shortcut>(extraBufferCapacity = 1)
        /** What's been pressed, for the app to act on. */
        val pressed: SharedFlow<Shortcut> = keys.asSharedFlow()

        fun of(keyCode: Int): Shortcut? = entries.firstOrNull { it.key == keyCode }

        /** Pressed: true once the app has it (nothing's listening while it's starting or too old to use). */
        fun press(shortcut: Shortcut): Boolean = keys.subscriptionCount.value > 0 && keys.tryEmit(shortcut)
    }
}
