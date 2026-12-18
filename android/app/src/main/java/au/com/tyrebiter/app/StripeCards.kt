package au.com.tyrebiter.app

import androidx.activity.ComponentActivity
import au.com.tyrebiter.app.ui.CardOutcome
import au.com.tyrebiter.app.ui.CardPayer
import com.stripe.android.PaymentConfiguration
import com.stripe.android.paymentsheet.PaymentSheet
import com.stripe.android.paymentsheet.PaymentSheetResult
import kotlinx.coroutines.CompletableDeferred

/**
 * Stripe's card sheet, over the activity: made when the activity is (Stripe registers for the sheet's result then), and
 * shown when a member tops up by card. One payment at a time.
 */
class StripeCards(private val activity: ComponentActivity) : CardPayer {
    private var waiting: CompletableDeferred<CardOutcome>? = null
    private val sheet = PaymentSheet.Builder { result ->
        waiting?.complete(
            when (result) {
                is PaymentSheetResult.Completed -> CardOutcome.Paid
                is PaymentSheetResult.Canceled -> CardOutcome.Cancelled
                is PaymentSheetResult.Failed -> CardOutcome.Failed(result.error.message ?: "The card wasn't charged. Try again.")
            },
        )
        waiting = null
    }.build(activity)

    override suspend fun pay(publishableKey: String, clientSecret: String): CardOutcome {
        PaymentConfiguration.init(activity.applicationContext, publishableKey)
        val done = CompletableDeferred<CardOutcome>()
        waiting?.complete(CardOutcome.Cancelled)
        waiting = done
        sheet.presentWithPaymentIntent(clientSecret, PaymentSheet.Configuration.Builder("Tyrebiter").allowsDelayedPaymentMethods(false).build())
        return done.await()
    }
}
