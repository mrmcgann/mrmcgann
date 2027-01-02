package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.ZoneId

// Dispute reports (migration 96; src/lib/disputes.ts), the website's in the app: the buyer files one when they and the
// seller can't sort out a problem, both add what happened with pictures, and our team steps in if they still can't. The
// words are shared.json's buy.dispute and the lines are held to the website's by tests/fixtures/words/app.json's
// disputeWhen, reasonWhy, disputeFrom, partyName and disputeFacts cases. Pictures are only for the two of them and our team:
// each is asked for with the member's own sign-in and never kept on the phone.

/** A reason: what the buyer picks, a line under it, and what the seller's told the buyer says. */
@Serializable
data class DisputeReasonWords(val key: String = "", val label: String = "", val hint: String = "", val said: String = "")

@Serializable
data class DisputeOutcomeWords(val key: String = "", val label: String = "", val words: String = "")

/** A dispute report's words (shared.json buy.dispute), its limits, and what's wrong with a message before it's sent. */
@Serializable
data class DisputeWords(
    val words: Map<String, String> = emptyMap(),
    val limits: Limits = Limits(),
    val problems: Map<String, String> = emptyMap(),
    val reasons: List<DisputeReasonWords> = emptyList(),
    val outcomes: List<DisputeOutcomeWords> = emptyList(),
) {
    @Serializable
    data class Limits(val reportMin: Int = 20, val replyMin: Int = 2, val max: Int = 2000, val pictures: Int = 5, val pictureBytes: Int = 2_097_152)

    /** One of the words, its blank filled ("{day}"). */
    operator fun get(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(words[key].orEmpty(), blanks)
    /** A reason by its key (anything else is "Something else", the last). */
    fun reason(key: String?): DisputeReasonWords? = reasons.firstOrNull { it.key == key } ?: reasons.lastOrNull()
    fun outcomeWords(key: String?): String = outcomes.firstOrNull { it.key == key }?.words ?: ""

    /** What's wrong with what's about to be sent (disputeTextProblem()): the report itself says more than a reply has to. */
    fun textProblem(text: String, first: Boolean): String? {
        val n = text.replace(Regex("[ \\t]+"), " ").trim().length
        return when {
            n < (if (first) limits.reportMin else limits.replyMin) -> problems[if (first) "report" else "reply"]
            n > limits.max -> problems["long"]
            else -> null
        }
    }
}

/** A reason on the form: open now, or what's stopping it ("from Tuesday 29 December, 7 days after you paid…"). */
@Serializable
data class DisputeReasonOpen(val key: String = "", val problem: String? = null)

/** GET /api/purchases/{id}/dispute: what the buyer can file one about now, or the one that's open already. */
@Serializable
data class DisputeForm(
    val invoice: String = "", val ref: String = "", val lot: Long = 0, val title: String = "", val quantity: Int = 1,
    /** The report that's open about it already. */
    val open: Long? = null,
    val reasons: List<DisputeReasonOpen> = emptyList(),
)

/** One thing said on a report: who by, who it's to, and its pictures. */
@Serializable
data class DisputeMessage(
    val id: Long = 0, val role: String = "", val to: String = "both", val mine: Boolean = false, val body: String = "", val at: String = "",
    val pictures: List<DisputePicture> = emptyList(),
    /** It reads like a known scam (migration 186). */
    val warning: MessageWarning? = null,
)

@Serializable
data class DisputePicture(val id: Long = 0, val width: Int = 0, val height: Int = 0)

/** The sale a report's about, as both sides see it. */
@Serializable
data class DisputeSale(
    val total: JsonElement? = null, val delivery: String? = null, val kind: String? = null, val status: String? = null,
    @SerialName("paid_at") val paidAt: String? = null, @SerialName("buyer_says_paid_at") val buyerSaysPaidAt: String? = null,
    @SerialName("sent_at") val sentAt: String? = null, @SerialName("sent_courier") val sentCourier: String? = null, @SerialName("sent_number") val sentNumber: String? = null,
    @SerialName("cancelled_by") val cancelledBy: String? = null, @SerialName("seller_refunded_at") val sellerRefundedAt: String? = null,
)

/** The other person on a report, to get in touch with. */
@Serializable
data class DisputeParty(val name: String? = null, val company: String? = null, val member: String? = null, val mobile: String? = null, val email: String? = null)

@Serializable
data class DisputeCan(val add: Boolean = false, val sorted: Boolean = false)

/** GET /api/disputes/{id}: a report as the buyer or the seller reads it (dispute_view()). */
@Serializable
data class DisputeView(
    val id: Long = 0, val invoice: String = "", val ref: String = "", val lot: Long = 0, val title: String = "", val quantity: Int = 1,
    /** "buyer" or "seller": which side the reader's on. */
    val role: String = "buyer",
    val reason: String = "", val status: String = "open", val outcome: String? = null, @SerialName("outcome_note") val outcomeNote: String? = null,
    @SerialName("created_at") val createdAt: String = "", @SerialName("closed_at") val closedAt: String? = null, @SerialName("review_by") val reviewBy: String? = null,
    val sale: DisputeSale = DisputeSale(), val messages: List<DisputeMessage> = emptyList(),
    val seller: DisputeParty? = null, val buyer: DisputeParty? = null, val can: DisputeCan = DisputeCan(),
) {
    val isSeller: Boolean get() = role == "seller"
    val closed: Boolean get() = status == "closed"
    /** The other side. */
    val other: DisputeParty? get() = if (isSeller) buyer else seller
    /** Every picture on it, in the order they were sent. */
    val pictures: List<DisputePicture> get() = messages.flatMap { it.pictures }
}

/** A report filed or added to: which it is, and a picture that couldn't be kept (in words; everything else was). */
@Serializable
data class DisputeSent(val id: Long = 0, val pictures: String? = null)

object DisputeLines {
    private const val NONE = "–"

    /** When something was said, on Brisbane's clock: "22 December, 9:14 am" (disputeWhen()). */
    fun whenSaid(iso: String?): String {
        val t = Words.instant(iso)?.atZone(ZoneId.of("Australia/Brisbane")) ?: return ""
        val h = t.hour
        return "${t.dayOfMonth} ${MemberWords.MONTHS[t.monthValue - 1]}, ${if (h % 12 == 0) 12 else h % 12}:${t.minute.toString().padStart(2, '0')} ${if (h < 12) "am" else "pm"}"
    }

    /** Why a reason can't be chosen yet, as a sentence (reasonWhy()). */
    fun why(problem: String?): String {
        val p = problem?.trim().orEmpty()
        if (p.isEmpty()) return ""
        return p.take(1).uppercase() + p.drop(1) + if (p.last() in ".!?") "" else "."
    }

    /** Who said something, to the person reading it: "You", "The seller"; and which side our team wrote to, when it was only one: "Tyrebiter (to the buyer only)" (disputeFrom()). */
    fun from(role: String, to: String?, mine: Boolean, w: DisputeWords): String {
        val who = when { mine -> w["you"]; role == "buyer" -> w["buyer"]; role == "seller" -> w["seller"]; else -> w["us"] }
        val only = when { role != "staff" -> ""; to == "buyer" -> w["toBuyer"]; to == "seller" -> w["toSeller"]; else -> "" }
        return if (only.isEmpty()) who else "$who ($only)"
    }

    /** The other person: their business with their name, or their name (partyName()). */
    fun party(p: DisputeParty?): String {
        val name = p?.name.orEmpty()
        val company = p?.company.orEmpty()
        return if (company.isEmpty()) name else company + if (name.isEmpty()) "" else " ($name)"
    }

    /** The sale as a report shows it, each a label and what it says (disputeFacts()). */
    fun facts(s: DisputeSale, seller: Boolean, w: DisputeWords): List<Pair<String, String>> {
        fun at(iso: String?) = whenSaid(iso).ifEmpty { NONE }
        val total = (s.total as? JsonPrimitive)?.let { it.doubleOrNull ?: it.contentOrNull?.toDoubleOrNull() } ?: 0.0
        return buildList {
            add(w["total"] to MemberWords.moneyAuto(total) + if (s.delivery.isNullOrEmpty()) "" else " · ${s.delivery}")
            add(w["paid"] to at(s.paidAt ?: s.buyerSaysPaidAt))
            if (!s.kind.isNullOrEmpty() && s.kind != "pickup") {
                val how = ShipLines.trackingLine(s.sentCourier, s.sentNumber)
                add(w["sent"] to if (s.sentAt == null) w["notSent"] else at(s.sentAt) + if (how == null) "" else " · $how")
            }
            if (s.status == "cancelled") {
                add(w["cancelled"] to TradeLines.cancelledLine(null, s.cancelledBy, seller))
                add(w["refunded"] to at(s.sellerRefundedAt))
            }
        }
    }
}

// ---- the calls

suspend fun TyrebiterApi.disputeForm(invoiceId: String): DisputeForm = decode(DisputeForm.serializer(), call("GET", "/api/purchases/$invoiceId/dispute"))

suspend fun TyrebiterApi.dispute(id: Long): DisputeView = decode(DisputeView.serializer(), call("GET", "/api/disputes/$id"))

private fun form(pictures: List<ByteArray>, fields: Map<String, String>): MultipartBody = MultipartBody.Builder().setType(MultipartBody.FORM).apply {
    fields.forEach { (k, v) -> addFormDataPart(k, v) }
    pictures.forEachIndexed { i, jpeg -> addFormDataPart("picture", "picture-${i + 1}.jpg", jpeg.toRequestBody("image/jpeg".toMediaType())) }
}.build()

/** Files one: the seller's told, and answers on it. The pictures are JPEGs the app has redrawn, so where and when they were
 *  taken stays on the phone. */
suspend fun TyrebiterApi.fileDispute(invoiceId: String, reason: String, body: String, pictures: List<ByteArray>): DisputeSent =
    decode(DisputeSent.serializer(), callBody("POST", "/api/disputes", form(pictures, mapOf("invoiceId" to invoiceId, "reason" to reason, "body" to body))))

/** Adds to one that's open. */
suspend fun TyrebiterApi.addToDispute(id: Long, body: String, pictures: List<ByteArray>): DisputeSent =
    decode(DisputeSent.serializer(), callBody("POST", "/api/disputes/$id", form(pictures, mapOf("op" to "add", "body" to body))))

/** The buyer closes theirs: it's been sorted out. */
suspend fun TyrebiterApi.closeDispute(id: Long) { call("POST", "/api/disputes/$id", buildJsonObject { put("op", "sorted") }) }

/** A picture on a report: only the two of them and our team are ever sent it. */
suspend fun TyrebiterApi.disputePicture(id: Long, picture: Long): ByteArray = callBytes("/api/disputes/$id/pictures/$picture")
