package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** A service a business offers beside what it sells (stores.services, migration 107; the reference site's Dealer Services):
 *  which, its own page about it, or none, and a workshop's motor vehicle repairer licence (migration 160). */
@Serializable
data class DealerService(val kind: String = "", val link: String? = null, val licence: String? = null)

/** One of a business's services as its tile shows it: its name, what it's about in a sentence, its link while it's one the
 *  database would keep, and a workshop's licence number, which some states ask it to show. */
data class ServiceTile(val key: String, val name: String, val about: String, val link: String?, val licence: String? = null)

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
    /** On a workshop's tile, its repairer licence ("Repairer licence {number}": migration 160). */
    @SerialName("licence") val licenceLine: String = "",
    /** Beside a business's warranties: what a buyer has without one. */
    val warranty: String = "",
    @SerialName("link") val linkRule: String = "",
    val linkMax: Int = 200,
    val licenceRule: String = "",
    val licenceMax: Int = 60,
) {
    @Serializable
    data class Kind(val key: String = "", val name: String = "", val about: String = "")

    /** "Ask about finance" */
    fun ask(about: String) = askLine.replace("{about}", about)

    /** "Hi, I'd like to ask about finance.": the email it fills in. */
    fun askText(about: String) = askTextLine.replace("{about}", about)

    /** "Repairer licence MVRL 12345" */
    fun licence(number: String) = licenceLine.replace("{number}", number)

    /** A business's services as its tiles show them (serviceTiles()): the reference site's order whatever order they came in, unknown
     *  ones left out, each link and a workshop's licence tidied and kept only while the database would keep it. */
    fun tiles(list: List<DealerService>): List<ServiceTile> {
        val given = list.filter { it.kind.isNotEmpty() }.associateBy { it.kind }
        return kinds.mapNotNull { k ->
            val s = given[k.key] ?: return@mapNotNull null
            val link = s.link.orEmpty().trim()
            val licence = if (k.key == "workshop") s.licence.orEmpty().trim().replace(Regex("\\s+"), " ") else ""
            ServiceTile(k.key, k.name, k.about, link.takeIf(::keeps), licence.takeIf(::isLicence))
        }
    }

    /** A licence number the database would keep: 3 characters or more, with a number in it. */
    private fun isLicence(licence: String): Boolean =
        licence.length in 3..licenceMax && licence.any { it in '0'..'9' } && runCatching { Regex(licenceRule).matches(licence) }.getOrDefault(false)

    /** A link the database would keep: https, a web address whose name has a dot in it, up to 200 characters. */
    fun keeps(link: String): Boolean =
        link.isNotEmpty() && link.length <= linkMax && runCatching { Regex(linkRule).matches(link) }.getOrDefault(false)
}
