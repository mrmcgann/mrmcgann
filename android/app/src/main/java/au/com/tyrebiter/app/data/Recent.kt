package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Recently viewed (migration 122; src/lib/recentWords.ts), the way the reference site keeps them in its account pages: the listings a
 * member looked at while logged in, newest first, the same on the website and in this app (GET and POST
 * /api/recently-viewed), with the reference site's switch, "Remember my recent listings", that forgets them all when it's off.
 * Never their own listings.
 */
@Serializable
data class RecentlyViewed(
    /** the reference site's switch: off, nothing's kept. */
    val remember: Boolean = true,
    /** The switch for Listings you might like (migration 134), which are made from them: off, none are worked out. */
    val suggest: Boolean = true,
    /** Whether they come by email each week too (migration 135): off until the member turns it on. */
    @SerialName("suggest_email") val suggestEmail: Boolean = false,
    /** "Show me ads based on what I look at" (migration 149): on until they turn it off. */
    val ads: Boolean = true,
    /** How many are kept (the newest), and for how many days. */
    val max: Int = 50,
    val days: Int = 90,
    /** The listings, newest look first, as cards (closed ones too, as their cards say). */
    val items: List<CardLot> = emptyList(),
)

/** Recently viewed's words (shared.json's words.recent = RECENT_LIMITS, RECENT_PAGE and LOOK_AGAIN). */
@Serializable
data class RecentWords(
    val limits: Limits = Limits(),
    /** The screen's words: its title and lede, the switch, clearing them all and what's asked first, by key. */
    val page: Map<String, String> = emptyMap(),
    /** Look again's heading ("title") and its link to the rest ("all"). */
    val lookAgain: Map<String, String> = emptyMap(),
) {
    /** What's kept (the newest `max`, for `days`), and how many Discover's Look again shows. */
    @Serializable
    data class Limits(val max: Int = 50, val days: Int = 90, val home: Int = 4)

    /** One of the screen's words ("clearAsk"). */
    fun word(key: String): String = page[key] ?: ""

    /** "We keep the last 50 you looked at, for 90 days." (recentKeepLine) */
    fun keepLine(max: Int, days: Int): String = MemberWords.fill(page["keep"] ?: "", mapOf("max" to "$max", "days" to "$days"))

    /** "12 listings", "1 listing" (recentCountLine) */
    fun countLine(n: Int): String = if (n == 1) page["countOne"] ?: "" else MemberWords.fill(page["count"] ?: "", mapOf("n" to "$n"))
}

/** What's kept for the member, newest first; `open` only those still for sale (Discover's Look again), at most `limit`. */
suspend fun TyrebiterApi.recentlyViewed(open: Boolean = false, limit: Int? = null): RecentlyViewed {
    val q = listOfNotNull(if (open) "open=1" else null, limit?.let { "limit=$it" })
    return decode(RecentlyViewed.serializer(), call("GET", "/api/recently-viewed" + if (q.isEmpty()) "" else "?" + q.joinToString("&")))
}

/** Every one of them cleared: what's kept now (nothing). */
suspend fun TyrebiterApi.clearRecentlyViewed(): RecentlyViewed =
    decode(RecentlyViewed.serializer(), call("POST", "/api/recently-viewed", buildJsonObject { put("op", "clear") }))

/** the reference site's switch: off forgets them all at once and keeps no more until it's on again. */
suspend fun TyrebiterApi.rememberViewed(on: Boolean): RecentlyViewed =
    decode(RecentlyViewed.serializer(), call("POST", "/api/recently-viewed", buildJsonObject { put("op", "remember"); put("on", on) }))

/** Listings you might like's switch (migration 134): either way at once, and what's kept stays as it is. */
suspend fun TyrebiterApi.suggestListings(on: Boolean): RecentlyViewed =
    decode(RecentlyViewed.serializer(), call("POST", "/api/recently-viewed", buildJsonObject { put("op", "suggest"); put("on", on) }))

/**
 * Getting them by email each week (migration 135): the alert settings' 'suggestions' row, turned on or off from here (the
 * API records that it was said in the Android app).
 */
suspend fun TyrebiterApi.suggestEmails(on: Boolean): RecentlyViewed =
    decode(RecentlyViewed.serializer(), call("POST", "/api/recently-viewed", buildJsonObject { put("op", "suggest-email"); put("on", on) }))

/**
 * "Show me ads based on what I look at" (migration 149): off, no business's Deal Booster is shown to them for where they
 * live or what they looked at.
 */
suspend fun TyrebiterApi.adsPersonal(on: Boolean): RecentlyViewed =
    decode(RecentlyViewed.serializer(), call("POST", "/api/recently-viewed", buildJsonObject { put("op", "ads"); put("on", on) }))
