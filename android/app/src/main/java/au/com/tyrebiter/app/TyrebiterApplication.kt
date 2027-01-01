package au.com.tyrebiter.app

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import au.com.tyrebiter.app.data.Auth
import au.com.tyrebiter.app.data.Copies
import au.com.tyrebiter.app.data.KeystoreSigner
import au.com.tyrebiter.app.data.KeystoreTokenStore
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ReachLines
import au.com.tyrebiter.app.data.ServerClock
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Steady
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.PhotoSizes
import au.com.tyrebiter.app.push.AndroidAlerts
import au.com.tyrebiter.app.push.Push
import au.com.tyrebiter.app.ui.FreshAsk
import au.com.tyrebiter.app.ui.MemberSession
import au.com.tyrebiter.app.ui.PhotosAgain
import au.com.tyrebiter.app.ui.SizedPhotoMapper
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import kotlinx.coroutines.flow.first
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit

/** The app's one API client and member's session, kept while the app runs (the phone turning doesn't sign anyone out). */
class TyrebiterApplication : Application(), SingletonImageLoader.Factory {
    /** The shared lists and words the app ships with. */
    val shared by lazy { assets.open("shared.json").bufferedReader().use { TyrebiterApi.json.decodeFromString(Shared.serializer(), it.readText()) } }
    /** Where this phone keeps the status page's address (what the API last said). */
    val statusPrefs by lazy { getSharedPreferences("status", Context.MODE_PRIVATE) }
    /** Whether Tyrebiter can be reached, as the app finds out from its own calls (docs/legal-basis.md section 59): the
     *  status page where the API last said it is, else status.<the site's domain>. */
    val reach by lazy {
        Reach(BuildConfig.SITE_URL, statusPrefs.getString("page", null) ?: ReachLines.statusPage(BuildConfig.SITE_URL), shared.words.status)
    }
    /** What keeps on when an answer doesn't come (src/lib/steady.ts): asking again, a press done once however often it's sent, and
     *  how old what's on the screen is. */
    val steady by lazy { Steady(shared.words.steady) }
    val api by lazy {
        val store = KeystoreTokenStore(this)
        // what time it is by our clock, as every answer says (build 25)
        val clock = ServerClock()
        // each call tells Reach how it went, so the app notices when Tyrebiter can't be reached
        val http = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS)
            .addInterceptor(reach.interceptor).addNetworkInterceptor(clock.interceptor).build()
        // this phone's name for itself (X-Device), made once and kept sealed beside the session; the key it signs with, which never
        // leaves it, so a session copied off it is no use; and the last good copy of what's for sale (never a member's own), in the
        // app's cache
        TyrebiterApi(
            BuildConfig.SITE_URL, http, auth = Auth(store), device = store.deviceKey(),
            steady = steady, copies = Copies(File(cacheDir, "copies")), away = { reach.state.value != Reach.State.Fine }, clock = clock,
            signer = KeystoreSigner(), fresh = fresh::ask,
        )
    }
    /** Asks the member to show it's them again, when the API wants that first. */
    val fresh by lazy { FreshAsk() }
    val alerts by lazy { AndroidAlerts(this) }
    /** The 360° spins taken with this device that haven't been sent yet (build 17). */
    val spins by lazy { SpinWork(this) }
    val member by lazy { MemberSession(api, alerts, BuildConfig.VERSION_NAME) }
    /** Tells us when the app crashes, or stops answering (build 28). */
    val crashes by lazy { CrashWatch(this, BuildConfig.SITE_URL, BuildConfig.VERSION_NAME) }

    override fun onCreate() {
        super.onCreate()
        // before anything that could (and never somebody's own build, which talks to the real site)
        if (!BuildConfig.DEBUG) crashes.start()
        Push.start(this)
        // the device's own word that its network has come or gone
        runCatching {
            getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = reach.network(true)
                override fun onLost(network: Network) = reach.network(false)
            })
        }
    }

    /** The app's image loader: each listing photo and store's picture asked for at the size it's drawn (SizedPhotoMapper),
     *  the way the reference site serves its photos, never as it was uploaded; and one that couldn't be had asked for again
     *  (PhotosAgain). */
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context).components {
            add(SizedPhotoMapper(shared.photos ?: PhotoSizes()))
            add(PhotosAgain { reach.state.first { it == Reach.State.Fine } })
        }.build()
}
