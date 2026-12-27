package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Search by photo (register section 82; src/lib/photoSearch.ts), the way the reference site's app's search by photo works: the app
 * redraws the photo as a JPEG (where and when it was taken stays on the phone; the API takes anything left off too), sends
 * it once to POST /api/lots/search/photo, and opens the search it became; the API reads it with Claude and keeps nothing.
 * The words are the website's (shared.json's words.photo).
 */
@Serializable
data class PhotoLimits(
    /** The longest side a photo is redrawn to before it's sent. */
    val side: Int = 1568,
    val upload: Int = 8_000_000,
)

@Serializable
data class PhotoWords(
    val limits: PhotoLimits = PhotoLimits(),
    /** The panel's and the results' words, by key ("title", "take", "choose", "privacy", "from", "notQuite"). */
    val words: Map<String, String> = emptyMap(),
    /** What the API says when it doesn't work, by key ("notFound", "failed", "notImage"). */
    val said: Map<String, String> = emptyMap(),
) {
    operator fun get(key: String): String = words[key] ?: ""
}

/**
 * What the API answers: the search the photo became (its filters, its address on the website, its words and heading),
 * how many it finds, and the line when it had to be wider to find anything.
 */
@Serializable
data class PhotoFound(
    val f: Map<String, String> = emptyMap(),
    val href: String = "/auctions",
    val parts: List<String> = emptyList(),
    val heading: String = "",
    val total: Int = 0,
    val widened: String? = null,
) {
    /** The search's own query, as the results screen takes it ("cat=cars&make=Toyota&model=HiLux": the website's order). */
    val query: String get() = href.substringAfter('?', "")

    /** The results' line: "Toyota HiLux, Ute". */
    val line: String get() = parts.joinToString(", ")
}

/** Searches with a photo (a JPEG the app has redrawn): the search it became, or what went wrong in the API's words. */
suspend fun TyrebiterApi.photoSearch(jpeg: ByteArray): PhotoFound {
    val body = MultipartBody.Builder().setType(MultipartBody.FORM)
        .addFormDataPart("photo", "photo.jpg", jpeg.toRequestBody("image/jpeg".toMediaType()))
        .build()
    return TyrebiterApi.json.decodeFromString(PhotoFound.serializer(), callBody("POST", "/api/lots/search/photo", body)).let { found ->
        found.copy(widened = found.widened?.takeIf { it.isNotEmpty() })
    }
}
