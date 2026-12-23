package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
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
 * placeLine and distanceLine cases. The iPhone app's are the same.
 */
@Serializable
data class NearWords(
    val within: List<FilterOption> = emptyList(),
    @SerialName("default") val defaultWithin: String = "50",
    val sort: String = "near",
    val words: Map<String, String> = emptyMap(),
) {
    /** One of its words ("placeholder" -> "Suburb or postcode"). */
    operator fun get(key: String): String = words[key] ?: ""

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
}

/** The suburbs and postcodes to pick as someone types (GET /api/places: a postcode typed in full first, as itself). */
suspend fun TyrebiterApi.places(typed: String): List<Place> =
    TyrebiterApi.json.decodeFromString(ListSerializer(Place.serializer()), publicGet("/api/places?q=${TyrebiterApi.enc(typed.take(80))}"))
