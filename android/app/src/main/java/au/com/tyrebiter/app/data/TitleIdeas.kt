package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// A category from a listing's title (register section 105; src/lib/titleCategory.ts and listItem.ts), the iPhone kit's
// TitleIdeas.swift in Kotlin: the seller types its title, up to three categories it could go in are offered (POST
// /api/listings/category: the rules are the API's, and the title isn't kept) and they choose one, or pick from the whole
// list. The year, make and model the title says fill the details it leaves empty.

/** A category the title could go in, with its kind when the title says ("" when the seller has to choose it). */
@Serializable
data class CategoryIdea(val category: String = "", val kind: String = "")

/** What a title says: up to three categories, the likeliest first, and its year, make and model ("" when it doesn't say). */
@Serializable
data class TitleSays(
    /** The title it's about (the app's own note: the API doesn't send it back). */
    val title: String = "",
    val ideas: List<CategoryIdea> = emptyList(),
    val year: String = "",
    val make: String = "",
    val model: String = "",
) {
    internal fun said(key: String): String = when (key) {
        "year" -> year
        "make" -> make
        else -> model
    }

    companion object {
        /** How much of a title there has to be before it's asked about, and how long after the last letter. */
        const val LEAST = 3
        const val WAIT_MS = 350L

        /** The details a title can say, in the form's own keys. */
        val FILLS = listOf("year", "make", "model")
    }
}

/**
 * The form with what its title [says] in the details its category asks for (the website's fillFromTitle()): what the
 * seller typed always stays, and so does one they cleared; only an empty detail, or one filled from an earlier title
 * ([before]), changes. With it, what's there from the title now.
 */
fun ListingForm.filledFrom(says: TitleSays, before: Map<String, String>, asks: Set<String>): Pair<ListingForm, Map<String, String>> {
    var form = this
    val filled = mutableMapOf<String, String>()
    for (k in TitleSays.FILLS) {
        val now = text(k).trim()
        val was = before[k].orEmpty()
        val said = says.said(k)
        when {
            now.isNotEmpty() && now != was -> Unit
            k !in asks -> if (now.isNotEmpty()) form = form.with(k, "")
            // taken out by the seller, and the title still says it
            now.isEmpty() && was.isNotEmpty() && said == was -> filled[k] = was
            else -> {
                form = form.with(k, said)
                if (said.isNotEmpty()) filled[k] = said
            }
        }
    }
    return form to filled
}

/** Whether any of what the title [filled] in is still there, for the line that says so (filledIn()). */
fun ListingForm.filledIn(filled: Map<String, String>): Boolean = TitleSays.FILLS.any { k -> filled[k].orEmpty().let { it.isNotEmpty() && text(k) == it } }

/** The title from the details, to use in place of theirs: only while theirs leaves some of it out (offerTitle()). */
fun SellLines.offerTitle(title: String, year: String, make: String, model: String, variant: String, parts: Boolean): String {
    fun words(s: String) = s.lowercase().split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() }
    val offer = suggestTitle(year, make, model, variant, parts)
    val has = words(title).toSet()
    return if (words(offer).any { it !in has }) offer else ""
}

/** The categories a listing's title could go in, and what else it says. Asked as it's typed; the title isn't kept. */
suspend fun TyrebiterApi.titleCategory(title: String): TitleSays =
    TyrebiterApi.json.decodeFromString(TitleSays.serializer(), call("POST", "/api/listings/category", buildJsonObject { put("title", title) }, once = true)).copy(title = title)
