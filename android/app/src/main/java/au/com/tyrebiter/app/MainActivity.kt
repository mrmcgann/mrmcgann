package au.com.tyrebiter.app

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import android.view.Menu
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import au.com.tyrebiter.app.push.AlertButtons
import au.com.tyrebiter.app.push.PermissionQuestion
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.LocalCardPayer
import au.com.tyrebiter.app.ui.PrivateWindow
import au.com.tyrebiter.app.ui.Route
import au.com.tyrebiter.app.ui.Shortcut
import au.com.tyrebiter.app.ui.TyrebiterApp
import au.com.tyrebiter.app.ui.TyrebiterTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** A FragmentActivity (a ComponentActivity too): Android's fingerprint and face check before a saved card pays needs one. */
class MainActivity : FragmentActivity() {
    private val app get() = application as TyrebiterApplication
    private val shared get() = app.shared
    private var link by mutableStateOf<String?>(null)
    /** A listing at the step a button on an alert asked for (migration 174), or what a shortcut under the app's icon opens. */
    private var asked by mutableStateOf<Route?>(null)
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
        // what the app was opened with (not again after the phone turns)
        if (savedInstanceState == null) {
            follow(intent)
            lifecycleScope.launch(Dispatchers.Default) { IconShortcuts.set(applicationContext, shared.words.shortcuts) }
        }
        setContent {
            CompositionLocalProvider(LocalCardPayer provides cards) {
                TyrebiterTheme {
                    TyrebiterApp(app.api, shared, BuildConfig.SITE_URL, app.member, link, asked, version = BuildConfig.VERSION_NAME, reach = app.reach, steady = app.steady,
                        keepStatusPage = { page -> app.statusPrefs.edit { putString("page", page) } }, turned = app.crashes::on, fresh = app.fresh) {
                        link = null
                        asked = null
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        follow(intent)
    }

    /** What the app was opened for: a button on an alert, a shortcut under its icon, else a link. */
    private fun follow(intent: Intent?) {
        val pressed = intent?.let { AlertButtons.pressed(this, it) ?: IconShortcuts.pressed(this, it) }
        if (pressed != null) asked = pressed else linkOf(intent)?.let { link = it }
    }

    /** Ctrl and a key that nothing on screen wanted: the app's own shortcuts. */
    override fun onKeyShortcut(keyCode: Int, event: KeyEvent): Boolean {
        val shortcut = if (event.hasModifiers(KeyEvent.META_CTRL_ON)) Shortcut.of(keyCode) else null
        return (shortcut != null && Shortcut.press(shortcut)) || super.onKeyShortcut(keyCode, event)
    }

    /** Escape goes back, while there's somewhere to go back to (it never closes the app). */
    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_ESCAPE && event.hasNoModifiers() && onBackPressedDispatcher.hasEnabledCallbacks()) {
            onBackPressedDispatcher.onBackPressed()
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    /** The shortcuts, listed with every other app's (Search and /). */
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        data.add(KeyboardShortcutGroup(getString(R.string.app_name), Shortcut.entries.map { KeyboardShortcutInfo(it.label, it.key, KeyEvent.META_CTRL_ON) }))
    }

    /** The picture the device keeps of the app as it's put away never has a member's own screen in it. */
    override fun onPause() {
        PrivateWindow.away(this, gone = true)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        PrivateWindow.away(this, gone = false)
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
