package au.com.tyrebiter.app.push

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.PendingIntentCompat
import androidx.core.app.RemoteInput
import au.com.tyrebiter.app.MainActivity
import au.com.tyrebiter.app.R
import au.com.tyrebiter.app.TyrebiterApplication
import au.com.tyrebiter.app.data.AlertAct
import au.com.tyrebiter.app.data.AlertActWords
import au.com.tyrebiter.app.data.AlertButton
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.answerAlert
import au.com.tyrebiter.app.ui.Route
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** An alert as the app draws it: one that came while it was open, or one with buttons, whether it's open or not. */
data class Alert(val title: String, val body: String, val link: String?, val channel: String, val unread: Int? = null, val act: AlertAct? = null) {
    /** Two alerts about the same thing are one on the device, the newer (outbid twice, say); a question and an offer are each
     *  their own, whichever listing they're on. */
    val tag: String get() = act?.question?.let { "question:$it" } ?: act?.offer?.let { "offer:$it" } ?: link ?: title

    companion object {
        /** One with buttons, as the API sends it: data alone, every value text (Android's own drawing of a message has nowhere
         *  to put a button). */
        fun from(data: Map<String, String>): Alert? = data["title"]?.takeIf { it.isNotEmpty() }?.let {
            Alert(it, data["body"].orEmpty(), data[Push.LINK]?.ifEmpty { null }, data["channel"] ?: Push.UPDATES, data["unread"]?.toIntOrNull(), AlertAct.from(data["act"]))
        }
    }
}

/**
 * The buttons on an alert (migration 174; docs/legal-basis.md section 128): "Bid again" once they've been outbid, answering a
 * question, replying in a chat, answering an offer. The API says what each alert's about, and the buttons and their words are
 * shared.json's, as on the iPhone. They show on a watch that's paired with the phone too. One that would bid, buy or answer an
 * offer opens that step in the app, where it's asked first; what's typed (or said to a watch) is sent from here ([AlertReply]).
 */
object AlertButtons {
    private const val ACT = "act"
    private const val PRESS = "press"
    private const val TAG = "tag"
    private const val TITLE = "title"
    private const val CHANNEL = "channel"
    /** What's typed in an alert. */
    internal const val TEXT = "text"

    private fun icon(press: AlertPress) = when (press) {
        AlertPress.Bid -> R.drawable.ic_tag
        AlertPress.Accept -> R.drawable.ic_check
        AlertPress.Decline -> R.drawable.ic_close
        AlertPress.Counter -> R.drawable.ic_wallet
        AlertPress.Write -> R.drawable.ic_chat
    }

    /** An alert's buttons, in order: none for one that isn't about anything it can do. */
    fun of(context: Context, alert: Alert, words: AlertActWords): List<NotificationCompat.Action> {
        val act = alert.act ?: return emptyList()
        return words.of(act.does).mapNotNull { b -> if (b.press == AlertPress.Write) write(context, alert, act, b) else open(context, alert, act, b) }
    }

    /** One that opens the app at its step (once the device is unlocked, as opening anything is). */
    private fun open(context: Context, alert: Alert, act: AlertAct, b: AlertButton): NotificationCompat.Action? {
        Route.acting(act, b.press) ?: return null
        val go = Intent(context, MainActivity::class.java).setAction("${alert.tag}:${b.press}").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(ACT, act.text).putExtra(PRESS, b.press.name).putExtra(TAG, alert.tag)
        val pending = PendingIntentCompat.getActivity(context, 0, go, PendingIntent.FLAG_UPDATE_CURRENT, false)
        return NotificationCompat.Action.Builder(icon(b.press), b.label, pending).setShowsUserInterface(true).build()
    }

    /** One that's typed in. Posted under their name, so only once the device is unlocked, and never in words that were
     *  suggested for them. */
    private fun write(context: Context, alert: Alert, act: AlertAct, b: AlertButton): NotificationCompat.Action {
        val send = Intent(context, AlertReply::class.java).setAction("${alert.tag}:${b.press}")
            .putExtra(ACT, act.text).putExtra(TITLE, alert.title).putExtra(CHANNEL, alert.channel).putExtra(Push.LINK, alert.link)
        // what's typed is put in it as it's sent, so this one can be added to
        val pending = PendingIntentCompat.getBroadcast(context, 0, send, PendingIntent.FLAG_UPDATE_CURRENT, true)
        return NotificationCompat.Action.Builder(icon(b.press), b.label, pending)
            .addRemoteInput(RemoteInput.Builder(TEXT).setLabel(b.hint ?: b.label).build())
            .setAllowGeneratedReplies(false).setAuthenticationRequired(true)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setShowsUserInterface(false).build()
    }

    /** The alert whose box was typed in. */
    internal fun written(intent: Intent): Alert? {
        val act = AlertAct.from(intent.getStringExtra(ACT)) ?: return null
        return Alert(intent.getStringExtra(TITLE).orEmpty(), "", intent.getStringExtra(Push.LINK), intent.getStringExtra(CHANNEL) ?: Push.UPDATES, act = act)
    }

    /** The page a button that was just pressed is for, at its step, with its alert taken away; null when the app wasn't opened
     *  by one. Only ever a question on a screen: nothing's bid, bought or answered until it's confirmed there. */
    fun pressed(context: Context, intent: Intent): Route? {
        // opened again from the recent apps: the button was pressed the first time
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        val act = AlertAct.from(intent.getStringExtra(ACT)) ?: return null
        val press = AlertPress.entries.firstOrNull { it.name == intent.getStringExtra(PRESS) } ?: return null
        intent.getStringExtra(TAG)?.let { NotificationManagerCompat.from(context).cancel(it, Push.ID) }
        return Route.acting(act, press)
    }
}

/**
 * What was typed (or said to a watch) in an alert, sent as the member whether or not the app's open. The alert then says it's
 * gone, for a few seconds, or why it hasn't with what they wrote, so it isn't lost, and opens where it can be sent.
 */
class AlertReply : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? TyrebiterApplication ?: return
        val alert = AlertButtons.written(intent) ?: return
        val act = alert.act ?: return
        val typed = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(AlertButtons.TEXT)?.toString().orEmpty()
        val done = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val words = app.shared.words.acts
                val said = withTimeoutOrNull(LONGEST) { app.api.answerAlert(act, typed, words, within = LONGEST / 1000.0 - 5) } ?: words.failed(act.does, ApiFailure.OFFLINE, typed)
                Push.answered(app, alert, said, typed)
            } finally {
                done.finish()
            }
        }
    }

    private companion object {
        /** Android gives this a minute, so what's said is said within it. */
        const val LONGEST = 45_000L
    }
}
