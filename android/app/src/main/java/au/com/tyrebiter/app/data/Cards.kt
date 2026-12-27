package au.com.tyrebiter.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Saved cards (migration 132; src/lib/savedCards.ts), the way the reference site keeps a member's Payment methods: a credit or
 * debit card saved in Stripe's own card sheet, then Tyrebiter's own fees paid with it in a tap (a top-up), the phone's
 * fingerprint, face or lock asked first, as the reference site's app asks. Stripe keeps the card: the API gives only its brand,
 * last four digits and expiry, never Stripe's ids or its code for the card.
 */
@Serializable
data class SavedCard(
    val id: Long = 0,
    /** Stripe's word for it ("visa", "mastercard", "amex", "eftpos_au"). */
    val brand: String = "",
    val last4: String = "",
    /** "Visa ending 4242" (saved_card_name()). */
    val name: String = "",
    @SerialName("exp_month") val expMonth: Int = 1,
    @SerialName("exp_year") val expYear: Int = 2000,
    /** "credit", "debit", "prepaid", or null when Stripe didn't say. */
    val funding: String? = null,
    @SerialName("added_at") val addedAt: String? = null,
    @SerialName("used_at") val usedAt: String? = null,
    /** "ok", "expiring" (within 30 days of the day it stops working) or "expired", on Brisbane's day (saved_card_state()). */
    val state: String = "ok",
) {
    /** Expired: it can't pay anything now. */
    val expired: Boolean get() = state == "expired"
}

/** GET /api/cards: the member's saved cards (the one used last first), how many they can save, and whether one can be added now. */
@Serializable
data class SavedCards(
    val max: Int = 5,
    val adding: Boolean = false,
    val cards: List<SavedCard> = emptyList(),
    /** The card Autobiller charges, while it's on (migration 133): removing it turns Autobiller off. */
    val autobiller: Long? = null,
) {
    /** The cards something can be paid with: those in date, the one used last first (payableCards()). */
    val payable: List<SavedCard> get() = CardLines.payable(cards)
    /** They've saved as many as they can. */
    val full: Boolean get() = cards.size >= max
}

/** Saving a card in the app: Stripe's card sheet with this setup's secret, then cardAdded(); or, in test mode without Stripe, a test card saved at once. */
@Serializable
data class CardSetup(val clientSecret: String? = null, val setupIntent: String? = null, val added: Boolean = false, val card: SavedCard? = null)

/**
 * A top-up paid with a saved card: paid at once; or the bank wants to check it's them (3D Secure), done in Stripe's own
 * screen with the payment's secret, then confirmCardTopUp(intentId); or the bank's still processing it.
 */
@Serializable
data class SavedCardTopup(
    val topup: Topup? = null,
    val paid: Boolean = false,
    val clientSecret: String? = null,
    val intentId: String? = null,
    /** The bank wants to check it's them first. */
    val authenticate: Boolean = false,
    val processing: Boolean = false,
    /** What to tell them while it's processing. */
    val said: String? = null,
)

/** Saved cards' words (shared.json's words.cards = SAVED_CARD_LIMITS, CARD_BRANDS, SAVED_CARDS_PAGE and PAY_CARD). */
@Serializable
data class CardsWords(
    val limits: Limits = Limits(),
    /** Each brand's name ("amex": "American Express"). */
    val brands: Map<String, String> = emptyMap(),
    /** The Saved cards screen's words, by key ("removeAsk"). */
    val page: Map<String, String> = emptyMap(),
    /** Paying with one: the choice of card, the phone's own check, the bank's. */
    val pay: Map<String, String> = emptyMap(),
) {
    /** How many can be saved, and how many days before it stops working a card is "expiring". */
    @Serializable
    data class Limits(val max: Int = 5, val soonDays: Int = 30)

    /** One of the screen's words, its blanks filled ("{card}"). */
    fun word(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(page[key] ?: "", blanks)

    /** One of paying's words, its blanks filled ("{amount}", "{card}"). */
    fun payWord(key: String, blanks: Map<String, String> = emptyMap()): String = MemberWords.fill(pay[key] ?: "", blanks)

    /** "Expires 12/2027", "Expires soon (01/2027)", "Expired 01/2026" (cardLine()). */
    fun line(c: SavedCard): String = CardLines.line(c.expMonth, c.expYear, c.state, page)

    /** "Credit", "Debit", "Prepaid", or "" (cardFunding()). */
    fun funding(c: SavedCard): String = CardLines.fundingLabel(c.funding, page)
}

/** Saved cards' sums and sentences, word for word with src/lib/savedCards.ts (tests/fixtures/words/app.json's "cards"). */
object CardLines {
    /** The brands' names when the shared words aren't to hand (saved_card_name()). */
    private val known = mapOf(
        "visa" to "Visa", "mastercard" to "Mastercard", "amex" to "American Express", "diners" to "Diners Club",
        "discover" to "Discover", "jcb" to "JCB", "unionpay" to "UnionPay", "eftpos_au" to "eftpos",
    )

    /** "Visa ending 4242" (cardName()): "Card" for a brand Stripe names that we don't. */
    fun name(brand: String?, last4: String?, brands: Map<String, String>): String {
        val key = (brand ?: "").lowercase()
        return "${brands[key] ?: known[key] ?: "Card"} ending ${last4 ?: ""}"
    }

    /** "12/2027" (cardExpiry()). */
    fun expiry(month: Int, year: Int): String = "${month.toString().padStart(2, '0')}/$year"

    /** The day it stops working, "YYYY-MM-DD": the first day after its expiry month (cardEnds()). */
    fun ends(month: Int, year: Int): String {
        val y = if (month == 12) year + 1 else year
        val m = if (month == 12) 1 else month + 1
        return "$y-${m.toString().padStart(2, '0')}-01"
    }

    /** On a day ("YYYY-MM-DD"): expired from the day after its month, "expiring" within `soonDays` of then (cardState()). */
    fun state(month: Int, year: Int, today: String, soonDays: Int = 30): String {
        val end = runCatching { java.time.LocalDate.parse(ends(month, year)) }.getOrNull() ?: return "ok"
        val now = runCatching { java.time.LocalDate.parse(today.take(10)) }.getOrNull() ?: return "ok"
        val days = java.time.temporal.ChronoUnit.DAYS.between(now, end)
        return when {
            days <= 0 -> "expired"
            days <= soonDays -> "expiring"
            else -> "ok"
        }
    }

    /** "Expires 12/2027", "Expires soon (01/2027)" or "Expired 01/2026" (cardLine()). */
    fun line(month: Int, year: Int, state: String, page: Map<String, String>): String {
        val key = when (state) {
            "expired" -> "expired"
            "expiring" -> "soon"
            else -> "expires"
        }
        return MemberWords.fill(page[key] ?: "", mapOf("exp" to expiry(month, year)))
    }

    /** "Credit", "Debit", "Prepaid", or "" (cardFunding()). */
    fun fundingLabel(funding: String?, page: Map<String, String>): String =
        if (funding == "credit" || funding == "debit" || funding == "prepaid") page[funding] ?: "" else ""

    /** The cards something can be paid with: those in date, in the API's order (payableCards()). */
    fun payable(cards: List<SavedCard>): List<SavedCard> = cards.filter { !it.expired }
}

/** The member's saved cards, the one used last first. */
suspend fun TyrebiterApi.savedCards(): SavedCards = decode(SavedCards.serializer(), call("GET", "/api/cards"))

/** Start saving a card in Stripe's card sheet (or, in test mode without Stripe, a test card saved at once). */
suspend fun TyrebiterApi.addCardSheet(): CardSetup =
    decode(CardSetup.serializer(), call("POST", "/api/cards", buildJsonObject { put("op", "add"); put("app", true) }))

/** Stripe's card sheet saved it: kept now (Stripe's message keeps it too, once). The card as it's kept. */
suspend fun TyrebiterApi.cardAdded(setupIntent: String): SavedCard? =
    decode(CardSetup.serializer(), call("POST", "/api/cards", buildJsonObject { put("op", "added"); put("setupIntent", setupIntent) })).card

/** One of their cards taken off Stripe, then off their account. */
suspend fun TyrebiterApi.removeCard(id: Long) {
    call("POST", "/api/cards", buildJsonObject { put("op", "remove"); put("id", id) })
}

/** A top-up paid with a saved card, once the phone's own check has passed. */
suspend fun TyrebiterApi.savedCardTopUp(amount: Double, card: Long): SavedCardTopup = decode(
    SavedCardTopup.serializer(),
    call("POST", "/api/balance", buildJsonObject { put("op", "topup"); put("amount", amount); put("method", "card"); put("card", card); put("app", true) }),
)
