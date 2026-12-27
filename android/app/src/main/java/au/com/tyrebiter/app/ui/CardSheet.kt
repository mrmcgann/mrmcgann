package au.com.tyrebiter.app.ui

import androidx.compose.runtime.staticCompositionLocalOf

/** How a card payment in Stripe's own card sheet went. */
sealed interface CardOutcome {
    data object Paid : CardOutcome
    data object Cancelled : CardOutcome
    data class Failed(val message: String) : CardOutcome
}

/**
 * Stripe's card sheet (we never see the card), and (migration 132) what paying with a saved card needs: saving one in
 * the sheet, the bank's own check (3D Secure) in Stripe's screen, and the phone's own check first, its fingerprint, face
 * or lock, as the reference site's app asks before it pays.
 */
interface CardPayer {
    /** A payment in the sheet: the payment's secret and Stripe's publishable key in (Google Pay beside a new card when it's set up: "production" or "test"). */
    suspend fun pay(publishableKey: String, clientSecret: String, googlePay: String? = null): CardOutcome

    /** Saving a card in the sheet (a SetupIntent's secret). */
    suspend fun save(publishableKey: String, clientSecret: String): CardOutcome

    /** The bank wants to check it's them (3D Secure) on a saved card's payment: Stripe's own screen for it. */
    suspend fun authenticate(publishableKey: String, clientSecret: String): CardOutcome

    /** The phone's own check before a saved card's charged; true when it passed, or the phone has no lock to ask for. */
    suspend fun confirm(title: String, reason: String): Boolean
}

private const val NOT_HERE = "Card top-ups aren't available right now. Use PayID or a bank transfer."

/** No card sheet (the screenshots, where there's no activity): nothing's paid or saved. */
object NoCards : CardPayer {
    override suspend fun pay(publishableKey: String, clientSecret: String, googlePay: String?): CardOutcome = CardOutcome.Failed(NOT_HERE)
    override suspend fun save(publishableKey: String, clientSecret: String): CardOutcome = CardOutcome.Failed(NOT_HERE)
    override suspend fun authenticate(publishableKey: String, clientSecret: String): CardOutcome = CardOutcome.Failed(NOT_HERE)
    override suspend fun confirm(title: String, reason: String): Boolean = false
}

/** The activity's card sheet; none where there's no activity (the screenshots). */
val LocalCardPayer = staticCompositionLocalOf<CardPayer> { NoCards }
