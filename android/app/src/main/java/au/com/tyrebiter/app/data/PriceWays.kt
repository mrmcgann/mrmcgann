package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable
import kotlin.math.ceil
import kotlin.math.floor

// How an asking price shows (build 14; migration 164; register section 118), as the website's src/lib/priceWays.ts has it: with
// its GST in it, plus GST, or on application for something new.
//
// A price plus GST never shows by itself. Wherever any part of a price is shown, the whole of it is too, just as big (the
// Australian Consumer Law, s 48). So the full price is what's kept (asking_price), and the price before GST is only ever worked
// out from it. Held to the website's by the cases in tests/fixtures/words/app.json, which the iPhone app's tests read too.

/** An asking price as a listing shows it: "$49,500"; "$45,000 + GST" with the full price to show beside it, just as big
 *  ([full]); or "Price on application". */
data class AskingView(val onApplication: Boolean, val price: String, val full: String? = null) {
    /** The one figure to show where there's room for only one: always the full price, or that it's on application. */
    val short: String get() = full ?: price
}

object PriceWays {
    /** The whole price of one before GST, in whole dollars (withGst()): rounded up, so it's never less than the two together. */
    fun withGst(before: Double): Double = ceil(before * 11 / 10)

    /** The price before GST of a whole price (beforeGst()): what "$45,000 + GST" is of $49,500. */
    fun beforeGst(full: Double): Double = floor(full * 10 / 11)

    /** The whole price a form's price before GST comes to (fullPrice()): while that's still the one the kept price shows, the
     *  kept price stays, to the dollar. */
    fun fullPrice(before: Double, kept: Double?): Double = if (kept != null && beforeGst(kept) == before) kept else withGst(before)

    internal fun plus(before: Double, words: WordSet): String = MemberWords.fill(words["plus"], mapOf("money" to Words.money(before)))

    /** How an asking price shows (askingView()). A list that has no price_type gives no price for one on application. */
    fun view(type: String?, asking: Double?, start: Double?, words: WordSet): AskingView {
        val full = asking ?: start ?: 0.0
        return when {
            type == "poa" || (type == null && !(full > 0)) -> AskingView(true, words["poa"])
            type == "plus_gst" -> AskingView(false, plus(beforeGst(full), words), Words.money(full))
            else -> AskingView(false, Words.money(full))
        }
    }

    /** The same in one line (askingText()): "$49,500 or near offer", "$45,000 + GST ($49,500 including GST)" or "Price on
     *  application". */
    fun text(v: AskingView, near: Boolean, words: WordSet): String {
        val price = v.full?.let { MemberWords.fill(words["both"], mapOf("plus" to v.price, "money" to it)) } ?: v.price
        return if (near && !v.onApplication) "$price ${words["nearOffer"]}" else price
    }

    /** Under Payment options, from a seller registered for GST: how the price on the listing includes it (gstLine()). */
    fun gst(status: String?, way: String?, buy: BuyWords): String = when {
        status != "inc" -> ""
        way == "plus_gst" -> buy.priceWays["gstPlus"]
        way == "poa" -> buy.priceWays["gstPoa"]
        else -> buy.lot["gstInc"]
    }
}

/** How a card's asking price shows. */
fun CardLot.askingView(buy: BuyWords): AskingView = PriceWays.view(priceType, askingPrice, startPrice, buy.priceWays)
/** How one of the seller's own shows, and in one line. */
fun MyListing.askingView(buy: BuyWords): AskingView = PriceWays.view(priceType, askingPrice, startPrice, buy.priceWays)
fun MyListing.askingText(buy: BuyWords): String = PriceWays.text(askingView(buy), false, buy.priceWays)

/** A way a price can show (PRICE_STEP), with what it means. */
@Serializable
data class PriceWay(val key: String = "", val label: String = "", val detail: String = "")

/** The price step's choice (PRICE_STEP): each way with what it means, what sells each way, and its sentences. */
@Serializable
data class PriceStepWords(
    val kinds: List<PriceWay> = emptyList(),
    /** The categories sold plus GST, and with the price on application. */
    val categories: Map<String, List<String>> = emptyMap(),
    /** The most an asking price can be. */
    val max: Double = 10_000_000.0,
    val words: WordSet = WordSet(),
) {
    internal fun sells(way: String, category: String): Boolean = way == "asking" || categories[way]?.contains(category) == true

    /** The ways a listing's price can show: its category's, of those its seller has (priceTypesFor()). */
    fun ways(category: String, has: List<String>): List<String> =
        listOf("asking", "plus_gst", "poa").filter { it == "asking" || (it in has && sells(it, category)) }

    /** The way a form's price shows, if its category can: one that can't shows the full price (priceTypeOf()). */
    fun way(form: ListingForm): String =
        form.text("price_type").takeIf { it in SPECIAL && sells(it, form.text("category")) } ?: "asking"

    /** Whether to say how a price plus GST comes: a dealer who could show one, once they've said they're registered for GST. */
    fun gstHint(category: String, has: List<String>): Boolean = "poa" in has && "plus_gst" !in has && sells("plus_gst", category)

    /** "Buyers see $45,000 + GST, and $49,500 including GST.", as the price before GST is typed (priceShows()). */
    fun shows(before: Double?, kept: Double?, buy: BuyWords): String? {
        if (before == null || before < 1) return null
        val full = PriceWays.fullPrice(before, kept)
        return if (full > max) null else MemberWords.fill(words["shows"], mapOf("plus" to PriceWays.plus(before, buy.priceWays), "money" to Words.money(full)))
    }

    /** What a sale price of [full] shows as on a listing whose price is plus GST (saleShows()). */
    fun saleShows(full: Double?, buy: BuyWords): String? =
        if (full == null || full < 1) null else MemberWords.fill(words["sale"], mapOf("plus" to PriceWays.plus(PriceWays.beforeGst(full), buy.priceWays)))

    /** How its price shows, changed: what they typed goes with it, as the full price or the one before GST (the website's
     *  pickWay()). */
    fun pick(form: ListingForm, way: String): ListingForm {
        val full = form.text("asking_price").toDoubleOrNull() ?: 0.0
        val before = form.text("price_before_gst").toDoubleOrNull() ?: 0.0
        val now = if (way(form) == "plus_gst" && before > 0) PriceWays.fullPrice(before, full.takeIf { it > 0 }) else full
        val next = form.with("price_type", way).with("asking_price", if (now > 0) MemberWords.plain(now) else "")
        return when {
            way != "plus_gst" -> next.with("price_before_gst", "")
            now > 0 -> next.with("price_before_gst", MemberWords.plain(PriceWays.beforeGst(now)))
            else -> next
        }
    }

    /** Before a form moves to another category: one that can't show its price the way it does now goes back to the full price. */
    fun keep(form: ListingForm, category: String): ListingForm {
        val way = form.text("price_type")
        return if (way in SPECIAL && !sells(way, category)) pick(form, "asking") else form
    }
}

/** The two ways a price can show that aren't the full one alone. */
private val SPECIAL = listOf("plus_gst", "poa")
