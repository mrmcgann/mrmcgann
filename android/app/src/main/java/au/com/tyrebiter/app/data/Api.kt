package au.com.tyrebiter.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * The Tyrebiter API: one contract for the website, this app and the iPhone app. Public reads are cached at the edge
 * (Fastly) for a few seconds; a member's own calls send their token.
 */
class TyrebiterApi(
    private val siteUrl: String,
    private val client: OkHttpClient = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build(),
) {
    private suspend fun get(path: String, token: String? = null): String = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(siteUrl.trimEnd('/') + path).header("Accept", "application/json")
            .apply { if (token != null) header("Authorization", "Bearer $token") }.build()
        client.newCall(request).execute().use { res ->
            if (res.code == 404) throw NotFound()
            if (!res.isSuccessful) throw IOException("HTTP ${res.code}")
            res.body.string()
        }
    }

    suspend fun home(): Home = parseHome(get("/api/home"))

    /** One page of results for a search, given as the website's own query ("cat=cars", "q=hilux", "sort=ending"). */
    suspend fun search(query: String, page: Int = 1): SearchPage =
        json.decodeFromString(SearchPage.serializer(), get("/api/lots/search?${query.trim('&', '?')}${if (query.isBlank()) "" else "&"}page=$page"))

    suspend fun lot(id: Long): Listing = parseListing(get("/api/lots/$id"))

    companion object {
        val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }

        fun parseHome(text: String): Home = json.decodeFromString(Home.serializer(), text)

        /** A query parameter, encoded the way the website's links are ("hilux under 30k" -> "hilux+under+30k"). */
        fun enc(s: String): String = java.net.URLEncoder.encode(s, "UTF-8")

        /** The listing object carries the page's facts as well as the card's: read both from the same JSON. */
        fun parseListing(text: String): Listing {
            val bundle = json.decodeFromString(LotBundle.serializer(), text)
            val lot = json.parseToJsonElement(text).jsonObject["lot"]
            val facts = if (lot != null) json.decodeFromJsonElement(ListingFacts.serializer(), lot) else ListingFacts()
            return Listing(bundle, facts)
        }
    }
}

/** The listing (or page) isn't there: taken down, or never was. */
class NotFound : IOException("not found")
