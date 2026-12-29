package au.com.tyrebiter.app.ui

import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Matrix
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.util.Size
import android.view.Surface
import androidx.activity.compose.LocalActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import au.com.tyrebiter.app.data.Capture
import au.com.tyrebiter.app.data.CaptureLimits
import au.com.tyrebiter.app.data.LapHint
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Sides
import au.com.tyrebiter.app.data.SpinMakeWords
import au.com.tyrebiter.app.data.WordSet
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

// Taking a listing's 360° spin with this device (build 17; register section 121): how it's done, the camera with which way to go
// and what's been taken, and a look at it before it's used. What's taken when is SpinTaker's; sending it is SpinWork's.

/** What a spin's to be taken of: one of the business's listings, or something that isn't listed yet, by its stock number. */
data class SpinOf(val lot: Long?, val title: String, val stock: String?)

/** What they chose of a spin once they'd looked at it: its pictures from the view it opens on, and the ticks. */
class SpinTaken(val pictures: List<File>, val reverse: Boolean, val blur: Boolean)

/**
 * Taking a spin, over the whole screen. [folder]: an empty one for its pictures. [use] keeps it to be sent, or throws when
 * there's no room for it. [blur]: whether its background's to be blurred to start with, or null when it can't be.
 */
@Composable
fun SpinCameraDialog(of: SpinOf, blur: Boolean?, folder: () -> File, shared: Shared, use: suspend (SpinTaken) -> Unit, close: () -> Unit) {
    val context = LocalContext.current
    val w = shared.words.spinMake
    val rules = remember { Capture(w.limits) }
    val access = rememberCameraAccess()
    val camera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA) }
    val sensors = remember { Motion.can(context) }
    var turntable by rememberSaveable { mutableStateOf(false) }
    var taker by remember { mutableStateOf<SpinTaker?>(null) }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false)) {
        val now = taker
        when {
            now == null -> SpinHow(
                of, w, camera, sensors, turntable, { turntable = it }, access.allowed, access.refused,
                settings = { access.settings(it) }, open = { access.use { taker = SpinTaker(rules, turntable || !sensors, folder()) } }, close = close,
            )
            now.stage != SpinTaker.Stage.Taken -> SpinCamera(now, sensors, shared) { now.cancel(); taker = null }
            else -> SpinLook(
                now.pictures, of, now.timed, blur, shared, busy, error,
                again = { error = null; taker = SpinTaker(rules, now.timed, folder()) },
                use = { taken ->
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            use(taken)
                            close()
                        } catch (_: IOException) {
                            error = w.app["notKept"]
                        } finally {
                            busy = false
                        }
                    }
                },
                close = close,
            )
        }
    }
}

/** How it's done, before the camera's opened: walking round it, or something on a turntable. */
@Composable
fun SpinHow(
    of: SpinOf, w: SpinMakeWords, camera: Boolean, sensors: Boolean, turntable: Boolean, onTurntable: (Boolean) -> Unit, allowed: Boolean, refused: Boolean,
    settings: (android.app.Activity?) -> Unit, open: () -> Unit, close: () -> Unit,
) {
    val a = w.app
    val how = a.list("how")
    val activity = LocalActivity.current
    val steps = when {
        turntable -> listOfNotNull(how.getOrNull(1), a["turntableHow"])
        sensors -> how
        else -> how.take(2) + a["steadyHow"]
    }
    Column(
        Modifier.fillMaxSize().background(C.bg).systemBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = Spread.Form.max).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(MemberWords.fill(w.page["makerTitle"], mapOf("title" to of.title)), style = T.d3, modifier = Modifier.semantics { heading() })
            if (!camera) {
                Notice(a["noCamera"])
            } else {
                ChipWrap(listOf(false to a["walk"], true to a["turntable"]), turntable, pick = onTurntable)
                Filled(C.panel, Modifier.fillMaxWidth(), gap = 12.dp) {
                    Text(a["howTitle"], style = T.title, modifier = Modifier.semantics { heading() })
                    Steps(steps)
                }
                if (refused) {
                    Notice(a["denied"])
                    PillButton(a["settings"], { settings(activity) }, Modifier.fillMaxWidth())
                } else {
                    if (!allowed) Text(a["allow"], style = T.muted)
                    PillButton(if (allowed) a["ready"] else a["allowGo"], open, Modifier.fillMaxWidth())
                }
            }
            PillButton(a["cancel"], close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        }
    }
}

/** What to do, in order. */
@Composable
fun Steps(steps: List<String>) = steps.forEachIndexed { i, step ->
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("${i + 1}.", style = T.strong, modifier = Modifier.widthIn(min = 20.dp))
        Text(step, style = T.body, modifier = Modifier.weight(1f))
    }
}

// ---- the camera

/** The device's own motion sensors: how far round it's turned altogether, and which of its sides is up. */
private class Motion(context: Context, private val moved: (round: Double, up: Sides, seconds: Double) -> Unit) : SensorEventListener {
    private val manager = context.getSystemService(SensorManager::class.java)
    private val gyroscope = manager?.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
    private val gravity = manager?.let(::upright)
    private var up = Sides(0.0, 1.0, 0.0)
    private var round = 0.0
    private var last = 0L

    fun start() {
        last = 0
        // which way is up comes first, or the first turns would be worked out from the wrong side
        gravity?.let { manager?.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
        gyroscope?.let { manager?.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
    }

    fun stop() { manager?.unregisterListener(this) }

    override fun onSensorChanged(event: SensorEvent) {
        val (x, y, z) = Triple(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble())
        if (event.sensor.type != Sensor.TYPE_GYROSCOPE) {
            up = Sides(x, y, z)
            // one that has no gyroscope still says how level it's held
            if (gyroscope == null) moved(0.0, up, 0.0)
            return
        }
        // the time between two looks; after a pause, none
        val seconds = if (last == 0L) 0.0 else ((event.timestamp - last) / 1e9).takeIf { it in 0.0..0.5 } ?: 0.0
        last = event.timestamp
        round += Capture.turned(Sides(x, y, z), up, seconds)
        moved(round, up, seconds)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    companion object {
        private fun upright(manager: SensorManager): Sensor? = manager.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)

        /** Whether this device can tell how far round someone's walked. */
        fun can(context: Context): Boolean = context.getSystemService(SensorManager::class.java)?.let { it.getDefaultSensor(Sensor.TYPE_GYROSCOPE) != null && upright(it) != null } == true
    }
}

/** The camera on the device's back: what it sees on the screen, and the very pictures the taker asks for, written as they come. */
private class Feed(private val context: Context, private val limits: CaptureLimits) {
    private val writer = Executors.newSingleThreadExecutor()
    private var camera: Camera? = null
    private var preview: Preview? = null
    private var pictures: ImageAnalysis? = null
    /** How far out a wider lens goes (0.5, say), or null when there isn't one. */
    var widest by mutableStateOf<Float?>(null)
        private set
    var wide by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    /** Whether its pictures come out wider than they're tall as the screen's turned now, whatever shape the app's window is;
     *  null until it's seen one. */
    var across by mutableStateOf<Boolean?>(null)
        private set

    suspend fun open(view: PreviewView, owner: LifecycleOwner, rotation: Int, taker: SpinTaker) {
        try {
            val provider = ProcessCameraProvider.awaitInstance(context)
            // the same shape for both, so what's on the screen is what's taken
            val shape = ResolutionSelector.Builder().setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
                .setResolutionStrategy(ResolutionStrategy(Size(1920, 1080), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build()
            val seen = Preview.Builder().setResolutionSelector(shape).setTargetRotation(rotation).build().also { it.surfaceProvider = view.surfaceProvider }
            val taken = ImageAnalysis.Builder().setResolutionSelector(shape).setTargetRotation(rotation).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            var last: Boolean? = null
            taken.setAnalyzer(writer) { image ->
                image.use {
                    val wider = (it.width > it.height) == (it.imageInfo.rotationDegrees % 180 == 0)
                    if (wider != last) {
                        last = wider
                        view.post { across = wider }
                    }
                    val n = taker.next() ?: return@use
                    val kept = runCatching { write(it, taker.file(n)) }.isSuccess
                    view.post { taker.got(n, kept) }
                }
            }
            provider.unbindAll()
            val opened = provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, seen, taken)
            camera = opened
            preview = seen
            pictures = taken
            opened.cameraInfo.zoomState.observe(owner) { z -> widest = z.minZoomRatio.takeIf { it < 0.95f } }
            opened.cameraInfo.cameraState.observe(owner) { state -> failed = state.error != null }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        }
    }

    /** The screen's turned: the pictures stay the right way up. */
    fun turned(rotation: Int) {
        preview?.targetRotation = rotation
        pictures?.targetRotation = rotation
    }

    fun lens(on: Boolean) {
        val out = widest ?: return
        wide = on
        camera?.cameraControl?.setZoomRatio(if (on) out else 1f)
    }

    fun close() {
        pictures?.clearAnalyzer()
        val done = listOfNotNull(preview, pictures).toTypedArray()
        if (done.isNotEmpty()) runCatching { ProcessCameraProvider.getInstance(context).get().unbind(*done) }
        writer.shutdown()
    }

    /** One picture, the right way up and no bigger than a spin's are, with nothing in it but the picture. */
    private fun write(image: ImageProxy, to: File) {
        val seen = image.toBitmap()
        val scale = min(1f, limits.longSide.toFloat() / max(seen.width, seen.height))
        val turn = Matrix().apply { postScale(scale, scale); postRotate(image.imageInfo.rotationDegrees.toFloat()) }
        val picture = if (turn.isIdentity) seen else Bitmap.createBitmap(seen, 0, 0, seen.width, seen.height, turn, true)
        for (quality in listOf((limits.quality * 100).roundToInt(), 65, 50)) {
            to.outputStream().use { if (!picture.compress(Bitmap.CompressFormat.JPEG, quality, it)) throw IOException("not written") }
            if (to.length() <= limits.frameBytes) return
        }
        throw IOException("too big")
    }
}

/**
 * Kept on its side while the camera's open: a spin's pictures are wider than they're tall, whatever the device's own rotation
 * lock says. The only screen in the app that asks. Where Android won't turn a big screen for an app, the camera says to turn it.
 */
@Composable
private fun KeptOnItsSide() {
    val activity = LocalActivity.current ?: return
    DisposableEffect(activity) {
        val was = activity.requestedOrientation
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose { activity.requestedOrientation = was }
    }
}

/** The camera, open: the picture, and over it what to do. It's put away whenever the app is. */
@Composable
private fun SpinCamera(taker: SpinTaker, sensors: Boolean, shared: Shared, close: () -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val view = LocalView.current
    val feel = LocalHapticFeedback.current
    val limits = taker.rules.limits
    val feed = remember(taker) { Feed(context.applicationContext, limits) }
    val seen = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FIT_CENTER } }
    val leave by rememberUpdatedState(close)
    KeptOnItsSide()
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val wide by rememberUpdatedState(feed.across ?: (maxWidth > maxHeight))
        // how the screen's turned to stay upright: asked again as it moves, since turned right over it's the same size
        var rotation by remember(maxWidth, maxHeight) { mutableIntStateOf(view.display?.rotation ?: Surface.ROTATION_0) }
        val screen by rememberUpdatedState { to: Int -> rotation = to }
        LaunchedEffect(feed) { feed.open(seen, owner, rotation, taker) }
        LaunchedEffect(feed, rotation) { feed.turned(rotation) }
        LifecycleResumeEffect(taker) {
            val motion = Motion(context) { round, up, seconds ->
                val now = view.display?.rotation ?: Surface.ROTATION_0
                screen(now)
                taker.moved(round, up, turnedBy(now), wide, seconds)
            }
            motion.start()
            onPauseOrDispose {
                motion.stop()
                if (taker.stage == SpinTaker.Stage.Counting || taker.stage == SpinTaker.Stage.Going) taker.cancel()
            }
        }
        DisposableEffect(feed) {
            view.keepScreenOn = true
            onDispose {
                view.keepScreenOn = false
                feed.close()
            }
        }
        // the time, for the clock's pictures and the countdown
        LaunchedEffect(taker) { while (true) withFrameNanos { taker.clock(it / 1e9) } }
        LaunchedEffect(taker, taker.stage) {
            while (taker.stage == SpinTaker.Stage.Counting) {
                delay(1_000)
                taker.tick()
            }
        }
        LaunchedEffect(taker.taken) { if (taker.taken > 0) feel.performHapticFeedback(HapticFeedbackType.SegmentTick) }
        AndroidView({ seen }, Modifier.fillMaxSize())
        SpinOverlay(taker, sensors, feed.widest, feed.wide, feed::lens, feed.failed, shared.words.spinMake) { leave() }
    }
}

/** A screen's turn in degrees, as the rules take it. */
private fun turnedBy(rotation: Int): Int = when (rotation) {
    Surface.ROTATION_90 -> 90
    Surface.ROTATION_180 -> 180
    Surface.ROTATION_270 -> 270
    else -> 0
}

/**
 * What's over the camera: what to do now, big enough to read at arm's length; how level it's held; the pictures taken, as a
 * ring seen from above with where they are on it; the wider lens; and Start, Stop and Cancel.
 */
@Composable
fun BoxScope.SpinOverlay(
    taker: SpinTaker, sensors: Boolean, widest: Float?, wide: Boolean, lens: (Boolean) -> Unit, failed: Boolean, w: SpinMakeWords, close: () -> Unit,
) {
    val a = w.app
    val going = taker.stage == SpinTaker.Stage.Going
    val walking = going && !taker.timed
    val says = when {
        failed -> a["cameraFailed"]
        taker.stage == SpinTaker.Stage.Counting || taker.stage == SpinTaker.Stage.Finishing -> null
        walking -> w.says[taker.hint.key]
        going -> a[if (sensors) "turning" else "walking"]
        taker.tooQuick -> a["tooQuick"]
        !taker.side -> w.says[LapHint.Side.key]
        else -> null
    }
    val wrong = failed || taker.tooQuick && !going || walking && taker.hint.wrong || !going && !taker.side
    OnBright {
        BoxWithConstraints(Modifier.fillMaxSize().systemBarsPadding().padding(16.dp)) {
            val across = maxWidth > maxHeight
            if (sensors && !failed) LevelLine(taker.tilt, taker.side && kotlin.math.abs(taker.tilt) <= taker.rules.limits.level, Modifier.align(Alignment.Center))
            Row(Modifier.align(Alignment.TopStart).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                PillButton(a["cancel"], close, kind = ButtonKind.White, height = 44.dp)
                Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) {
                    if (says != null) {
                        Text(
                            says, style = T.h, textAlign = TextAlign.Center,
                            modifier = Modifier.background(if (wrong) C.sun else Color.White, RoundedCornerShape(24.dp)).padding(horizontal = 20.dp, vertical = 11.dp)
                                .testTag("spin-says").semantics { liveRegion = LiveRegionMode.Polite },
                        )
                    }
                }
                Box(contentAlignment = Alignment.TopEnd) {
                    // as wide as Cancel where there's room, so what it says is over the middle of the picture
                    if (across) PillButton(a["cancel"], {}, Modifier.alpha(0f).clearAndSetSemantics {}, kind = ButtonKind.White, height = 44.dp, enabled = false)
                    if (widest != null && !going) LensButton(widest, wide, a["lens"], lens)
                }
            }
            if (taker.stage == SpinTaker.Stage.Counting) {
                Text(
                    taker.count.toString(), style = T.d2.copy(fontSize = 120.sp, lineHeight = 124.sp, color = Color.White),
                    modifier = Modifier.align(Alignment.Center).semantics { liveRegion = LiveRegionMode.Assertive },
                )
            }
            // Start and Stop stay where they are, under a thumb, whatever else there is to say
            if (across) ShutterRing(taker, failed, a, Modifier.align(Alignment.CenterEnd))
            Column(Modifier.align(Alignment.BottomCenter), verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (taker.enough) PillButton(a["back"], taker::stop, kind = ButtonKind.White, height = 48.dp)
                if (going) {
                    Text(
                        if (walking) MemberWords.fill(a["round"], mapOf("pct" to (taker.part * 100).toInt().toString())) else w.pictures(taker.taken),
                        style = T.strong, textAlign = TextAlign.Center,
                        modifier = Modifier.background(Color.White.copy(alpha = 0.92f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 7.dp),
                    )
                }
                if (!across) ShutterRing(taker, failed, a)
            }
        }
    }
}

/** The wider lens, on or off: "0.5×". */
@Composable
private fun LensButton(widest: Float, on: Boolean, label: String, change: (Boolean) -> Unit) {
    val zoom = "%.1f×".format(java.util.Locale.ROOT, widest)
    Box(
        Modifier.size(48.dp).background(if (on) C.sun else Color.White, CircleShape)
            .clickable(role = Role.Switch) { change(!on) }.semantics { contentDescription = MemberWords.fill(label, mapOf("zoom" to zoom)) },
        contentAlignment = Alignment.Center,
    ) { Text(zoom, style = T.strong.copy(fontSize = 15.sp), modifier = Modifier.clearAndSetSemantics { }) }
}

/** How level it's held: the ground's own line, between two marks that turn with the device, and mint while it's level enough. */
@Composable
private fun LevelLine(tilt: Double, level: Boolean, modifier: Modifier = Modifier) {
    val colour = if (level) C.mint else C.sun
    Canvas(modifier.size(240.dp).clearAndSetSemantics { }) {
        val mark = 16.dp.toPx()
        val gap = 24.dp.toPx()
        val y = size.height / 2
        val thick = 3.dp.toPx()
        drawLine(Color.White, Offset(0f, y), Offset(mark, y), thick, StrokeCap.Round)
        drawLine(Color.White, Offset(size.width - mark, y), Offset(size.width, y), thick, StrokeCap.Round)
        rotate(tilt.toFloat().coerceIn(-90f, 90f)) {
            drawLine(colour, Offset(mark + gap, y), Offset(size.width - mark - gap, y), thick, StrokeCap.Round)
        }
    }
}

/**
 * Start and Stop, in a ring of the spin's pictures as they're seen from above: what's listed in the middle, where they
 * started at the bottom, and round to the right. Each fills in as it's taken, with a dot where they are.
 */
@Composable
private fun ShutterRing(taker: SpinTaker, failed: Boolean, a: WordSet, modifier: Modifier = Modifier, size: Dp = 132.dp) {
    val going = taker.stage == SpinTaker.Stage.Going
    val ready = taker.stage == SpinTaker.Stage.Ready
    val has = taker.has
    val walking = going && !taker.timed
    val on = C.mint
    val here = Color.White
    val at = taker.lap.at
    Box(
        modifier.size(size).drawBehind {
            val middle = Offset(this.size.width / 2, this.size.height / 2)
            val out = this.size.minDimension / 2 - 5.dp.toPx()
            fun place(degrees: Double, r: Float) = (degrees * PI / 180).let { Offset(middle.x + r * sin(it).toFloat(), middle.y + r * cos(it).toFloat()) }
            drawCircle(Color.Black.copy(alpha = 0.45f), this.size.minDimension / 2, middle)
            if (!taker.timed) has.forEachIndexed { k, yes ->
                val deg = k * 360.0 / has.size
                drawLine(if (yes) on else here.copy(alpha = 0.4f), place(deg, out - 11.dp.toPx()), place(deg, out), 4.dp.toPx(), StrokeCap.Round)
            }
            if (walking) drawCircle(here, 7.dp.toPx(), place(at, out - 5.dp.toPx()))
        },
        contentAlignment = Alignment.Center,
    ) {
        val enabled = ready && !failed || going
        Box(
            Modifier.size(84.dp).background(if (going) C.badFill else if (enabled) Color.White else Color.White.copy(alpha = 0.4f), CircleShape)
                .clickable(enabled = enabled, role = Role.Button) { if (going) taker.stop() else taker.start() }.testTag("spin-go"),
            contentAlignment = Alignment.Center,
        ) { Text(if (going) a["stop"] else a["start"], style = T.strong.copy(fontSize = 18.sp, color = if (going) Color.White else C.ink)) }
    }
}

// ---- looking at it

/**
 * The spin that's just been taken, to turn before it's used: the view it opens on, which way it turns (only by the clock: a
 * walk's always right), and whether its background's blurred.
 */
@Composable
fun SpinLook(
    taken: List<File>, of: SpinOf, timed: Boolean, blur: Boolean?, shared: Shared, busy: Boolean, error: String?,
    again: () -> Unit, use: (SpinTaken) -> Unit, close: () -> Unit,
) {
    val w = shared.words.spinMake
    val p = w.page
    val pictures = rememberSpinPictures(taken)
    var frame by remember(taken) { mutableIntStateOf(0) }
    var first by remember(taken) { mutableIntStateOf(0) }
    var set by remember(taken) { mutableStateOf(false) }
    var reverse by remember(taken) { mutableStateOf(false) }
    var blurred by rememberSaveable { mutableStateOf(blur == true) }
    val controls: @Composable () -> Unit = {
        Text(p["preview"], style = T.body)
        if (pictures.count > 0 && !pictures.ready) Text(shared.words.spin("loading", mapOf("pct" to pictures.part.toString())), style = T.small)
        if (timed) CheckRow(p["otherWay"], reverse) { reverse = !reverse }
        PillButton(p["first"], { first = frame; set = true }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
        if (set && frame == first) Text(p["firstSet"], style = T.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (blur != null) {
            CheckRow(w.blur["tick"], blurred) { blurred = !blurred }
            Text(w.blur["how"], style = T.small)
        }
        error?.let { Notice(it) }
        PillButton(w.app["use"], { use(SpinTaken(Capture.startingAt(taken, first), reverse, blur != null && blurred)) }, Modifier.fillMaxWidth(), enabled = !busy)
        PillButton(w.app["again"], again, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !busy)
        TextLink(w.app["cancel"], close, colour = C.muted)
    }
    BoxWithConstraints(Modifier.fillMaxSize().background(C.bg).systemBarsPadding()) {
        Beside(maxWidth > maxHeight, {
            SpinTurn(pictures, frame, { frame = it }, reverse, of.title, shared.words, Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.field)).background(NotYet).aspectRatio(16f / 9))
        }, controls)
    }
}
