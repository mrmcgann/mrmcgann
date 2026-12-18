package au.com.tyrebiter.app.ui

import androidx.compose.runtime.staticCompositionLocalOf

/** How a card payment in Stripe's own card sheet went. */
sealed interface CardOutcome {
    data object Paid : CardOutcome
    data object Cancelled : CardOutcome
    data class Failed(val message: String) : CardOutcome
}

/** Stripe's card sheet (we never see the card): the payment's secret and Stripe's publishable key in, how it went out. */
fun interface CardPayer {
    suspend fun pay(publishableKey: String, clientSecret: String): CardOutcome
}

/** The activity's card sheet; none where there's no activity (the screenshots). */
val LocalCardPayer = staticCompositionLocalOf<CardPayer> {
    CardPayer { _, _ -> CardOutcome.Failed("Card top-ups aren't available right now. Use PayID or a bank transfer.") }
}
