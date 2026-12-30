package au.com.tyrebiter.app.data

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.time.Instant
import java.time.ZoneId
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * The website's sums and sentences for members, written here the same way (src/lib/format.ts, memberWords.ts,
 * buyWords.ts, reminders.ts, alerts.ts, balance.ts) and held to them word for word by the cases in
 * tests/fixtures/words/app.json, which the iPhone app's tests check too.
 */
object MemberWords {
    // ---- numbers

    /** Math.round(): to the nearest whole number, a half up (2.5 is 3, -2.5 is -2). */
    fun jsRound(x: Double): Double {
        val down = floor(x)
        return if (x - down >= 0.5) down + 1 else down
    }

    /** Math.round(n * 100) / 100. */
    fun round2(x: Double): Double = jsRound(x * 100) / 100

    /** The digits of a number's shortest decimal form, before and after the point ("1234.5" -> "1234", "5"). */
    private fun decimalParts(magnitude: Double): Pair<String, String> {
        var text = magnitude.toString()
        var exponent = 0
        val e = text.indexOfFirst { it == 'E' || it == 'e' }
        if (e >= 0) {
            exponent = text.substring(e + 1).toInt()
            text = text.substring(0, e)
        }
        val pieces = text.split('.')
        var whole = pieces[0]
        var frac = if (pieces.size > 1) pieces[1] else ""
        if (frac.all { it == '0' }) frac = ""
        if (exponent > 0) {
            frac += "0".repeat(max(0, exponent - frac.length))
            whole += frac.take(exponent)
            frac = frac.drop(exponent)
        } else if (exponent < 0) {
            val shift = -exponent
            whole = "0".repeat(max(0, shift - whole.length + 1)) + whole
            frac = whole.takeLast(shift) + frac
            whole = whole.dropLast(shift)
        }
        whole = whole.trimStart('0')
        return (whole.ifEmpty { "0" }) to frac
    }

    /**
     * A number as JavaScript's toLocaleString("en-AU") writes it with exactly this many decimals: its shortest decimal
     * form rounded half away from zero, grouped in thousands, and a minus kept even when it rounds to nothing ("-0").
     */
    fun localeNumber(n: Double, digits: Int): String {
        if (n.isNaN()) return "NaN"
        if (n.isInfinite()) return if (n < 0) "-∞" else "∞"
        var (whole, frac) = decimalParts(Math.abs(n))
        if (frac.length > digits) {
            val up = frac[digits] >= '5'
            frac = frac.take(digits)
            if (up) {
                val all = (whole + frac).toCharArray()
                var i = all.size - 1
                while (i >= 0) {
                    if (all[i] == '9') { all[i] = '0'; i -= 1 } else { all[i] = all[i] + 1; break }
                }
                val text = (if (i < 0) "1" else "") + String(all)
                whole = text.dropLast(digits)
                frac = text.takeLast(digits)
            }
        }
        frac += "0".repeat(digits - frac.length)
        if (whole.isEmpty()) whole = "0"
        val grouped = StringBuilder()
        whole.forEachIndexed { i, ch ->
            if (i > 0 && (whole.length - i) % 3 == 0) grouped.append(',')
            grouped.append(ch)
        }
        val negative = n < 0 || (n == 0.0 && 1 / n < 0)
        return (if (negative) "-" else "") + grouped + (if (digits > 0) ".$frac" else "")
    }

    /** money(): "$" and the number, whole dollars or with cents ("$1,234", "$10.25"; "−$5.00" for less than nothing). */
    fun money(n: Double?, cents: Boolean): String {
        if (n == null) return "–"
        val s = localeNumber(Math.abs(n), if (cents) 2 else 0)
        return (if (n < 0 && s.any { it in '1'..'9' }) "−$" else "$") + s
    }

    /** Whole dollars, or dollars and cents when there are cents ("$49", "$0.81"), as the website's moneyAuto(). */
    fun moneyAuto(n: Double?): String = if (n == null) "–" else money(n, jsRound(n * 100) % 100 != 0.0)

    /** A number the way the website's JavaScript writes it in a sentence: 4.2, 5 (never 5.0). */
    fun plain(n: Double): String = if (n % 1.0 == 0.0 && Math.abs(n) < 1e15) n.toLong().toString() else n.toString()

    // ---- times (Brisbane's clock, like every time on the site)

    private val BRISBANE: ZoneId = ZoneId.of("Australia/Brisbane")
    private val WEEKDAYS = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    private val SHORT_WEEKDAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
    val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
    /** The way en-AU shortens them (June, July and Sept as written). */
    private val SHORT_MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec")

    private fun local(at: Instant) = at.atZone(BRISBANE)

    /** "7:00 pm", "12:05 am". */
    private fun clock(hour: Int, minute: Int) = "${if (hour % 12 == 0) 12 else hour % 12}:${minute.toString().padStart(2, '0')} ${if (hour < 12) "am" else "pm"}"

    /** dateTime(): "Fri, 18 Dec, 7:00 pm" (Brisbane's clock, or the [zone] given: the reader's own, as a browser shows it). */
    fun dateTime(iso: String?, zone: ZoneId = BRISBANE): String {
        val t = (Words.instant(iso) ?: return "–").atZone(zone)
        return "${SHORT_WEEKDAYS[t.dayOfWeek.value - 1]}, ${t.dayOfMonth} ${SHORT_MONTHS[t.monthValue - 1]}, ${clock(t.hour, t.minute)}"
    }

    /** dateLong(): "Friday 18 December". */
    fun dateLong(iso: String?): String {
        val t = local(Words.instant(iso) ?: return "–")
        return "${WEEKDAYS[t.dayOfWeek.value - 1]} ${t.dayOfMonth} ${MONTHS[t.monthValue - 1]}"
    }

    /** askedDay(): "18 Dec". */
    fun dayMonth(iso: String?): String {
        val t = local(Words.instant(iso) ?: return "–")
        return "${t.dayOfMonth} ${SHORT_MONTHS[t.monthValue - 1]}"
    }

    /** The balance page's dates: "18 Dec 2026". */
    fun day(iso: String?): String {
        val t = local(Words.instant(iso) ?: return "–")
        return "${t.dayOfMonth} ${SHORT_MONTHS[t.monthValue - 1]} ${t.year}"
    }

    /** ago(): how long ago, the way an alerts list says it: "Just now", "5 min ago", "3 hours ago", "Yesterday", "12 Dec". */
    fun ago(iso: String?, now: Instant): String {
        val at = Words.instant(iso) ?: return ""
        val s = max(0.0, jsRound((now.toEpochMilli() - at.toEpochMilli()) / 1000.0))
        if (s < 60) return "Just now"
        if (s < 3600) return "${(s / 60).toInt()} min ago"
        if (s < 86400) {
            val h = (s / 3600).toInt()
            return "$h hour${if (h == 1) "" else "s"} ago"
        }
        if (s < 172800) return "Yesterday"
        val t = local(at)
        return "${t.dayOfMonth} ${SHORT_MONTHS[t.monthValue - 1]}"
    }

    /** maskMobile(): "0412 345 678". */
    fun maskMobile(m: String?): String {
        val d = (m ?: "").filter { it in '0'..'9' }
        return if (d.length >= 10) "${d.substring(0, 4)} ${d.substring(4, 7)} ${d.substring(7)}" else m ?: ""
    }

    /** A word with its blanks filled ("{email}"), once each: what's filled in is never read for more blanks. */
    fun fill(text: String, values: Map<String, String>): String =
        Regex("""\{(\w+)\}""").replace(text) { m -> values[m.groupValues[1]] ?: m.value }

    // ---- joining and My Tyrebiter

    data class Step(val n: Int, val title: String, val detail: String)

    /** The steps of joining (joinStepList()): step 4 is authentication by a top-up of at least `min`. */
    fun joinSteps(min: Double): List<Step> = listOf(
        Step(1, "Account", "Email and password"), Step(2, "Your details", "Name, date of birth, address"), Step(3, "Verify mobile", "6-digit SMS code"),
        Step(4, "Get authenticated", "Top up your balance with ${moneyAuto(min)} or more"),
    )

    /** The box at the top of My Tyrebiter (accountStatus()): what's left to do, or that they're authenticated. */
    fun accountStatus(detailsDone: Boolean, mobileVerified: Boolean, balance: Double?, missing: Int, min: Double): Pair<String, String> {
        if (missing > 0) {
            return Pair(
                if (detailsDone && mobileVerified) "Get authenticated to bid and sell." else "Finish $missing more step${if (missing == 1) "" else "s"} to bid and sell.",
                "You can browse and build a watchlist now. Bidding, buying, asking questions and listing need your details, a checked mobile and a top-up of ${moneyAuto(min)} or more to your balance.",
            )
        }
        val bal = balance?.takeUnless { it.isNaN() } ?: 0.0
        return "You're authenticated." to "Bid, buy, ask sellers questions and list anything. Your balance: ${if (bal < 0) "−" + moneyAuto(-bal) else moneyAuto(bal)}."
    }

    /** An account that can't bid (banned or suspended by staff). */
    fun suspendedLine(reason: String?): String = "Your account can't bid${if (reason.isNullOrEmpty()) "" else " ($reason)"}. Call us if you think that's a mistake."

    // ---- personal and business memberships (migration 87)

    /** membershipDay(): "21 December 2026", Brisbane's day. */
    fun membershipDay(iso: String?): String {
        val t = local(Words.instant(iso) ?: return "")
        return "${t.dayOfMonth} ${MONTHS[t.monthValue - 1]} ${t.year}"
    }

    /** membershipLine(): what a personal membership is for, or since when it's been a business (shared.json's words). */
    fun membershipLine(membership: String?, since: String?, w: MembershipWords): String =
        if (membership == "business") w.businessLine.replace("{date}", membershipDay(since)) else w.personalLine

    /** sellingAsLine(): List an item's line for a business member, selling as its business, by name when it has one. */
    fun sellingAsLine(name: String?, w: MembershipWords): String =
        if (!name.isNullOrEmpty()) w.sellingBusiness.replace("{name}", name) else w.sellingBusiness.replace(": {name}", "")

    // ---- the watchlist

    data class State(val k: String, val t: String, val tone: String)

    /** Where a listing on the watchlist stands for this member (watchState()): its key, its words and its colour. */
    fun watchState(
        status: String, endsAt: String?, myMax: Double?, leader: String?, winner: String?, mask: String?, invoiceId: String?, now: Instant,
        method: String? = null, soldPrice: Double? = null, askingLabel: String = "Asking price", buyLabel: String = "Buy Now",
    ): State {
        val leading = LiveRules.leading(leader, mask)
        val won = LiveRules.won(winner, mask, invoiceId)
        // Buy Now only (migration 89): nobody bids; it's bought until they've all sold, it ends, or its seller takes it down
        if (method == "buynow") {
            val listed = status == "live" && (endsAt == null || (Words.instant(endsAt)?.isAfter(now) ?: false))
            if (listed) return State("watch", buyLabel, "#FFFFFF")
            return State(if (status == "sold") "sold" else "passed", if (status == "sold") "Sold" else if (status == "cancelled") "Taken down" else "Ended", "var(--panel2)")
        }
        // an asking price (migration 64): nobody bids; it's listed, then it ends or its seller takes it down. It sells here
        // only by an offer (migration 150)
        if (method == "classified") {
            if (status == "sold") return if (won) State("won", "You bought it", "var(--mint)") else State("sold", "Sold", "var(--panel2)")
            val listed = status == "live" && (endsAt == null || (Words.instant(endsAt)?.isAfter(now) ?: false))
            return if (listed) State("watch", askingLabel, "#FFFFFF") else State("passed", if (status == "cancelled") "Taken down" else "Ended", "var(--panel2)")
        }
        val bid = myMax != null
        when (status) {
            "sold" -> return if (won) State("won", if ((soldPrice ?: 0.0) > 0) "You won" else "You bought it", "var(--mint)") else State(if (bid) "lost" else "sold", if (bid) "Didn't win" else "Sold", "var(--panel2)")
            "referred" -> return if (leading) State("referred", "Your bid is with the seller", "var(--sun)")
            else State(if (bid) "lost" else "referred", "Referred to the seller", "var(--panel2)")
            "offers" -> return State("offers", "Offers open", "var(--sun)")
            "passed", "cancelled" -> return State(if (bid) "lost" else "passed", if (status == "cancelled") "Withdrawn" else "Passed in", "var(--panel2)")
        }
        val live = status == "live" && (endsAt == null || (Words.instant(endsAt)?.isAfter(now) ?: false))
        if (!live) return State("ended", "Closing", "var(--panel2)")
        if (!bid) return State("watch", "Not bid yet", "#FFFFFF")
        return if (leading) State("winning", "You're winning", "var(--mint)") else State("outbid", "Outbid", "var(--berry)")
    }

    /** A closed listing's result on the watchlist (watchResult()). */
    fun watchResult(status: String, k: String, soldPrice: Double?, currentBid: Double?, method: String? = null, buyType: String = "Buy Now only"): String {
        if (method == "buynow") {
            return if (status == "cancelled") "Its seller took it down" else if (status == "live") buyType else if (status == "sold") "It sold" else "Its listing ran its time"
        }
        // sold by an offer (migration 150): how, never for how much
        if (status == "sold" && (soldPrice ?: 0.0) <= 0) return if (k == "won") "You bought it with an offer" else "Sold: the seller accepted an offer"
        if (method == "classified") {
            return if (status == "cancelled") "Its seller took it down" else if (status == "live") "Listed with an asking price" else "Its listing ran its time"
        }
        val bid = Words.money(currentBid ?: 0.0)
        if (k == "won") return "You won it for ${Words.money(soldPrice ?: 0.0)}"
        return when (status) {
            "sold" -> "Sold for ${Words.money(soldPrice ?: 0.0)}"
            "referred" -> "Highest bid $bid, with the seller"
            "offers" -> "Highest bid $bid. Offers are open"
            "passed" -> "Passed in at $bid"
            "cancelled" -> "Withdrawn: nothing was sold"
            else -> "Closed at $bid. Working out the result"
        }
    }

    private fun plural(n: Int, one: String) = "$n ${if (n == 1) one else one + "s"}"

    /** The watchlist's line under its heading (watchSummary()). */
    fun watchSummary(total: Int, live: Int, soon: Int, winning: Int, outbid: Int, noun: String = "listing"): String {
        val s = listOf(
            if (total > 0) "${plural(total, noun)}, $live still live" else "", if (soon > 0) "$soon ending today" else "",
            if (winning > 0) "you're winning $winning" else "", if (outbid > 0) "outbid on $outbid" else "",
        ).filter { it.isNotEmpty() }.joinToString(", ")
        return if (s.isEmpty()) "Nothing yet." else s.replaceFirstChar { it.uppercaseChar() } + "."
    }

    fun outbidOn(n: Int, noun: String = "listing") = "You've been outbid on ${plural(n, noun)}."

    /** The reserve, as the watchlist's chip says it: its words and colour. */
    fun reserveTag(hasReserve: Boolean, reserveMet: Boolean): Pair<String, String> = when {
        !hasReserve -> "No reserve" to "var(--lilac)"
        reserveMet -> "Reserve met" to "var(--mint)"
        else -> "Reserve not met" to "var(--sun)"
    }

    fun removed(title: String) = "Removed $title from your watchlist."

    /** "1 hour before", "12 hours before", "No reminder" (remindLabel()), from the shared choices. */
    fun remindLabel(hours: Int?, choices: List<RemindChoice>): String {
        val h = hours?.takeIf { it == 1 || it == 12 || it == 24 }
        return choices.firstOrNull { it.hours == h }?.label ?: "No reminder"
    }

    /** A reminder as the watchlist's picker says it (remindOption()): "Remind 12 hrs before", "No reminder". */
    fun remindOption(hours: Int?, label: String): String {
        if (hours == null || hours == 0) return label
        val m = Regex("hours?").find(label) ?: return "Remind $label"
        return "Remind " + label.replaceRange(m.range, if (m.value == "hour") "hr" else "hrs")
    }

    /** The emails that promote listings, off until the member chooses them (OFF_BY_DEFAULT: the newsletter, and Listings you might like by email, migration 135). */
    val OFF_BY_DEFAULT = setOf("marketing", "suggestions")

    /**
     * What the member gets for this kind of alert on this channel (alertOn()): what they set, else the database's
     * default (email and push on, news and Listings you might like off), and never a text in the marketplace.
     */
    fun alertOn(prefs: Map<String, Map<String, Boolean>>?, kind: String, channel: String, marketplace: Boolean): Boolean {
        if (marketplace && channel == "sms") return false
        prefs?.get(kind)?.get(channel)?.let { return it }
        return if (kind in OFF_BY_DEFAULT) false else channel != "sms"
    }

    /** "2026-12" as "December 2026" (gstMonthName()). */
    fun gstMonthName(month: String): String {
        val pieces = month.split('-')
        if (pieces.size < 2) return month
        val t = pieces[1].trim()
        val m = if (t.isEmpty()) 0.0 else t.toDoubleOrNull() ?: Double.NaN
        if (m != floor(m) || m < 1 || m > 12) return month
        return "${MONTHS[m.toInt() - 1]} ${pieces[0]}"
    }
}

/**
 * The balance's rules (balanceRules()): the settings as the database keeps them, with its defaults, and the sums and
 * sentences made from them.
 */
data class BalanceRules(
    val minTopup: Double = 10.0,
    val maxTopup: Double = 10000.0,
    val feeRate: Double = 0.025,
    val feeMin: Double = 1.0,
    val withdrawalFee: Double = 4.1,
    /** The setting (the least a withdrawal can be is `leastWithdrawal`). */
    val minWithdrawal: Double = 10.0,
) {
    /** The top-up fee (topUpFee(), topup_fee() in the database): 2.5% of the top-up, at least $1. */
    fun fee(amount: Double): Double = max(feeMin, MemberWords.round2(amount * feeRate))

    /** What a withdrawal pays into the member's bank. */
    fun payout(amount: Double): Double = MemberWords.round2(amount - withdrawalFee)

    /** The smallest withdrawal (request_withdrawal()). */
    val leastWithdrawal: Double get() = max(minWithdrawal, withdrawalFee + 1)

    /** The least a top-up can be (leastTopUp()): in debt, what's owed when that's less than the usual least (migration 133). */
    fun least(balance: Double?): Double {
        val b = balance ?: 0.0
        return if (b < 0) min(minTopup, MemberWords.round2(-b)) else minTopup
    }

    val authenticateLine: String get() =
        "Top up your Tyrebiter balance with at least ${MemberWords.moneyAuto(minTopup)} to get authenticated. It's how we know a real person with a real card or bank account is bidding and selling, and the money stays yours to spend on listing fees."

    val feeLine: String get() =
        "A top-up fee of ${MemberWords.plain(MemberWords.jsRound(feeRate * 1000) / 10)}% (at least ${MemberWords.moneyAuto(feeMin)}) is added to every top-up, whichever way you pay."

    val withdrawLine: String get() = "You can take what's left back to your bank at any time, less a ${MemberWords.moneyAuto(withdrawalFee)} fee."

    companion object {
        /** num(): the setting when it's a number (or text that is one), else the default. */
        private fun num(v: JsonElement?, fallback: Double): Double {
            if (v == null || v is JsonNull) return fallback
            val p = v as? JsonPrimitive ?: return fallback
            if (p.isString && p.content.isEmpty()) return fallback
            val n = if (p.isString) p.content.trim().let { if (it.isEmpty()) 0.0 else it.toDoubleOrNull() } else p.booleanOrNull?.let { if (it) 1.0 else 0.0 } ?: p.content.toDoubleOrNull()
            return if (n != null && n.isFinite()) n else fallback
        }

        operator fun invoke(s: Map<String, JsonElement>?): BalanceRules = BalanceRules(
            num(s?.get("min_topup"), 10.0), num(s?.get("max_topup"), 10000.0), num(s?.get("topup_fee_rate"), 0.025), num(s?.get("topup_fee_min"), 1.0),
            num(s?.get("withdrawal_fee"), 4.1), num(s?.get("min_withdrawal"), 10.0),
        )
    }
}

/**
 * The watchlist as the website's watchlist page lays it out (web/src/app/pages/member/watchlist.ts): what's shown (what
 * they watch, everything they've bid on, and what they've an offer on that's still going: migration 150), each listing's
 * state for this member, the tabs and their counts, the order, the line under the heading, and the listings they've been
 * outbid on.
 */
class WatchBoard(val items: List<WatchItem>, val now: Instant) {
    val visible: List<WatchItem> get() = items.filter { it.side.watched || it.side.myMax != null || it.side.priceOffer != null }

    fun isLive(i: WatchItem) = i.lot.status == "live" && (i.lot.endsAt == null || (Words.instant(i.lot.endsAt)?.isAfter(now) ?: false))

    /** Closing within a day. */
    fun soon(i: WatchItem) = isLive(i) && ends(i) - now.toEpochMilli() < 86_400_000

    fun state(i: WatchItem) = MemberWords.watchState(i.lot.status, i.lot.endsAt, i.side.myMax, i.side.leader, i.side.winner, i.side.mask, i.side.invoiceId, now, method = i.lot.method, soldPrice = i.lot.soldPrice)

    fun result(i: WatchItem) = MemberWords.watchResult(i.lot.status, state(i).k, i.lot.soldPrice, i.lot.currentBid, method = i.lot.method)

    /** Each tab's count: all, ending today, winning, outbid, won and didn't win. */
    val counts: Map<String, Int> get() {
        val v = visible
        val c = mutableMapOf("all" to v.size, "soon" to v.count(::soon))
        for (k in listOf("winning", "outbid", "won", "lost")) c[k] = v.count { state(it).k == k }
        return c
    }

    /** The line under the heading: "5 listings, 3 still live, 2 ending today, you're winning 1, outbid on 1." */
    val summary: String get() {
        val c = counts
        return MemberWords.watchSummary(visible.size, visible.count(::isLive), c["soon"] ?: 0, c["winning"] ?: 0, c["outbid"] ?: 0)
    }

    fun shown(tab: String) = visible.filter { tab == "all" || (if (tab == "soon") soon(it) else state(it).k == tab) }

    // a Buy Now only listing's is its price, sold or not (migration 89)
    private fun price(i: WatchItem) = if (i.lot.isBuyOnly) i.lot.price else if (i.lot.status == "sold") i.lot.soldPrice ?: 0.0 else if (i.lot.isAsking) i.lot.price else i.lot.currentBid ?: 0.0

    // one with its price on application (migration 164) has none to sort by: last, whichever way
    private fun unpriced(i: WatchItem) = i.lot.isAsking && i.lot.status != "sold" && i.lot.priceType == "poa"

    private fun order(sort: String): Comparator<WatchItem> = when (sort) {
        "added" -> compareByDescending { it.side.addedAt ?: "" }
        "low" -> compareBy(::unpriced).thenBy { price(it) }
        "high" -> compareBy(::unpriced).thenByDescending { price(it) }
        else -> compareBy { ends(it) }
    }

    /** What's still open, in the order chosen. */
    fun live(tab: String, sort: String) = shown(tab).filter(::isLive).sortedWith(order(sort))

    /** What's closed: the latest first when they're in closing order. */
    fun finished(tab: String, sort: String) = shown(tab).filterNot(::isLive).sortedWith(if (sort == "ending") compareByDescending { ends(it) } else order(sort))

    /** The listings they've been outbid on, closing first (on the All tab). */
    val outbid: List<WatchItem> get() = visible.filter { state(it).k == "outbid" }.sortedBy { ends(it) }

    companion object {
        /** When it closes, in milliseconds (nothing: never, for sorting). */
        fun ends(i: WatchItem): Long = Words.instant(i.lot.endsAt)?.toEpochMilli() ?: 0
    }
}
