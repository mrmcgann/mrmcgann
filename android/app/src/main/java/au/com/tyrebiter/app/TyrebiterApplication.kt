package au.com.tyrebiter.app

import android.app.Application
import android.content.Context
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.KeystoreTokenStore
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ReachLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.push.AndroidAlerts
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.MemberSession
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** The app's one API client and member's session, kept while the app runs (the phone turning doesn't sign anyone out). */
class TyrebiterApplication : Application() {
    /** The shared lists and words the app ships with. */
    val shared by lazy { assets.open("shared.json").bufferedReader().use { TyrebiterApi.json.decodeFromString(Shared.serializer(), it.readText()) } }
    /** Where this phone keeps the status page's address (what the API last said). */
    val statusPrefs by lazy { getSharedPreferences("status", Context.MODE_PRIVATE) }
    /** Whether Tyrebiter can be reached, as the app finds out from its own calls (docs/legal-basis.md section 59): the
     *  status page where the API last said it is, else status.<the site's domain>. */
    val reach by lazy {
        Reach(BuildConfig.SITE_URL, statusPrefs.getString("page", null) ?: ReachLines.statusPage(BuildConfig.SITE_URL), shared.words.status)
    }
    val api by lazy {
        val store = KeystoreTokenStore(this)
        // each call tells Reach how it went, so the app notices when Tyrebiter can't be reached
        val http = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).addInterceptor(reach.interceptor).build()
        // this phone's key for our own sign-in (X-Device), made once and kept sealed beside the session
        TyrebiterApi(BuildConfig.SITE_URL, http, auth = Auth(store), device = store.deviceKey())
    }
    val alerts by lazy { AndroidAlerts(this) }
    val member by lazy { MemberSession(api, alerts, BuildConfig.VERSION_NAME) }

    override fun onCreate() {
        super.onCreate()
        Push.start(this)
    }
}
