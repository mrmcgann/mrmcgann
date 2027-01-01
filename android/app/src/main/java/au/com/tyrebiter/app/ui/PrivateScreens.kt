package au.com.tyrebiter.app.ui

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.annotation.RequiresApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.Shared
import java.util.function.Consumer

/**
 * While one of the member's own screens is up (their balance, how they log in, a chat: [Route.isPrivate]): what was on it is never in the
 * picture the device keeps as the app's put away; no other app's window can be drawn over it (what's used to catch what's typed: Android 12
 * and later); and an app that reads the screen can't read this one unless it's a real aid for somebody who needs it (Android 14 and later).
 */
object PrivateWindow {
    private var on = false

    fun set(activity: Activity, now: Boolean) {
        on = now
        val window = activity.window
        if (Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(now)
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!now)
        if (Build.VERSION.SDK_INT >= 34) {
            window.decorView.setAccessibilityDataSensitive(if (now) View.ACCESSIBILITY_DATA_SENSITIVE_YES else View.ACCESSIBILITY_DATA_SENSITIVE_AUTO)
        }
    }

    /** The app's being put away, or is back: before Android 13 the only way is a window nobody can photograph, for as long as it's away
     *  (never while they're looking: they may want a picture of their own). */
    fun away(activity: Activity, gone: Boolean) {
        if (Build.VERSION.SDK_INT >= 33) return
        if (gone && on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
}

/** What's private stays private, and whether they meant to share it ([PrivateWindow], [AsksAboutSharing]). Nothing in the screenshots, which
 *  have no window of their own. */
@Composable
fun KeepPrivate(on: Boolean, shared: Shared) {
    val activity = LocalActivity.current ?: return
    DisposableEffect(activity, on) {
        PrivateWindow.set(activity, on)
        onDispose { PrivateWindow.set(activity, false) }
    }
    if (Build.VERSION.SDK_INT >= 35) AsksAboutSharing(on, activity, shared)
}

/**
 * Somebody who's rung them up and talked them into sharing their screen sees everything they do on it. So on one of their own screens they're
 * asked about it, once each time it starts.
 */
@RequiresApi(35)
@Composable
private fun AsksAboutSharing(on: Boolean, activity: Activity, shared: Shared) {
    var seen by remember { mutableStateOf(false) }
    var asked by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    DisposableEffect(activity) {
        val told = Consumer<Int> { seen = it == WindowManager.SCREEN_RECORDING_STATE_VISIBLE }
        seen = activity.windowManager.addScreenRecordingCallback(activity.mainExecutor, told) == WindowManager.SCREEN_RECORDING_STATE_VISIBLE
        onDispose { activity.windowManager.removeScreenRecordingCallback(told) }
    }
    LaunchedEffect(seen, on) {
        if (!seen) asked = false
        if (seen && on && !asked) {
            asked = true
            asking = true
        }
    }
    if (asking) RaisedDialog({ asking = false }) { SharingQuestion(shared) { asking = false } }
}

@Composable
fun SharingQuestion(shared: Shared, mine: () -> Unit) {
    Column(Modifier.background(C.bg, RoundedCornerShape(Shape.soft)).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(shared.words.label("sharingTitle"), style = T.title)
        Text(shared.words.auth("sharing"), style = T.body)
        PillButton(shared.words.label("sharingMine"), mine, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}
