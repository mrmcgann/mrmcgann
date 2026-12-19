package au.com.tyrebiter.app

import android.app.Application
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.KeystoreTokenStore
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.push.AndroidAlerts
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.MemberSession

/** The app's one API client and member's session, kept while the app runs (the phone turning doesn't sign anyone out). */
class TyrebiterApplication : Application() {
    val api by lazy {
        val store = KeystoreTokenStore(this)
        // this phone's key for our own sign-in (X-Device), made once and kept sealed beside the session
        TyrebiterApi(BuildConfig.SITE_URL, auth = Auth(store), device = store.deviceKey())
    }
    val alerts by lazy { AndroidAlerts(this) }
    val member by lazy { MemberSession(api, alerts, BuildConfig.VERSION_NAME) }

    override fun onCreate() {
        super.onCreate()
        Push.start(this)
    }
}
