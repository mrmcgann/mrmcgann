package au.com.tyrebiter.app.data

import java.util.Locale
import kotlinx.serialization.Serializable

/**
 * Where a business is (migration 166; src/lib/storeMap.ts, register section 120), as its store's page and each of its
 * listings carry it: its pin, to about a metre, and our own pictures of the map around it, the closest first (none while
 * there's no map to draw from: its address and directions still show). The pictures are our API's, so nobody's told who's
 * looking.
 */
@Serializable
data class StoreMap(val lat: Double = 0.0, val lng: Double = 0.0, val steps: List<Step> = emptyList()) {
    /** One picture in both of the app's looks, the pin in its exact middle: a path on the site. */
    @Serializable
    data class Step(val light: String = "", val dark: String = "") {
        /** The one for the look the phone's in. */
        fun picture(night: Boolean): String = if (night && dark.isNotEmpty()) dark else light
    }

    /** The pin as every maps app reads it: "-27.74212,153.22877" (pinText()). */
    val pin: String get() = String.format(Locale.ROOT, "%.5f,%.5f", lat, lng)

    /** Directions to it on Google Maps (directionsHref()): its app opens them on a phone that has it, else the browser. */
    val directions: String get() = "https://www.google.com/maps/dir/?api=1&destination=${pin.replace(",", "%2C")}"
}

/** A business's pin with the address it's for, as one of its listings carries it (store_pin()). */
@Serializable
data class StorePin(val street: String? = null, val suburb: String? = null, val state: String? = null, val postcode: String? = null) {
    /** "28 Example Road, Wacol QLD 4076" */
    val address: String get() = StoreLines.address(street, suburb, state, postcode)
}

/**
 * The map's words (assets/shared.json "words.map", from src/lib/storeMap.ts' MAP_WORDS), what each step shows (for anyone who
 * can't see the map change), which one it opens on, and a picture's size in points.
 */
@Serializable
data class MapWords(
    val words: Map<String, String> = emptyMap(),
    val steps: List<String> = emptyList(),
    val start: Int = 1,
    val width: Int = 720,
    val height: Int = 400,
) {
    operator fun get(key: String): String = words[key] ?: ""

    /** "Map with a pin on Westside Trucks" */
    fun alt(name: String): String = MemberWords.fill(this["alt"], mapOf("name" to name))

    /** What a business's map says about a listing kept somewhere else (elsewhereLine()): a different suburb or state, or nothing. */
    fun elsewhere(suburb: String?, state: String?, pin: StorePin?): String {
        val s = suburb.orEmpty().trim()
        val st = state.orEmpty().trim()
        if (s.isEmpty() || st.isEmpty()) return ""
        if (s.equals(pin?.suburb.orEmpty().trim(), ignoreCase = true) && st.equals(pin?.state.orEmpty().trim(), ignoreCase = true)) return ""
        return MemberWords.fill(this["elsewhere"], mapOf("where" to "$s, $st"))
    }
}
