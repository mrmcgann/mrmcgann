package au.com.tyrebiter.app.data

import kotlinx.serialization.Serializable

/**
 * Price tests (migration 145; register section 94), the reference site's way: from time to time some members, chosen at random,
 * are offered a different price for a listing's package or promotion. The plan picker shows a member their own price,
 * with the usual one beside it, and a line saying why (src/lib/priceTests.ts; the words are shared.json's
 * sell.priceTest, held to the website's by app.json's priceTestLine and usualLine cases).
 */
@Serializable
data class PriceTestSaw(
    val lower: Boolean = false,
    val higher: Boolean = false,
    val until: String? = null,
    val untilWords: String? = null,
    val told: String? = null,
    val toldWords: String? = null,
)

object PriceTestLines {
    /** priceTestLine(): the plan picker's line about a member's test prices, or null when none of theirs is different. */
    fun line(t: PriceTestSaw?, w: WordSet): String? {
        if (t == null || (!t.lower && !t.higher)) return null
        val blanks = mapOf("until" to t.untilWords.orEmpty(), "told" to t.toldWords.orEmpty())
        return MemberWords.fill(w[if (t.lower && t.higher) "both" else if (t.higher) "higher" else "lower"], blanks)
    }

    /** usualLine(): "Usually $39" beside a member's price that isn't the usual one; null when it's the same (or none). */
    fun usual(price: Double, usual: Double?, w: WordSet): String? {
        if (usual == null || !usual.isFinite() || MemberWords.jsRound(usual * 100) == MemberWords.jsRound(price * 100)) return null
        return MemberWords.fill(w["usual"], mapOf("amount" to MemberWords.moneyAuto(usual)))
    }

    /** Where Help explains it: the section of PRICE_TEST_WORDS.href ("/help#h-selling"). */
    fun helpAnchor(w: WordSet): String = w["href"].substringAfter('#', "h-selling")
}
