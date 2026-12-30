package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.abs
import kotlin.math.floor

/**
 * A place to search near (migration 123; src/lib/places.ts): a suburb as the suggestions give it ("Toowoomba, QLD 4350",
 * what a search near it sends as `near`), or a postcode in full on its own (no name, label "4350").
 */
@Serializable
data class Place(val name: String? = null, val state: String = "", val postcode: String = "", val label: String = "")

/**
 * Near a suburb or postcode, in the filter sheet's Location (assets/shared.json words.search.near, from
 * src/lib/places.ts): the distances, the one used when none is chosen (eBay's 50 km), the order "Nearest first" is, and
 * the words, each line with its blank ({pc}, {km}, {near}). The lines are the website's, held by app.json's nearLine,
 * placeLine and distanceLine cases. The iPhone app's are the same. Pick-up near me's words are `me` (NEAR_ME, migration 125).
 */
@Serializable
data class NearWords(
    val within: List<FilterOption> = emptyList(),
    @SerialName("default") val defaultWithin: String = "50",
    val sort: String = "near",
    val words: Map<String, String> = emptyMap(),
    /** Pick-up near me's ("button" -> "Pick-up near me", "off", "failed", "none"…). */
    val me: Map<String, String> = emptyMap(),
) {
    /** One of its words ("placeholder" -> "Suburb or postcode"). */
    operator fun get(key: String): String = words[key] ?: ""

    /** One of Pick-up near me's words ("finding" -> "Finding where you are…"). */
    fun me(key: String): String = me[key] ?: ""

    /** nearWithin(): the distance chosen, or the one used when none is. */
    fun within(w: String?): String = if (w != null && within.any { it.value == w }) w else defaultWithin

    /** nearLine(): "Within 50 km of Toowoomba, QLD 4350". */
    fun line(near: String, within: String?): String = MemberWords.fill(this["line"], mapOf("km" to within(within), "near" to near))

    /** placeLine(): what a suggestion says, the suburb as it's written or "Postcode 4350". */
    fun line(p: Place): String = if (p.name != null) p.label else MemberWords.fill(this["postcode"], mapOf("pc" to p.postcode))

    /** distanceLine(): how far a listing is on its card, "12 km away" or "Under 1 km away"; nothing without a distance. */
    fun distance(km: Double?): String {
        if (km == null || !km.isFinite() || km < 0) return ""
        return if (km < 1) this["under"] else MemberWords.fill(this["away"], mapOf("km" to Words.count(floor(km + 0.5).toInt())))
    }

    companion object {
        /**
         * nearMeRound(): a coordinate as it's sent, two decimal places (about a kilometre), halves away from zero; the
         * multiplication's the website's, so the cases in app.json come out the same.
         */
        fun round(x: Double): Double {
            if (!x.isFinite()) return Double.NaN
            // Java's Math.round is JavaScript's for what's not below zero (ties up), never Kotlin's (ties to even)
            val r = Math.round(abs(x) * 100).toDouble() / 100
            return if (x < 0) -r else r
        }
    }
}

/** The suburbs and postcodes to pick as someone types (GET /api/places: a postcode typed in full first, as itself). */
suspend fun TyrebiterApi.places(typed: String): List<Place> =
    TyrebiterApi.json.decodeFromString(ListSerializer(Place.serializer()), publicGet("/api/places?q=${TyrebiterApi.enc(typed.take(80))}", once = true))

/**
 * Pick-up near me (POST /api/places/nearest, migration 125): the suburb nearest where the phone is, the point rounded to
 * about a kilometre first and sent with no sign-in, so nobody's name is on it; the API's words when there isn't one (a
 * phone overseas) or it can't be read.
 */
suspend fun TyrebiterApi.nearestPlace(lat: Double, lng: Double): Place {
    val (text, status) = publicPost("/api/places/nearest", buildJsonObject {
        put("lat", NearWords.round(lat))
        put("lng", NearWords.round(lng))
    })
    if (status !in 200..299) throw ApiFailure.from(text, status)
    return decode(Place.serializer(), text)
}
