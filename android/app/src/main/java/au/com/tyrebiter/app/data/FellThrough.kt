package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneOffset

// A sale that falls through, the reference site's way (migration 142; src/lib/fellThrough.ts): the seller tells us, the buyer is
// asked to confirm, and before it's paid it's cancelled if they agree or don't answer within 3 days; our team decides
// only when they don't agree. And the member's refunds of our fees, on the balance (src/lib/refunds.ts). The words are
// shared.json's ("mine" → "fellThrough", "buy" → "fellThrough", "balance" → "refunds"), their blanks filled once each as
// the website fills them; the lines are held to the website's by tests/fixtures/words/app.json's brisbaneWhen,
// fellThroughSellerLine, fellThroughBuyerLines, fellThroughCancelledLine, fellThroughChoices, fellThroughNoteProblem and
// refundLines cases (the iPhone kit's FellThrough.swift is the same).

/** failed_sale_view(): the latest time the seller told us a sale isn't going ahead (the buyer's own words are theirs and ours). */
@Serializable
data class FellThroughView(
    val id: Long = 0,
    val reason: String = "",
    val note: String? = null,
    /** open, approved (cancelled), rejected (the sale stands) or withdrawn; and how it ended: agreed, no_answer, closed,
     *  staff, withdrawn or paid (the seller confirmed the payment). */
    val status: String = "",
    val how: String? = null,
    val at: String? = null,
    /** Whether the buyer had paid when the seller told us; when it's cancelled if the buyer doesn't answer (unpaid). */
    val paid: Boolean = false,
    @SerialName("auto_at") val autoAt: String? = null,
    /** The buyer's answer (agreed, going_ahead), when, and their words (the buyer's own only). */
    val answer: String? = null,
    @SerialName("answered_at") val answeredAt: String? = null,
    @SerialName("answer_note") val answerNote: String? = null,
    /** When a paid one the buyer hasn't confirmed becomes our team's; our team's decision and its words; the free relist. */
    @SerialName("staff_at") val staffAt: String? = null,
    @SerialName("decided_at") val decidedAt: String? = null,
    @SerialName("decision_note") val decisionNote: String? = null,
    val relist: Long? = null,
) {
    /** Waiting on the buyer, or on our team. */
    val isOpen: Boolean get() = status == "open"
}

/** failed_sale_options(): what the seller can tell us now, each reason with the moment it can be chosen from (null: now). */
@Serializable
data class FellThroughOptions(
    val until: String? = null,
    val late: Boolean = false,
    val paid: Boolean = false,
    val reasons: List<Reason> = emptyList(),
) {
    @Serializable
    data class Reason(val reason: String = "", val from: String? = null)

    /** Something can be told now. */
    val canTell: Boolean get() = !late && reasons.isNotEmpty()
}

/** The buyer's lines (fellThroughBuyerLines()): what the seller says and what happens, and whether their answer's wanted. */
data class FellThroughBuyerLines(val title: String, val lines: List<String>, val ask: Boolean)

/** One of the seller's choices (fellThroughChoices()): its label, and from when it can be chosen ("From 1:27am on …"). */
data class FellThroughChoice(val reason: String, val label: String, val from: String?)

object FellThrough {
    /** failed_sale_limits(): the buyer's 3 days to answer, the 45 days to tell us in, a note's length, and the few words a
     *  buyer still wanting it gives (held to shared.json's by the tests). */
    const val ANSWER_DAYS = 3
    const val APPLY_DAYS = 45
    const val NOTE_MAX = 1000
    const val ANSWER_MIN = 5

    private fun fill(text: String, values: Map<String, String>) = MemberWords.fill(text, values)

    /** A moment as the database's notices say it (brisbaneWhen()): "1:27am on Tuesday 29 December" on Brisbane's clock
     *  (which has no daylight saving); "" for nothing. */
    fun whenText(iso: String?): String {
        val at: Instant = Words.instant(iso) ?: return ""
        val t = at.atOffset(ZoneOffset.ofHours(10))
        val day = BuyLines.enquiryDay("%04d-%02d-%02d".format(t.year, t.monthValue, t.dayOfMonth))
        val h = t.hour
        return "${if (h % 12 == 0) 12 else h % 12}:${"%02d".format(t.minute)}${if (h < 12) "am" else "pm"} on $day"
    }

    /** Someone's words ending a sentence: as they wrote them, with a full stop if they didn't end with one (ended()). */
    fun ended(note: String): String = if (note.isNotEmpty() && note.last() in ".!?") note else "$note."

    /** Our team's answer, with what they said (or a full stop). */
    private fun stands(lead: String, note: String?): String = if (note.isNullOrEmpty()) "$lead." else "$lead: ${ended(note)}"

    /** The seller's line for where it's up to (fellThroughSellerLine(); [w]: MineWords.fellThrough). Null once it's
     *  cancelled (the cancelled sale says how), or closed because the seller confirmed the payment. */
    fun sellerLine(v: FellThroughView?, now: Instant = Instant.now(), w: WordSet): String? {
        if (v == null || v.how == "paid") return null
        if (v.status == "rejected") return stands(w["stands"], v.decisionNote)
        if (v.status == "withdrawn") return w["withdrawn"]
        if (v.status != "open") return null
        if (v.answer == "going_ahead") return w["goingAhead"]
        if (!v.autoAt.isNullOrEmpty()) return fill(w["waiting"], mapOf("when" to whenText(v.autoAt)))
        val staff = Words.instant(v.staffAt)
        return if (staff != null && !staff.isAfter(now)) w["staff"] else w["waitingPaid"]
    }

    /** The buyer's lines (fellThroughBuyerLines(); [w]: BuyWords.fellThrough): what the seller says and what happens next
     *  while it's waiting on them, or how it ended. Null once it's cancelled, or closed by the payment. */
    fun buyerLines(v: FellThroughView?, total: Double, now: Instant = Instant.now(), w: WordSet): FellThroughBuyerLines? {
        if (v == null || v.how == "paid") return null
        val title = if (v.reason == "agreed") w["titleAgreed"] else w["title"]
        if (v.status == "rejected") return FellThroughBuyerLines(title, listOf(stands(w["stands"], v.decisionNote)), false)
        if (v.status == "withdrawn") return FellThroughBuyerLines(title, listOf(w["withdrawn"]), false)
        if (v.status != "open") return null
        if (v.answer == "going_ahead") return FellThroughBuyerLines(title, listOf(w["answered"]), false)
        val said = w.map("said")
        val lines = mutableListOf(said[v.reason] ?: said["other"] ?: "")
        if (!v.note.isNullOrEmpty()) lines += fill(w["theySay"], mapOf("note" to ended(v.note)))
        if (v.paid) {
            lines += fill(w["paid"], mapOf("money" to MemberWords.moneyAuto(total)))
            val staff = Words.instant(v.staffAt)
            if (staff != null && !staff.isAfter(now)) lines += w["staff"]
        } else {
            lines += fill(w["unpaid"], mapOf("when" to whenText(v.autoAt)))
        }
        return FellThroughBuyerLines(title, lines, true)
    }

    /** How a sale that fell through was cancelled, on its day (fellThroughCancelledLine(); [w]: the seller's or the buyer's).
     *  Null when it wasn't cancelled this way (TradeLines.cancelledLine says the rest). */
    fun cancelledLine(v: FellThroughView?, day: String?, seller: Boolean, w: WordSet): String? {
        if (v == null || v.status != "approved") return null
        val d = BuyLines.enquiryDay(day ?: "")
        val blanks = mapOf("on" to (if (d.isEmpty()) "" else " on $d"), "days" to "$ANSWER_DAYS")
        return when {
            v.how == "agreed" -> fill(w["doneAgreed"], blanks)
            v.how == "no_answer" -> fill(w["doneNoAnswer"], blanks)
            v.how == "closed" && seller -> fill(w["doneClosed"], blanks)
            else -> stands(fill(w["doneStaff"], blanks), v.decisionNote)
        }
    }

    /** The seller's choices (fellThroughChoices()): each reason that can be chosen, with its label, and for one not open
     *  yet, from when ([w]: MineWords.fellThrough). */
    fun choices(o: FellThroughOptions?, labels: List<Choice>, w: WordSet): List<FellThroughChoice> =
        (o?.reasons ?: emptyList()).map { r ->
            FellThroughChoice(r.reason, labels.firstOrNull { it.id == r.reason }?.label ?: r.reason,
                r.from?.takeIf { it.isNotEmpty() }?.let { fill(w["from"], mapOf("when" to whenText(it))) })
        }

    /** Whether a note can be sent (fellThroughNoteProblem(); a buyer still wanting it gives a few words): in words, or
     *  null ([w]: BuyWords.fellThrough). */
    fun noteProblem(note: String, min: Int = 0, w: WordSet): String? {
        val n = note.trim().length
        if (n > NOTE_MAX) return fill(w["long"], mapOf("max" to "%,d".format(java.util.Locale.forLanguageTag("en-AU"), NOTE_MAX)))
        if (n < min) return w["short"]
        return null
    }
}

/** fee_refund_doc(): one of the member's refunds of our fees (GET /api/refunds), as the balance shows it. */
@Serializable
data class FeeRefund(
    val id: Long = 0,
    val kind: String = "",
    val what: String = "",
    val ref: String? = null,
    val amount: Double = 0.0,
    val gst: Double = 0.0,
    /** Where it went: "balance", "card" or "account" (the monthly invoice); pending (on its way to a card), done or failed. */
    val to: String = "balance",
    val why: String = "",
    val status: String = "done",
    val at: String? = null,
    val lot: Long? = null,
    /** Where it's written down: its adjustment note ("AN-00018"), the month's GST receipt ("2026-12"), or the monthly
     *  invoice ("INV-00012"). */
    val note: String? = null,
    val receipt: String? = null,
    val invoice: String? = null,
)

@Serializable
data class RefundList(val refunds: List<FeeRefund> = emptyList())

/** A cash-out that isn't paid the next business day (src/lib/cashout.ts; held by app.json's cashoutLines cases). */
object Cashout {
    /** The lines under one that's on its way (cashoutLines(); [w]: BalanceWords.cashout): none, for most of them. */
    fun lines(waitUntil: String?, why: String?, held: Boolean, now: Instant = Instant.now(), w: WordSet): List<String> = buildList {
        if (held) add(w["held"])
        val until = waitUntil?.let { Words.instant(it) }
        if (until != null && until > now) {
            val reasons = w.map("why")
            add(MemberWords.fill(w["wait"], mapOf("when" to FellThrough.whenText(waitUntil), "why" to (reasons[why ?: "other"] ?: reasons["other"].orEmpty()))))
        }
    }
}

/** Where a refund's written down, as the balance names it. */
data class RefundPaper(val kind: String, val label: String)

object Refunds {
    /** Where a member's refund went (refundWhere(); [w]: BalanceWords.refunds). */
    fun whereLine(to: String, status: String, w: WordSet): String {
        if (status == "failed") return w["failed"]
        if (to == "card" && status == "pending") return w["pending"]
        val places = w.map("to")
        return places[to] ?: places["balance"] ?: ""
    }

    /** Where it's written down (refundPaper()), or null for none yet. */
    fun paper(note: String?, receipt: String?, invoice: String?, w: WordSet): RefundPaper? = when {
        !note.isNullOrEmpty() -> RefundPaper("note", MemberWords.fill(w["note"], mapOf("number" to note)))
        !receipt.isNullOrEmpty() -> RefundPaper("receipt", MemberWords.fill(w["receipt"], mapOf("month" to MemberWords.gstMonthName(receipt))))
        !invoice.isNullOrEmpty() -> RefundPaper("invoice", MemberWords.fill(w["invoice"], mapOf("number" to invoice)))
        else -> null
    }

    /** Why, as the member's told (refundWhy()): their words with a full stop. */
    fun why(why: String, w: WordSet): String = MemberWords.fill(w["why"], mapOf("why" to FellThrough.ended(why)))
}

/** It's going ahead after all: what the seller told us is withdrawn, and the buyer's told the sale stands. */
suspend fun TyrebiterApi.withdrawFellThrough(problemId: Long) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "withdraw"); put("problemId", problemId) })
}

/** The buyer answers the seller who told us the sale isn't going ahead: agreed (it's cancelled straight away), or it's
 *  going ahead, in a few words for our team. */
suspend fun TyrebiterApi.answerFellThrough(problemId: Long, agree: Boolean, note: String) {
    call("POST", "/api/purchase", buildJsonObject { put("action", "answer"); put("problemId", problemId); put("agree", agree); put("note", note) })
}

/** The member's refunds of our fees, newest first. */
suspend fun TyrebiterApi.refunds(): List<FeeRefund> = decode(RefundList.serializer(), call("GET", "/api/refunds")).refunds
