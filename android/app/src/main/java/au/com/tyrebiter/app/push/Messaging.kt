package au.com.tyrebiter.app.push

import au.com.tyrebiter.app.TyrebiterApplication
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Google's push service talking to the app: a new token for this phone, an alert that arrives while the app is open (when
 * it's closed, Android shows the alert itself from the message's notification, in the channel the API named), and one with
 * buttons, open or closed, which the app draws itself (migration 174).
 */
class Messaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Push.newToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val n = message.notification
        val alert = if (n == null) Alert.from(message.data) else Alert(n.title ?: return, n.body ?: "", message.data[Push.LINK], n.channelId ?: Push.UPDATES, n.notificationCount)
        Push.show(this, alert ?: return, (application as TyrebiterApplication).shared.words.acts)
    }
}
