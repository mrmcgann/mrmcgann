package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Problems with a trade (migration 96; src/lib/shipping.ts and src/lib/disputes.ts): cancelling a sale that isn't sent a
// week after the seller confirmed the payment (the reference site's rule), the refund the seller owes, and a dispute report. The
// sentences are the website's, held to them by tests/fixtures/words/app.json's cancelLine, cancelledLine, refundLine and
// disputeLine cases; the reasons and outcomes are shared.json's buy.dispute.

/** A purchase's or a sale's latest dispute report (sale_contacts()' dispute): where it's up to, its days on the seller's clock. */
@Serializable
data class DisputeSummary(
    val id: Long = 0,
    val status: String = "",
    val reason: String = "",
    val outcome: String? = null,
    val day: String? = null,
    @SerialName("closed_day") val closedDay: String? = null,
) {
    val open: Boolean get() = status == "open"
}

@Serializable
data class DisputeReasonWords(val key: String = "", val label: String = "", val said: String = "")

@Serializable
data class DisputeOutcomeWords(val key: String = "", val label: String = "", val words: String = "")

/** A dispute report's words (shared.json buy.dispute): a few lines, each reason and how one ended. */
@Serializable
data class DisputeWords(
    val file: String = "",
    val fileLead: String = "",
    val see: String = "",
    val answer: String = "",
    val heading: String = "",
    val reasons: List<DisputeReasonWords> = emptyList(),
    val outcomes: List<DisputeOutcomeWords> = emptyList(),
) {
    /** A reason by its key (anything else is "Something else", the last). */
    fun reason(key: String?): DisputeReasonWords? = reasons.firstOrNull { it.key == key } ?: reasons.lastOrNull()
    fun outcomeWords(key: String?): String = outcomes.firstOrNull { it.key == key }?.words ?: ""
}

object TradeLines {
    /** Whether, and from when, the buyer can cancel a sale that's late (cancelLine()); null when there's nothing to say. */
    fun cancelLine(from: String?, can: Boolean, seller: Boolean): String? {
        if (can) {
            return if (seller) "Your buyer can now cancel the sale. Send it and mark it as sent, or tell them what's holding it up."
            else "It's more than a week since the seller confirmed your payment, so you can cancel the sale. Ask the seller first: it may be on its way and just not marked as sent."
        }
        val d = BuyLines.enquiryDay(from ?: "")
        if (d.isEmpty()) return null
        return if (seller) "If it isn't marked as sent, your buyer can cancel the sale from $d." else "If it still isn't sent, you can cancel the sale from $d."
    }

    /** Who cancelled a sale, and when (its day on the seller's clock), to the buyer or the seller (cancelledLine()). A sale
     *  that fell through (migration 142) says how: both agreed, or the seller told us and the buyer didn't answer. */
    fun cancelledLine(day: String?, by: String?, seller: Boolean, reason: String? = null): String {
        val d = BuyLines.enquiryDay(day ?: "")
        val on = if (d.isEmpty()) "" else " on $d"
        if (reason == "agreed" && by != "staff") {
            return if (seller) "You and your buyer agreed to cancel this sale$on." else "You and the seller agreed to cancel this sale$on."
        }
        if (by == "seller" && (reason == "buyer_default" || reason == "fell_through")) {
            return if (seller) "This sale was cancelled$on: you told us it wasn't going ahead, and your buyer didn't answer within 3 days."
            else "This sale was cancelled$on: the seller told us it wasn't going ahead, and you didn't answer within 3 days."
        }
        return when (by) {
            "staff" -> "Our team cancelled this sale$on."
            "buyer" -> if (seller) "Your buyer cancelled this sale$on: it wasn't marked as sent within a week of their payment." else "You cancelled this sale$on, because it wasn't sent."
            "seller" -> if (seller) "You cancelled this sale$on." else "The seller cancelled this sale$on."
            else -> "This sale was cancelled$on."
        }
    }

    /** A cancelled sale's refund (refundLine()): what the seller owes, or the day they said they'd refunded it; null when nothing was paid. */
    fun refundLine(total: Double?, refundedDay: String?, seller: Boolean): String? {
        if (total == null) return null
        val m = MemberWords.moneyAuto(total)
        val d = BuyLines.enquiryDay(refundedDay ?: "")
        if (d.isNotEmpty()) return if (seller) "You told your buyer you refunded them on $d." else "The seller says they refunded your $m on $d. Check your bank account."
        return if (seller) "Refund them the full $m straight away, only to the account it came from (never to a different one someone asks for), then tell them here that you have."
        else "The seller must refund your $m straight away, to the account it came from."
    }

    /** Where a purchase's or a sale's latest dispute report is up to, to the buyer or the seller (disputeLine()). */
    fun disputeLine(d: DisputeSummary?, seller: Boolean, words: DisputeWords): String? {
        if (d == null) return null
        val on = BuyLines.enquiryDay(d.day ?: "")
        if (d.status == "closed") {
            val off = BuyLines.enquiryDay(d.closedDay ?: "")
            return "The dispute report was closed${if (off.isEmpty()) "" else " on $off"}. ${words.outcomeWords(d.outcome)}".trim()
        }
        val r = words.reason(d.reason)
        if (seller) return "Your buyer filed a dispute report${if (on.isEmpty()) "" else " on $on"}: they say ${r?.said ?: ""}. Give your side on the report within 2 business days."
        val label = r?.label ?: ""
        var yours = label.take(1).lowercase() + label.drop(1)
        if (yours.startsWith("i ")) yours = "you " + yours.drop(2)
        return "You filed a dispute report${if (on.isEmpty()) "" else " on $on"}: $yours."
    }
}

/** The buyer cancels a sale that isn't marked as sent a week after the seller confirmed the payment (migration 96). */
suspend fun TyrebiterApi.cancelSale(invoiceId: String) {
    call("POST", "/api/purchase", buildJsonObject { put("action", "cancel"); put("invoiceId", invoiceId) })
}

/** The seller says they've refunded a cancelled sale; the buyer's told to check. */
suspend fun TyrebiterApi.markRefunded(invoiceId: String) {
    call("POST", "/api/seller/sale", buildJsonObject { put("action", "refunded"); put("invoiceId", invoiceId) })
}
