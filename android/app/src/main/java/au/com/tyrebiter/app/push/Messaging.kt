package au.com.tyrebiter.app.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Google's push service talking to the app: a new token for this phone, and an alert that arrives while the app is open
 * (when it's closed, Android shows the alert itself from the message's notification, in the channel the API named).
 */
class Messaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Push.newToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val n = message.notification ?: return
        Push.show(
            this, n.title ?: return, n.body ?: "", message.data[Push.LINK],
            n.channelId ?: Push.UPDATES, n.notificationCount,
        )
    }
}
