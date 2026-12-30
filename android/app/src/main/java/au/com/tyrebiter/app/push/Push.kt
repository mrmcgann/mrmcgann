package au.com.tyrebiter.app.push

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import au.com.tyrebiter.app.BuildConfig
import au.com.tyrebiter.app.MainActivity
import au.com.tyrebiter.app.R
import au.com.tyrebiter.app.data.AlertActWords
import au.com.tyrebiter.app.data.AlertSaid
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** Whether this phone shows Tyrebiter's alerts: allowed, not asked yet (Android 13 and later ask once), or turned off. */
enum class AlertStatus { Allowed, NotAsked, Off }

/**
 * The phone's side of alerts, as the screens see it: whether they're allowed, asking (in context, never on first
 * launch), and the phone's settings when they've been turned off. Nothing in the tests and the screenshots.
 */
interface PhoneAlerts {
    /** This build can get pushes (Firebase's settings are in it). */
    val ready: Boolean
    fun status(): AlertStatus
    /** Asks once; true when they're allowed now. */
    suspend fun ask(): Boolean
    fun openSettings()
    /** This phone's token for Google's push service, when it has one. */
    suspend fun token(): String?

    object None : PhoneAlerts {
        override val ready = false
        override fun status() = AlertStatus.Allowed
        override suspend fun ask() = false
        override fun openSettings() {}
        override suspend fun token(): String? = null
    }
}

/**
 * Alerts on Android: Firebase Cloud Messaging (Google's push service), set up from the build's four public settings
 * (android/README.md) rather than a google-services.json, and the two channels the API sends to: "bids" (outbid,
 * closing soon) and "updates" (everything else).
 */
object Push {
    const val BIDS = "bids"
    const val UPDATES = "updates"
    /** Where a tapped alert goes (a path on the website, as the API sends it). */
    const val LINK = "link"

    /** A new token from Google (a new install, or Google changed it): the member's session sends it to the API. */
    private val _token = MutableStateFlow<String?>(null)
    val tokens: StateFlow<String?> = _token.asStateFlow()

    internal fun newToken(token: String) { _token.value = token }

    /** Set up in this build: all four settings are there. */
    val configured: Boolean get() = listOf(BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_SENDER_ID).all { it.isNotBlank() }

    /** On launch: the channels, and Firebase when the build has its settings. */
    fun start(app: Application) {
        val manager = app.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(listOf(
            NotificationChannel(BIDS, app.getString(R.string.channel_bids), NotificationManager.IMPORTANCE_HIGH).apply { description = app.getString(R.string.channel_bids_about) },
            NotificationChannel(UPDATES, app.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT).apply { description = app.getString(R.string.channel_updates_about) },
        ))
        if (!configured || FirebaseApp.getApps(app).isNotEmpty()) return
        FirebaseApp.initializeApp(app, FirebaseOptions.Builder()
            .setProjectId(BuildConfig.FCM_PROJECT_ID)
            .setApplicationId(BuildConfig.FCM_APP_ID)
            .setApiKey(BuildConfig.FCM_API_KEY)
            .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
            .build())
    }

    /** The current token (null when push isn't set up, or Google can't be reached). */
    suspend fun token(): String? {
        if (!configured) return null
        return suspendCancellableCoroutine { done ->
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task -> done.resume(if (task.isSuccessful) task.result else null) }
        }
    }

    /** Every alert the app draws is told apart by its [Alert.tag]. */
    internal const val ID = 1

    /** Shows an alert that arrived while the app was open, or one with buttons (closed, Android shows any other from the
     *  message itself). */
    fun show(context: Context, alert: Alert, words: AlertActWords) = post(context, alert) {
        AlertButtons.of(context, alert, words).forEach(::addAction)
    }

    /** What an alert says once it's been answered from: that it's gone, for a few seconds, with what they wrote; or, under a
     *  title of its own, why it hasn't. */
    fun answered(context: Context, alert: Alert, said: AlertSaid, typed: String) =
        post(context, alert.copy(title = said.title ?: alert.title, body = said.body)) {
            if (said.ok) setSilent(true).setTimeoutAfter(GONE_AFTER).setRemoteInputHistory(arrayOf(typed.trim()))
        }

    private const val GONE_AFTER = 6_000L

    private fun post(context: Context, alert: Alert, more: NotificationCompat.Builder.() -> Unit) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && Build.VERSION.SDK_INT >= 33) return
        val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).apply { if (!alert.link.isNullOrEmpty()) putExtra(LINK, alert.link) }
        val tap = PendingIntent.getActivity(context, alert.tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(context, if (alert.channel == BIDS) BIDS else UPDATES)
            .setSmallIcon(R.drawable.ic_notify)
            .setColor(ContextCompat.getColor(context, R.color.blue))
            .setContentTitle(alert.title)
            .setContentText(alert.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            .setAutoCancel(true)
            .setContentIntent(tap)
            .apply { if (alert.unread != null && alert.unread > 0) setNumber(alert.unread) }
            .apply(more)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(alert.tag, ID, n)
        } catch (_: SecurityException) {
            // turned off since: nothing to show
        }
    }
}

/** The phone's alerts for the app as it runs: asking goes through the activity on screen. */
class AndroidAlerts(private val app: Application) : PhoneAlerts {
    private val prefs = app.getSharedPreferences("alerts", Context.MODE_PRIVATE)
    /** Set by the activity on screen: shows Android's own question and answers whether they said yes. */
    var asker: (suspend () -> Boolean)? = null

    override val ready: Boolean get() = Push.configured

    override fun status(): AlertStatus {
        val on = NotificationManagerCompat.from(app).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT < 33) return if (on) AlertStatus.Allowed else AlertStatus.Off
        val granted = ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return when {
            granted && on -> AlertStatus.Allowed
            granted -> AlertStatus.Off
            prefs.getBoolean("asked", false) -> AlertStatus.Off
            else -> AlertStatus.NotAsked
        }
    }

    override suspend fun ask(): Boolean {
        if (status() != AlertStatus.NotAsked) return status() == AlertStatus.Allowed
        val ask = asker ?: return false
        prefs.edit { putBoolean("asked", true) }
        return ask()
    }

    override fun openSettings() {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            app.startActivity(intent)
        } catch (_: Exception) {
            app.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.packageName, null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    override suspend fun token(): String? = Push.token()
}

/** One question to Android at a time, answered by the activity's permission launcher. */
class PermissionQuestion {
    private var waiting: CompletableDeferred<Boolean>? = null

    suspend fun ask(launch: () -> Unit): Boolean {
        val d = CompletableDeferred<Boolean>()
        waiting = d
        launch()
        return d.await()
    }

    fun answered(granted: Boolean) {
        waiting?.complete(granted)
        waiting = null
    }
}
