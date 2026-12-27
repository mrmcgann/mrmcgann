package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Listings you might like (migration 134; src/lib/suggestWords.ts), the way the reference site's home page has "Recommended for
 * You": live listings like the ones the member looked at, watched and bid on, and their saved searches asked for, worked
 * out by the API for them alone (GET /api/suggestions), never one they've looked at, watch or are selling, and never paid
 * for. Their switch is on Recently viewed (RecentlyViewed.suggest, suggestListings()).
 */
@Serializable
data class Suggestions(
    /** The member's switch: off, none are worked out. */
    val on: Boolean = true,
    /** The listings, the most alike first, as cards. */
    val items: List<CardLot> = emptyList(),
)

/**
 * Listings you might like's words (shared.json's words.suggest = SUGGEST_LIMITS, SUGGESTIONS and SUGGEST_SWITCH):
 * Discover's row and the switch on Recently viewed.
 */
@Serializable
data class SuggestWords(
    val limits: Limits = Limits(),
    /** The row's heading ("title"), what they're picked from ("lede") and the way to the switch ("about"). */
    val row: Map<String, String> = emptyMap(),
    /** The switch's name ("title"), what it does ("hint") and what's said while it's off ("off"). */
    @SerialName("switch") val toggle: Map<String, String> = emptyMap(),
) {
    /** How many Discover asks for, how many similar listings a listing carries, the most there can be, and how many interests are looked at. */
    @Serializable
    data class Limits(val home: Int = 8, val similar: Int = 8, val max: Int = 24, val seeds: Int = 12)
}

/** The member's, the most alike first (at most `limit`, 24 at most): nothing while their switch is off. */
suspend fun TyrebiterApi.suggestions(limit: Int = 8): Suggestions =
    decode(Suggestions.serializer(), call("GET", "/api/suggestions?limit=$limit"))
