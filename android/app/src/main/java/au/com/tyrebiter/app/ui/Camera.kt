package au.com.tyrebiter.app.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import au.com.tyrebiter.app.data.Shared
import java.io.File

/**
 * Whether the app may use the camera, asked as someone goes to use it. Taking a listing's 360° spin (build 17) uses the camera
 * itself, so the app names the permission, and because it does, Android asks for it before the camera app is opened for a photo
 * too: every photo taken in the app goes through here ([rememberShot]).
 */
class CameraAccess(private val context: Context, private val asked: () -> Unit) {
    var allowed by mutableStateOf(now())
        private set
    /** They've said no for good: only this device's settings can change it. */
    var refused by mutableStateOf(false)
    private var then: (() -> Unit)? = null

    private fun now() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    /** Back in the app, maybe from its settings. */
    fun look() {
        allowed = now()
        if (allowed) refused = false
    }

    /** Uses it: straight away, or once they've said it's fine. */
    fun use(what: () -> Unit) {
        look()
        if (allowed) return what()
        then = what
        asked()
    }

    /** What they said; [again]: whether Android would ask them another time. */
    fun answered(yes: Boolean, again: Boolean) {
        allowed = yes
        refused = !yes && !again
        then.takeIf { yes }?.invoke()
        then = null
    }

    fun settings(activity: Activity?) {
        activity?.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
    }
}

@Composable
fun rememberCameraAccess(): CameraAccess {
    val context = LocalContext.current.applicationContext
    val activity = LocalActivity.current
    val answer = remember { object { var said: (Boolean) -> Unit = {} } }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { answer.said(it) }
    val access = remember(launcher) { CameraAccess(context) { runCatching { launcher.launch(Manifest.permission.CAMERA) } } }
    answer.said = { yes -> access.answered(yes, activity != null && ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.CAMERA)) }
    LifecycleResumeEffect(access) {
        access.look()
        onPauseOrDispose { }
    }
    return access
}

/** They can't use the camera until it's turned on in this device's settings: says so, and opens them. */
@Composable
fun CameraRefused(access: CameraAccess, shared: Shared) {
    if (!access.refused) return
    val activity = LocalActivity.current
    val w = shared.words.spinMake.app
    SheetDialog(w["allowGo"], { access.refused = false }) {
        Text(w["denied"], style = T.body)
        PillButton(w["settings"], { access.refused = false; access.settings(activity) }, Modifier.fillMaxWidth())
    }
}

/**
 * Takes a photo with this device's own camera app, into [name] in the app's cache: null where there's no camera. [taken] is
 * given the photo's address, its file (to be deleted once it's been read), and whether one was taken.
 */
@Composable
fun rememberShot(name: String, shared: Shared, taken: (Uri, File, Boolean) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    val file = remember(name) { File(context.cacheDir, "camera").apply { mkdirs() }.resolve(name) }
    val shot = remember(file) { FileProvider.getUriForFile(context, "${context.packageName}.photos", file) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> taken(shot, file, ok) }
    val access = rememberCameraAccess()
    val has = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    CameraRefused(access, shared)
    return if (has) ({ access.use { runCatching { camera.launch(shot) } } }) else null
}
