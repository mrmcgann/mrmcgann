package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * A saved search: its name (from its filters), the filters as the website's own query, and how many listings are new on it
 * since the member last opened it (migration 153; register section 102), as the reference site's app counts them.
 */
@Serializable
data class SavedSearch(
    val id: String = "",
    val label: String = "",
    val query: Map<String, JsonElement> = emptyMap(),
    @SerialName("created_at") val createdAt: String? = null,
    /** How many live listings match that went live since they last opened it; null when they couldn't be counted just now. */
    @SerialName("new_count") val newCount: Int? = null,
) {
    /** The search as a link's query ("cat=cars&make=Toyota&max=30000"), its filters in order. */
    val queryString: String get() = query.keys.sorted().mapNotNull { k ->
        val v = query[k] as? JsonPrimitive ?: return@mapNotNull null
        if (v.content == "null" && !v.isString) return@mapNotNull null
        val s = if (v.isString) v.content else v.content.removeSuffix(".0")
        if (s.isEmpty()) null else "$k=${TyrebiterApi.enc(s)}"
    }.joinToString("&")

    /**
     * What opens it (savedParams() in src/lib/savedSearches.ts): its filters, newest first while something's new, and which
     * saved search it is (never sent with the search itself).
     */
    val openQuery: String get() = listOf(queryString, if ((newCount ?: 0) > 0) "sort=newest" else "", "saved=$id").filter { it.isNotEmpty() }.joinToString("&")

    companion object {
        private val ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

        /** The saved search a query opens ("…&saved=<id>"), when it's written as ours are. */
        fun idIn(query: String): String? = SearchQuery.read(query, listOf("saved"))["saved"]?.lowercase()?.takeIf { ID.matches(it) }

        /** Whether a listing went live after they last looked (isNew()): marked "New listing" in its results. */
        fun isNew(published: String?, since: String?): Boolean {
            val at = Words.instant(published) ?: return false
            return at > (Words.instant(since) ?: return false)
        }
    }
}

/**
 * The member opened one of their saved searches (POST /api/saved-searches/{id}/seen): when they looked before, and how many
 * listings are new since. Opened again within half an hour, it's the same visit.
 */
@Serializable
data class SavedSeen(val id: String = "", val since: String? = null, @SerialName("new_count") val newCount: Int? = null)

/**
 * Their words (shared.json's words.saved = SAVED_SEARCH_LIMITS and SAVED_SEARCHES): Discover's row, the count beside each and
 * its results' line, held to the website's by app.json's cases.
 */
@Serializable
data class SavedWords(val limits: Limits = Limits(), val words: Map<String, String> = emptyMap()) {
    /** The most a count shows ("99+"), and how many Discover shows. */
    @Serializable
    data class Limits(val most: Int = 99, val home: Int = 6)

    operator fun get(key: String): String = words[key] ?: ""

    private fun said(n: Int): String = if (n > limits.most) "${limits.most}+" else "$n"

    /** "3 new", "99+ new"; null when nothing is, or it couldn't be counted just now. (newCount) */
    fun count(n: Int?): String? = if (n != null && n > 0) MemberWords.fill(this["count"], mapOf("count" to said(n))) else null

    /** "3 new listings since you last looked.", "Nothing new since you last looked."; null when it couldn't be counted. (newLine) */
    fun line(n: Int?): String? = when {
        n == null -> null
        n <= 0 -> this["none"]
        n == 1 -> this["one"]
        else -> MemberWords.fill(this["some"], mapOf("count" to said(n)))
    }

    /** The ones Discover shows: those with something new first, each lot in the order they're given. (savedFirst) */
    fun first(list: List<SavedSearch>): List<SavedSearch> {
        val (some, none) = list.partition { (it.newCount ?: 0) > 0 }
        return (some + none).take(limits.home)
    }
}

@Serializable
private data class SavedAnswer(val items: List<SavedSearch> = emptyList())

/** Their saved searches, the newest saved first, each with how many listings are new since they last opened it. */
suspend fun TyrebiterApi.savedSearches(): List<SavedSearch> = parseSavedSearches(call("GET", "/api/saved-searches"))

/** They opened one, and its results are on screen. */
suspend fun TyrebiterApi.savedSearchSeen(id: String): SavedSeen =
    decode(SavedSeen.serializer(), call("POST", "/api/saved-searches/${TyrebiterApi.enc(id)}/seen", buildJsonObject { }, once = true))

/** GET /api/saved-searches' answer. */
fun parseSavedSearches(text: String): List<SavedSearch> = TyrebiterApi.json.decodeFromString(SavedAnswer.serializer(), text).items
