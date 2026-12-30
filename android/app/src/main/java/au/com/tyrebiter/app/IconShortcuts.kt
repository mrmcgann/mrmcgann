package au.com.tyrebiter.app

import android.content.Context
import android.content.Intent
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import au.com.tyrebiter.app.data.ShortcutWords
import au.com.tyrebiter.app.ui.Route

/**
 * What's under the app's icon when it's held (docs/legal-basis.md section 128): Search, Watchlist, My listings and Start a
 * listing, as Siri has on the iPhone. Set by the app as it opens, never written in its manifest: one of those starts the app
 * again, and whatever was half written in it is gone. The words are shared.json's ("shortcuts"; src/lib/glanceWords.ts).
 */
object IconShortcuts {
    private const val SHORTCUT = "shortcut"
    private val icons = linkedMapOf(
        "search" to R.mipmap.shortcut_search, "watchlist" to R.mipmap.shortcut_watchlist,
        "listings" to R.mipmap.shortcut_listings, "sell" to R.mipmap.shortcut_sell,
    )

    fun set(context: Context, words: Map<String, ShortcutWords>) {
        ShortcutManagerCompat.setDynamicShortcuts(context, icons.entries.mapIndexedNotNull { place, (id, icon) ->
            val w = words[id] ?: return@mapIndexedNotNull null
            ShortcutInfoCompat.Builder(context, id).setShortLabel(w.short).setLongLabel(w.long).setRank(place)
                .setIcon(IconCompat.createWithResource(context, icon))
                .setIntent(Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW).putExtra(SHORTCUT, id))
                .build()
        })
    }

    /** The screen one that was just pressed opens; null when the app wasn't opened by one. */
    fun pressed(context: Context, intent: Intent): Route? {
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        val id = intent.getStringExtra(SHORTCUT) ?: return null
        return Route.held(id)?.also { ShortcutManagerCompat.reportShortcutUsed(context, id) }
    }
}
