package au.com.tyrebiter.app

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.fragment.app.FragmentActivity
import au.com.tyrebiter.app.push.PermissionQuestion
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.LocalCardPayer
import au.com.tyrebiter.app.ui.TyrebiterApp
import au.com.tyrebiter.app.ui.TyrebiterTheme

/** A FragmentActivity (a ComponentActivity too): Android's fingerprint and face check before a saved card pays needs one. */
class MainActivity : FragmentActivity() {
    private val app get() = application as TyrebiterApplication
    private val shared get() = app.shared
    private var link by mutableStateOf<String?>(null)
    private val question = PermissionQuestion()
    /** Android's own question about alerts (Android 13 and later), asked when the member first watches something or from Alerts. */
    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { question.answered(it) }
    /** Stripe's card sheet, for a top-up by card and saved cards (made in onCreate: it registers for its results before the activity starts). */
    private lateinit var cards: StripeCards

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        cards = StripeCards(this)
        enableEdgeToEdge()
        app.alerts.asker = {
            if (Build.VERSION.SDK_INT >= 33) question.ask { permission.launch(Manifest.permission.POST_NOTIFICATIONS) } else true
        }
        // a link the app was opened with (not again after the phone turns)
        if (savedInstanceState == null) link = linkOf(intent)
        setContent {
            CompositionLocalProvider(LocalCardPayer provides cards) {
                TyrebiterTheme {
                    TyrebiterApp(app.api, shared, BuildConfig.SITE_URL, app.member, link, version = BuildConfig.VERSION_NAME, reach = app.reach,
                        keepStatusPage = { page -> app.statusPrefs.edit { putString("page", page) } }) { link = null }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        linkOf(intent)?.let { link = it }
    }

    override fun onDestroy() {
        app.alerts.asker = null
        super.onDestroy()
    }

    /** Where the app was sent: a link to the website (an App Link), or an alert that was tapped (its link). */
    private fun linkOf(intent: Intent?): String? {
        intent ?: return null
        intent.getStringExtra(Push.LINK)?.takeIf { it.isNotEmpty() }?.let { return it }
        val data = intent.data ?: return null
        return (data.encodedPath ?: return null) + (data.encodedQuery?.let { "?$it" } ?: "")
    }
}
