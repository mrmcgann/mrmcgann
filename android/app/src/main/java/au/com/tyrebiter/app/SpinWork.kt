package au.com.tyrebiter.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.core.content.edit
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import au.com.tyrebiter.app.data.ApiSpinPost
import au.com.tyrebiter.app.data.Connection
import au.com.tyrebiter.app.data.SpinSender
import au.com.tyrebiter.app.data.SpinStore
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The 360° spins taken with this device that haven't been sent (build 17), and sending them: by Android's own background work,
 * so they go once there's a connection (or Wi-Fi, if that's what they choose), whether or not the app's open. The spins and
 * which goes next are [SpinSender]'s; the camera is ui/SpinCamera.kt.
 */
class SpinWork(private val app: TyrebiterApplication) {
    private val prefs = app.getSharedPreferences("spins", Context.MODE_PRIVATE)
    /** The app's own files, never its cache: they aren't anywhere else until they've been sent. */
    val store = SpinStore(File(app.filesDir, "spins"))
    val sender = SpinSender(store, ApiSpinPost(app.api), ::connection) { wifiOnly }

    /** Spins only go on Wi-Fi, on this device (they're 5 to 10 MB each). */
    var wifiOnly: Boolean
        get() = prefs.getBoolean("wifi", false)
        set(on) {
            prefs.edit { putBoolean("wifi", on) }
            send()
        }

    /** Whether there's a connection now, and whether it costs nothing to use. */
    fun connection(): Connection = app.getSystemService(ConnectivityManager::class.java).let { of(it.getNetworkCapabilities(it.activeNetwork)) }

    private fun of(can: NetworkCapabilities?) = Connection(
        online = can?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true,
        wifi = can?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true,
    )

    /** The connection as it comes and goes, while a screen's showing what waits for it. */
    fun connections(): Flow<Connection> = callbackFlow {
        val manager = app.getSystemService(ConnectivityManager::class.java)
        val watch = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) { trySend(of(networkCapabilities)) }
            override fun onLost(network: Network) { trySend(Connection(online = false, wifi = false)) }
        }
        trySend(connection())
        manager.registerDefaultNetworkCallback(watch)
        awaitClose { manager.unregisterNetworkCallback(watch) }
    }

    /** Sends what's waiting as soon as there's the connection it needs. One being sent now (or the run this is [after]) is left
     *  to finish first. */
    fun send(after: Boolean = false) {
        val wifi = wifiOnly && sender.waiting.value.none { it.now }
        val request = OneTimeWorkRequestBuilder<SpinWorker>()
            .setConstraints(Constraints(requiredNetworkType = if (wifi) NetworkType.UNMETERED else NetworkType.CONNECTED))
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
        WorkManager.getInstance(app).enqueueUniqueWork("spins", if (after || sender.now.value != null) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.REPLACE, request)
    }

    /** Looks again in an hour whether something's been listed that a spin's waiting for. */
    internal fun lookLater() {
        val request = OneTimeWorkRequestBuilder<SpinWorker>().setInitialDelay(1, TimeUnit.HOURS).setConstraints(Constraints(requiredNetworkType = NetworkType.CONNECTED)).build()
        WorkManager.getInstance(app).enqueueUniqueWork("spins-listing", ExistingWorkPolicy.REPLACE, request)
    }

    /** The app's open, or someone's logged in: what's waiting on this device, on its way. */
    suspend fun wake() {
        sender.look()
        if (sender.waiting.value.any { !it.stopped }) send()
    }
}

/** One run of sending what's waiting. */
class SpinWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val spins = (applicationContext as TyrebiterApplication).spins
        when (spins.sender.run()) {
            SpinSender.End.Later -> return Result.retry()
            SpinSender.End.Wifi -> spins.send(after = true)
            SpinSender.End.Listing -> spins.lookLater()
            SpinSender.End.Done -> Unit
        }
        return Result.success()
    }
}
