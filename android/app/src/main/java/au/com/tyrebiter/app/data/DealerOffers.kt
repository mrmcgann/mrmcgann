package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// A business's special offer and its finance offer on its listing (migration 163; register section 117; src/lib/listingOffers.ts).
// Every word and sum comes from the API, which makes them from what the business typed (specialView(), financeView()): the app only
// lays them out. An ad for credit has rules of its own (National Credit Code Parts 9 and 10): what it comes to a week, its rate and
// its comparison rate go together, no one of them bigger, with the comparison rate's warning beside them. So an answer without all
// of a finance offer is none of it, and nothing here can show a part.

/** A link out to the business's own website: what it says, and where it goes (only an ordinary secure address is ever opened). */
@Serializable
data class OfferLink(val label: String = "", val href: String = "") {
    val opens: Boolean get() = href.startsWith("https://")
}

/** "Ask about this offer": what the button says, and what the email to the business starts with. */
@Serializable
data class OfferAsk(val label: String = "", val text: String = "")

/** One line of a finance offer: what it is, and how much. */
@Serializable
data class OfferRow(val label: String = "", val value: String = "")

/** Something extra for whoever buys it while it's on (specialView()). */
@Serializable
data class SpecialOfferView(
    val tag: String = "", val title: String = "", val subtitle: String? = null, val see: String = "", val body: String = "", val until: String = "",
    val foot: String = "", val link: OfferLink? = null, val ask: OfferAsk? = null, val picture: String? = null,
)

/** A loan from one of the business's lenders, worked out on this listing's price (financeView()). */
@Serializable
data class FinanceOfferView(
    val tag: String = "", val title: String = "", val subtitle: String? = null,
    /** A week, its rate, and its comparison rate (or that it's for businesses): always the three. */
    val figures: List<OfferRow> = emptyList(),
    /** What they're worked out on, the comparison rate's warning, and who lends it. */
    val note: String = "",
    val see: String = "", val about: String = "", val rows: List<OfferRow> = emptyList(), val conditions: String? = null, val who: List<String> = emptyList(),
    val until: String = "", val link: OfferLink? = null,
    /** "Ask about finance", while the business can be emailed about it. */
    val ask: String? = null,
    val compare: String = "",
) {
    /** The three figures and the note under them. */
    val whole: Boolean get() = figures.size == 3 && figures.all { it.value.isNotEmpty() } && note.isNotEmpty()
}

/** A listing's offers (GET /api/lots/{id}'s offers); a part that can't be read is no offer at all. */
@Serializable
data class DealerOffers(@SerialName("special") private val extra: SpecialOfferView? = null, @SerialName("finance") private val loan: FinanceOfferView? = null) {
    val special: SpecialOfferView? get() = extra?.takeIf { it.title.isNotEmpty() && it.body.isNotEmpty() }
    val finance: FinanceOfferView? get() = loan?.takeIf { it.whole }
}
