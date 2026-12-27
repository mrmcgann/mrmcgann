package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** A service a business offers beside what it sells (stores.services, migration 107; the reference site's Dealer Services):
 *  which, and its own page about it, or none. */
@Serializable
data class DealerService(val kind: String = "", val link: String? = null)

/** One of a business's services as its tile shows it: its name, what it's about in a sentence, and its link while it's one
 *  the database would keep. */
data class ServiceTile(val key: String, val name: String, val about: String, val link: String?)

/**
 * The tiles' words and rule (assets/shared.json "words.stores.services", from src/lib/dealerServices.ts): the six in the reference
 * site's order, each with its name and what it's about, the sentences with their blank ({about}), and the rule a link is kept
 * by (dealer_service_link_ok()). tiles() is the website's serviceTiles(), held by app.json. The iPhone app's are the same.
 */
@Serializable
data class ServiceWords(
    val kinds: List<Kind> = emptyList(),
    val title: String = "",
    val view: String = "",
    @SerialName("ask") val askLine: String = "",
    @SerialName("askText") val askTextLine: String = "",
    val askThem: String = "",
    /** Beside a business's warranties: what a buyer has without one. */
    val warranty: String = "",
    @SerialName("link") val linkRule: String = "",
    val linkMax: Int = 200,
) {
    @Serializable
    data class Kind(val key: String = "", val name: String = "", val about: String = "")

    /** "Ask about finance" */
    fun ask(about: String) = askLine.replace("{about}", about)

    /** "Hi, I'd like to ask about finance.": the email it fills in. */
    fun askText(about: String) = askTextLine.replace("{about}", about)

    /** A business's services as its tiles show them (serviceTiles()): the reference site's order whatever order they came in, unknown
     *  ones left out, each link with spaces either side taken off and kept only while the database would keep it. */
    fun tiles(list: List<DealerService>): List<ServiceTile> {
        val links = LinkedHashMap<String, String?>()
        for (s in list) if (s.kind.isNotEmpty()) links[s.kind] = s.link
        return kinds.mapNotNull { k ->
            if (!links.containsKey(k.key)) return@mapNotNull null
            val link = (links[k.key] ?: "").trim()
            ServiceTile(k.key, k.name, k.about, if (keeps(link)) link else null)
        }
    }

    /** A link the database would keep: https, a web address whose name has a dot in it, up to 200 characters. */
    fun keeps(link: String): Boolean =
        link.isNotEmpty() && link.length <= linkMax && runCatching { Regex(linkRule).matches(link) }.getOrDefault(false)
}
