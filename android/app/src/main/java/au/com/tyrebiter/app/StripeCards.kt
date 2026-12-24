package au.com.tyrebiter.app

import android.app.Activity
import android.app.KeyguardManager
import android.os.Build
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import au.com.tyrebiter.app.ui.CardOutcome
import au.com.tyrebiter.app.ui.CardPayer
import com.stripe.android.PaymentConfiguration
import com.stripe.android.payments.paymentlauncher.PaymentLauncher
import com.stripe.android.payments.paymentlauncher.PaymentResult
import com.stripe.android.paymentsheet.PaymentSheet
import com.stripe.android.paymentsheet.PaymentSheetResult
import kotlinx.coroutines.CompletableDeferred

/**
 * Stripe's card sheet and its payment launcher, over the activity: made when the activity is (each registers for its
 * result then), and shown when a member tops up by card, saves a card, or their bank wants to check a saved card's
 * payment (migration 132). One at a time. The phone's own check before a saved card's charged is Android's: its
 * fingerprint, face or lock (BiometricPrompt from Android 9; its lock through the keyguard before that).
 */
class StripeCards(private val activity: FragmentActivity) : CardPayer {
    private var waiting: CompletableDeferred<CardOutcome>? = null
    private var asked: CompletableDeferred<Boolean>? = null

    private fun finish(outcome: CardOutcome) {
        waiting?.complete(outcome)
        waiting = null
    }

    private fun start(publishableKey: String): CompletableDeferred<CardOutcome> {
        PaymentConfiguration.init(activity.applicationContext, publishableKey)
        val done = CompletableDeferred<CardOutcome>()
        waiting?.complete(CardOutcome.Cancelled)
        waiting = done
        return done
    }

    private val sheet = PaymentSheet.Builder { result ->
        finish(
            when (result) {
                is PaymentSheetResult.Completed -> CardOutcome.Paid
                is PaymentSheetResult.Canceled -> CardOutcome.Cancelled
                is PaymentSheetResult.Failed -> CardOutcome.Failed(result.error.message ?: NOT_CHARGED)
            },
        )
    }.build(activity)

    /** The bank's own check on a saved card's payment (3D Secure), in Stripe's screen; its key read when it's used. */
    private val launcher = PaymentLauncher.create(
        activity,
        object : PaymentLauncher.PaymentResultCallback {
            override fun onPaymentResult(paymentResult: PaymentResult) {
                finish(
                    when (paymentResult) {
                        is PaymentResult.Completed -> CardOutcome.Paid
                        is PaymentResult.Canceled -> CardOutcome.Cancelled
                        is PaymentResult.Failed -> CardOutcome.Failed(paymentResult.throwable.message ?: NOT_CHARGED)
                        else -> CardOutcome.Failed(NOT_CHARGED)
                    },
                )
            }
        },
    )

    /** Before Android 9: the phone's lock screen asks (its PIN, pattern or password). */
    private val keyguard = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        asked?.complete(r.resultCode == Activity.RESULT_OK)
        asked = null
    }

    override suspend fun pay(publishableKey: String, clientSecret: String, googlePay: String?): CardOutcome {
        val done = start(publishableKey)
        val config = PaymentSheet.Configuration.Builder("Tyrebiter").allowsDelayedPaymentMethods(false)
        // Google Pay beside a new card, once it's set up (Stripe's Google Pay, and the manifest's wallet line)
        if (googlePay != null) {
            val env = if (googlePay == "production") PaymentSheet.GooglePayConfiguration.Environment.Production else PaymentSheet.GooglePayConfiguration.Environment.Test
            config.googlePay(PaymentSheet.GooglePayConfiguration(env, "AU", "AUD"))
        }
        sheet.presentWithPaymentIntent(clientSecret, config.build())
        return done.await()
    }

    override suspend fun save(publishableKey: String, clientSecret: String): CardOutcome {
        val done = start(publishableKey)
        sheet.presentWithSetupIntent(clientSecret, PaymentSheet.Configuration.Builder("Tyrebiter").allowsDelayedPaymentMethods(false).build())
        return done.await()
    }

    override suspend fun authenticate(publishableKey: String, clientSecret: String): CardOutcome {
        val done = start(publishableKey)
        launcher.handleNextActionForPaymentIntent(clientSecret)
        return done.await()
    }

    override suspend fun confirm(title: String, reason: String): Boolean {
        val answer = CompletableDeferred<Boolean>()
        asked?.complete(false)
        asked = answer
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            val lock = activity.getSystemService(KeyguardManager::class.java)
            if (lock == null || !lock.isDeviceSecure) return true.also { asked = null }
            @Suppress("DEPRECATION")
            val intent = lock.createConfirmDeviceCredentialIntent(title, reason) ?: return true.also { asked = null }
            keyguard.launch(intent)
            return answer.await()
        }
        val allowed = BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        // a phone with no lock at all has nothing to ask
        if (BiometricManager.from(activity).canAuthenticate(allowed) != BiometricManager.BIOMETRIC_SUCCESS) return true.also { asked = null }
        val prompt = BiometricPrompt(
            activity, ContextCompat.getMainExecutor(activity),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    asked?.complete(true)
                    asked = null
                }

                // cancelled, or too many tries (a single wrong try leaves the prompt up for another)
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    asked?.complete(false)
                    asked = null
                }
            },
        )
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder().setTitle(title).setSubtitle(reason).setAllowedAuthenticators(allowed).build())
        return answer.await()
    }

    private companion object {
        const val NOT_CHARGED = "The card wasn't charged. Try again."
    }
}
