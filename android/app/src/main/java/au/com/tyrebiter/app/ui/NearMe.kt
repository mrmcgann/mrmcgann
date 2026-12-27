package au.com.tyrebiter.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.util.Consumer
import au.com.tyrebiter.app.data.Place
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.nearestPlace
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** Location's off on the phone, or not allowed for Tyrebiter: the member can turn it on in Settings. */
class NearMeOff : Exception("location off")

/** The phone couldn't say where it is (no signal, or too long). */
class NearMeFailed : Exception("no location")

/**
 * Pick-up near me (migration 125; docs/legal-basis.md section 73: the reference site's "Pickup near me", in its apps): where the
 * phone is, roughly and just once, to its nearest suburb (POST /api/places/nearest). Android's approximate location only
 * (ACCESS_COARSE_LOCATION, asked the first time it's tapped), one fix from the fused or network provider, never followed
 * or kept; the data layer rounds it to two decimal places before it leaves the phone. Made by [rememberNearMe] where an
 * activity can ask for the permission (never in the screenshots, which draw the button without it).
 */
class NearMe internal constructor(
    private val context: Context,
    private val api: TyrebiterApi,
    private val ask: (String) -> Unit,
    private val answers: Answers,
) {
    /** The permission's answer, from the activity's launcher. */
    class Answers {
        internal var waiting: CompletableDeferred<Boolean>? = null
        internal fun answered(granted: Boolean) {
            waiting?.complete(granted)
            waiting = null
        }
    }

    /** The suburb nearest where the phone is, or why not ([NearMeOff], [NearMeFailed], or the API's words). */
    suspend fun find(): Place {
        if (!allowed()) {
            val waiting = CompletableDeferred<Boolean>()
            answers.waiting?.complete(false)
            answers.waiting = waiting
            ask(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (!waiting.await()) throw NearMeOff()
        }
        val (lat, lng) = locate()
        return api.nearestPlace(lat, lng)
    }

    /** Tyrebiter's page in the phone's settings (where its location is turned on), or Location itself when that's off. */
    fun settings() {
        val manager = context.getSystemService(LocationManager::class.java)
        val intent = if (manager != null && !LocationManagerCompat.isLocationEnabled(manager)) Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
        else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    private fun allowed(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    // the permission's checked by find() just before, and a refusal after that is a SecurityException (caught as off)
    @SuppressLint("MissingPermission")
    private suspend fun locate(): Pair<Double, Double> {
        val manager = context.getSystemService(LocationManager::class.java) ?: throw NearMeFailed()
        if (!allowed() || !LocationManagerCompat.isLocationEnabled(manager)) throw NearMeOff()
        val provider = when {
            Build.VERSION.SDK_INT >= 31 && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER) -> LocationManager.FUSED_PROVIDER
            manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> throw NearMeFailed()
        }
        val fix = try {
            withTimeoutOrNull(15_000) {
                suspendCancellableCoroutine<Location?> { done ->
                    val signal = CancellationSignal()
                    done.invokeOnCancellation { signal.cancel() }
                    LocationManagerCompat.getCurrentLocation(manager, provider, signal, ContextCompat.getMainExecutor(context), Consumer { found: Location? ->
                        if (done.isActive) done.resume(found)
                    })
                }
            }
        } catch (_: SecurityException) {
            throw NearMeOff()
        }
        return fix?.let { it.latitude to it.longitude } ?: throw NearMeFailed()
    }
}

/** Pick-up near me for this screen, with its permission asked through the activity. */
@Composable
fun rememberNearMe(api: TyrebiterApi): NearMe {
    val context = LocalContext.current.applicationContext
    val answers = remember { NearMe.Answers() }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> answers.answered(granted) }
    return remember(api, launcher) { NearMe(context, api, { launcher.launch(it) }, answers) }
}
