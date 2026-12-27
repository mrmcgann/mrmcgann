package au.com.tyrebiter.app.ui

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.core.content.edit
import au.com.tyrebiter.app.data.ShipLines

/**
 * Where the buyer's delivering to, for search results' shipping (migration 94; the reference site's "delivery location"): the state
 * chosen under Refine on this phone, else the state of the member's address (the reference site's "most recent account address").
 * Kept on this phone only, as the website keeps it in the browser: nothing about where someone is reaches the API.
 */
class DeliverTo(private val prefs: SharedPreferences?) {
    /** the state chosen here (null: the member's own) */
    var chosen by mutableStateOf(stateOf(prefs?.getString(KEY, null)))
        private set

    /** A state chosen under Refine, or none (back to the member's own). */
    fun set(state: String?) {
        val s = stateOf(state)
        chosen = s
        prefs?.edit { if (s != null) putString(KEY, s) else remove(KEY) }
    }

    /** The state chosen here, else the member's address's (null while we don't know). */
    fun state(member: MemberSession?): String? = chosen ?: stateOf(member?.profile?.state)

    companion object {
        /** The same key as the websites' (each keeps its own: this one is the phone's). */
        const val KEY = "tb-deliver-to"

        /** A state's code, never "AU" (somewhere in Australia isn't where anyone is). */
        private fun stateOf(s: String?): String? = ShipLines.destOf(s)?.takeIf { it != "AU" }
    }
}

/** This phone's choice (none in the screenshots: where they're delivering to isn't known there). */
val LocalDeliverTo = staticCompositionLocalOf<DeliverTo?> { null }
