package au.com.tyrebiter.app.data

import kotlin.math.floor
import kotlin.math.max

/** A listing, and the member's side of it (BidSide in src/lib/bidding.ts). */
data class BidSide(
    /** The current bid (0 before anyone bids), how many bids there are, and the starting price. */
    val bid: Double,
    val bids: Int,
    val start: Double,
    /** Bidding still has a reserve to meet. */
    val reserve: Boolean = false,
    /** The Buy Now price, while they could still have it for that. */
    val buyNow: Double? = null,
    /** Whether they're in front; the most they've bid, or will; and whether that's an auto-bid. */
    val leading: Boolean = false,
    val max: Double? = null,
    val auto: Boolean = false,
) {
    /** The least the next bid can be. */
    val next: Double get() = BuyLines.nextBid(bid, bids, start)

    /** The most a plain bid can be, at the price now: ten times it, or $1,000 while it's under $100 (bid_limit() in the
     *  database, migration 154), so one zero too many never goes in. */
    val most: Double get() = limit(if (bids > 0) bid else max(start, bid))

    /** Whether a plain bid could go in: not from the member who's in front, but to meet a reserve. */
    val either: Boolean get() = !leading || reserve

    /** Buy Now's price once the next bid is that or more, so there's no plain bid to make: they can have it now for that. */
    internal val buyNowOnly: Double? get() = buyNow?.takeIf { it > 0 && next >= it }

    /** Whether it's an auto-bid: as they've set the switch, else as their last was; always for one who's in front. */
    fun isAuto(picked: Boolean?): Boolean = !either || (picked ?: (max != null && auto))

    /** The auto-bid that's in front with some to go. */
    internal val going: Double? get() = max?.takeIf { leading && auto && it > bid }

    /** What the amount starts at: the next bid, or the auto-bid they have to change. */
    fun starts(auto: Boolean): Double = if (auto) going ?: next else next

    /** The least the amount can be. */
    fun least(auto: Boolean): Double = if (auto && leading) bid else next

    companion object {
        fun limit(price: Double): Double = max(10 * price, 1000.0)
    }
}

/**
 * Bidding, both ways (migration 154), word for word as the website's (src/lib/bidding.ts; [BuyWords.bidding] has the
 * sentences, their blanks filled here; held to its answers by tests/fixtures/words/app.json's `bidding` cases). A plain bid
 * goes in in full, up to a limit; an auto-bid is the most they'd pay, and we bid for them only as far as it takes. The
 * database refuses the same, in the same words.
 */
class Bidding(val words: WordSet) {
    private fun say(key: String, of: Map<String, String> = emptyMap()) = MemberWords.fill(words[key], of)

    /** Why that amount can't go in, or null. */
    fun problem(s: BidSide, amount: Double, auto: Boolean): String? {
        val p = words.map("problems")
        fun why(key: String, of: Map<String, String> = emptyMap()) = MemberWords.fill(p[key].orEmpty(), of)
        if (auto && s.leading) {
            if (amount == s.max) return why("same", mapOf("max" to Words.money(amount)))
            return if (amount < s.bid) why("under", mapOf("bid" to Words.money(s.bid))) else null
        }
        if (!auto && !s.either) return why("front")
        if (!auto) s.buyNowOnly?.let { return why("buyNowOnly", mapOf("price" to Words.money(it))) }
        if (!(amount >= s.next)) return why("low", mapOf("next" to Words.money(s.next)))
        if (auto) return null
        if (amount > s.most) return why("high", mapOf("most" to Words.money(s.most)))
        val bn = s.buyNow
        return if (bn != null && bn > 0 && amount >= bn) why("buyNow", mapOf("price" to Words.money(bn))) else null
    }

    /** Over the amount, for the member who's in front; else null. */
    fun front(s: BidSide): String? {
        if (!s.leading) return null
        val max = s.going
        return if (max != null) say("frontAuto", mapOf("max" to Words.money(max))) else say(if (s.reserve) "frontReserve" else "front")
    }

    /** Under the amount: what it can be and what it does. */
    fun hint(s: BidSide, auto: Boolean): String {
        if (auto && s.going != null) return "${say("hintChange", mapOf("bid" to Words.money(s.bid)))} ${words["late"]}"
        if (!auto) s.buyNowOnly?.let { return MemberWords.fill(words.map("problems")["buyNowOnly"].orEmpty(), mapOf("price" to Words.money(it))) }
        val bn = s.buyNow
        val does = when {
            auto -> say(if (s.reserve) "hintReserve" else "hintAuto")
            bn != null && bn > 0 && bn <= s.most -> say("hintBuyNow", mapOf("price" to Words.money(bn)))
            else -> say("hint", mapOf("most" to Words.money(s.most)))
        }
        // in front, any amount above their own bid will do
        return "${if (auto && s.leading) "" else "${say("minimum", mapOf("next" to Words.money(s.next)))} "}$does ${words["late"]}"
    }

    fun button(s: BidSide, auto: Boolean): String = words[if (!auto) "place" else if (s.going != null) "change" else "set"]

    /** The member's own bid: "your bid $505", "your auto-bid $1,000". */
    fun yours(max: Double, auto: Boolean): String = say(if (auto) "yoursAuto" else "yours", mapOf("max" to Words.money(max)))

    /** Beside the price: "Winning · your auto-bid $1,000"; null for a member who hasn't bid. */
    fun tag(s: BidSide): String? = s.max?.let { "${words[if (s.leading) "winning" else "outbid"]} · ${yours(it, s.auto)}" }

    /** The step before anything's placed. */
    data class Check(
        val title: String,
        val lead: String,
        /** What it could cost, and the button. */
        val pay: String,
        val go: String,
        /** A plain bid above the next one: what an auto-bid would do instead. */
        val spare: String?,
        /** The second tick's words, when it needs one. */
        val sure: String?,
    )

    fun check(s: BidSide, name: String, amount: Double, auto: Boolean): Check {
        val next = s.next
        val of = mutableMapOf("name" to name, "amount" to Words.money(amount), "next" to Words.money(next))
        var sure: String? = null
        if (big(next, amount, auto)) {
            of["times"] = Words.money(floor(amount / next)).drop(1)   // "1,000", without the dollar sign
            sure = say(if (amount >= next * 2) "times" else "big", of)
        }
        of["more"] = Words.money(amount - next)
        return Check(
            title = say(if (auto) "checkAuto" else "check", of),
            lead = say(if (!auto) "lead" else if (s.reserve) "leadReserve" else "leadAuto", of),
            pay = words[if (auto) "payAuto" else "pay"], go = say(if (auto) "goAuto" else "go", of),
            // (below a reserve an auto-bid goes in in full too, up to it)
            spare = if (!auto && !s.reserve && amount > next) say("spare", of) else null, sure = sure,
        )
    }

    /** How it went (place_bid()'s answer): in front or not, how far we'll go for them, the reserve, and a close that's moved. */
    fun done(answer: BidAnswer, max: Double, auto: Boolean): Pair<Boolean, String> {
        val at = mapOf("bid" to Words.money(answer.currentBid), "max" to Words.money(max))
        if (!answer.leading) return false to "${say(if (answer.currentBid == max) "tied" else "higher", at)} ${words[if (auto) "againAuto" else "again"]}"
        return true to buildString {
            append(say(if (!auto) "leading" else if (answer.currentBid >= max) "leadingAll" else "leadingAuto", at))
            if (!answer.reserveMet) append(" ${words["reserve"]}")
            if (answer.extended) append(" ${words["extended"]}")
        }
    }

    companion object {
        /** An amount this far above the next bid needs a second tick (a finger that slipped): a plain bid sooner, as all of
         *  it goes in. */
        fun big(next: Double, amount: Double, auto: Boolean): Boolean =
            amount >= 50_000 || (amount > next * 2 && amount - next >= if (auto) 2_000.0 else 50.0)
    }
}

/**
 * What a member's putting in a bid box (BidDraft in web/src/app/shared/bid-amount.ts): the amount, and whether it's an
 * auto-bid. The amount follows the next bid (or the auto-bid they have, to change it) until they type one; while it's being
 * confirmed it stays as they read it, whatever anyone else bids.
 */
data class BidDraft(private val text: String? = null, private val picked: Boolean? = null, private val held: Boolean = false) {
    fun auto(s: BidSide): Boolean = s.isAuto(picked)
    fun amount(s: BidSide): String = text ?: MemberWords.plain(s.starts(auto(s)))
    fun typed(s: BidSide): Double = digits(amount(s))

    fun type(amount: String) = copy(text = amount)
    /** The switch. */
    fun pick(auto: Boolean) = copy(picked = auto)
    /** On to confirming it: held as it is. */
    fun hold(s: BidSide) = copy(text = amount(s), held = true)
    /** Back from confirming it. */
    fun back(s: BidSide) = copy(held = false).keep(s)
    /** As bids come in, an amount they've passed gives way to the next one. */
    fun keep(s: BidSide): BidDraft = if (!held && text != null && typed(s) < s.least(auto(s))) copy(text = null) else this

    companion object {
        /** An amount typed, as the website reads it: only its digits. */
        fun digits(s: String): Double = s.filter { it in '0'..'9' }.toDoubleOrNull() ?: 0.0
    }
}
