package au.com.tyrebiter.app.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * What a member buys on its own (migration 159; register section 113; src/lib/services.ts): another background check for one
 * of their listings, a courier (migration 162: Couriers.kt), or a vehicle history report (bought on the website:
 * BeforeYouBuy.kt). Paid from their Tyrebiter balance, on a business's monthly account, with a saved card, or a new one in Stripe's own sheet, and given back in full when what
 * was bought can't be done. The words are shared.json's words.services; the rules are held to the website's by
 * tests/fixtures/words/app.json's serviceWays cases.
 */

/** One that's been bought (service_doc()): its reference, what for, what it cost, how it was paid ("balance", "account" or
 *  "card"), and whether that's been given back. */
@Serializable
data class ServiceSale(
    val id: Long = 0, val ref: String = "", val kind: String = "", val name: String = "", val what: String = "", val lot: Long? = null,
    val amount: Double = 0.0, val gst: Double = 0.0, val status: String = "", val at: String? = null, val how: String? = null,
) {
    val refunded: Boolean get() = status == "refunded"
}

/** What a member can pay with (GET /api/services): their balance and how far below nothing AutoPay lets a fee take it, their
 *  business's monthly account, their saved cards, and whether card payments are on. */
@Serializable
data class ServiceWays(
    val balance: Double = 0.0, val autopay: Room? = null, val account: PlanAccount? = null, val cards: List<SavedCard> = emptyList(), val ready: Boolean = false,
) {
    @Serializable
    data class Room(val on: Boolean = false, val room: Double = 0.0)

    /** What the balance can pay. */
    val spendable: Double get() = balance + if (autopay?.on == true) autopay.room else 0.0

    /** Whether a way can pay what it costs (serviceCan()). */
    fun can(due: Double, way: PlanPay): Boolean = when (way) {
        PlanPay.Account -> account?.let { !it.hold && (it.room == null || it.room >= due) } == true
        PlanPay.Balance -> spendable >= due
        is PlanPay.Saved, PlanPay.NewCard -> ready
    }

    /** The way that's chosen: theirs while it can pay, else a business's account, the balance, then a card: the one they
     *  used last, or a new one (serviceWay()). */
    fun way(due: Double, picked: PlanPay?): PlanPay = when {
        picked != null && can(due, picked) -> picked
        can(due, PlanPay.Account) -> PlanPay.Account
        can(due, PlanPay.Balance) -> PlanPay.Balance
        else -> CardLines.payable(cards).firstOrNull()?.let { PlanPay.Saved(it.id) } ?: PlanPay.NewCard
    }

    /** Every way there is, in the order they're offered: the account and the balance, then their cards and a new one while
     *  cards can be taken here ([byCard]). */
    fun all(byCard: Boolean): List<PlanPay> = buildList {
        if (account != null) add(PlanPay.Account)
        add(PlanPay.Balance)
        if (ready && byCard) {
            CardLines.payable(cards).forEach { add(PlanPay.Saved(it.id)) }
            add(PlanPay.NewCard)
        }
    }
}

/** Paying for one's words (shared.json's words.services). */
@Serializable(with = ServicePayWords.Reader::class)
data class ServicePayWords(private val words: WordSet = WordSet()) {
    internal object Reader : KSerializer<ServicePayWords> {
        override val descriptor: SerialDescriptor = WordSet.Serializer.descriptor
        override fun deserialize(decoder: Decoder) = ServicePayWords(WordSet.Serializer.deserialize(decoder))
        override fun serialize(encoder: Encoder, value: ServicePayWords) = WordSet.Serializer.serialize(encoder, value.words)
    }

    operator fun get(key: String): String = words[key]

    /** The button: "Pay $6.60", or "Put $6.60 on my account" (serviceGo()). */
    fun go(due: Double, way: PlanPay): String = fill(if (way == PlanPay.Account) "goAccount" else "go", "amount" to MemberWords.moneyAuto(due))
    fun fromBalance(balance: Double): String = fill("fromBalance", "balance" to MemberWords.moneyAuto(balance))
    /** Nothing they have can pay it. */
    fun short(balance: Double): String = fill("short", "balance" to MemberWords.moneyAuto(balance))
    /** "Tax invoice CK-00012" */
    fun invoice(ref: String): String = fill("invoice", "ref" to ref)

    private fun fill(key: String, vararg blanks: Pair<String, String>) = MemberWords.fill(words[key], mapOf(*blanks))
}

/**
 * What buying one did (POST /api/services): paid for, and what came of it (their listing's check as its seller sees it, or the
 * courier it booked: being booked, or booked by now); or,
 * by card, the payment for Stripe's sheet ([clientSecret]), or a saved card's that the bank wants to check first
 * ([authenticate]), each then [confirmService]; or the bank's still taking it ([processing], and what to [said]).
 */
@Serializable
data class ServiceBought(
    val ok: Boolean = false, val paid: Boolean = false, val sale: ServiceSale? = null, val background: SellerBackground? = null, val courier: CourierBooking? = null,
    val clientSecret: String? = null, val intentId: String? = null, val authenticate: Boolean = false,
    val processing: Boolean = false, val said: String? = null,
)

/** What they can pay with now. */
suspend fun TyrebiterApi.serviceWays(): ServiceWays = decode(ServiceWays.serializer(), call("GET", "/api/services"))

/** Buys another background check for one of their listings, the way they chose. */
suspend fun TyrebiterApi.buyCheck(lotId: Long, how: PlanPay): ServiceBought = buyService(mapOf("kind" to JsonPrimitive("check"), "lotId" to JsonPrimitive(lotId)), how)

/** Buys [what], the way they chose. */
internal suspend fun TyrebiterApi.buyService(what: Map<String, JsonElement>, how: PlanPay): ServiceBought =
    decode(ServiceBought.serializer(), call("POST", "/api/services", buildJsonObject {
        what.forEach { (k, v) -> put(k, v) }
        when (how) {
            PlanPay.Balance -> put("method", "balance")
            PlanPay.Account -> put("method", "account")
            is PlanPay.Saved -> { put("method", "card"); put("card", how.card); put("app", true) }
            PlanPay.NewCard -> { put("method", "card"); put("app", true) }
        }
    }))

/** A card payment Stripe says is done: recorded (once: its own message records it too), and what it bought. */
suspend fun TyrebiterApi.confirmService(intentId: String): ServiceBought =
    decode(ServiceBought.serializer(), call("POST", "/api/services/confirm", buildJsonObject { put("intentId", intentId) }))
