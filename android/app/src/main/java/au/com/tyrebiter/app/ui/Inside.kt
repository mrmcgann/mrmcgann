package au.com.tyrebiter.app.ui

import android.graphics.Bitmap
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.GLUtils
import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.foundation.layout.BoxWithConstraints
import au.com.tyrebiter.app.data.Inside
import au.com.tyrebiter.app.data.InsideLook
import au.com.tyrebiter.app.data.ListingSpot
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpinInside
import au.com.tyrebiter.app.data.aim
import coil3.SingletonImageLoader
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.size.Size
import coil3.toBitmap
import kotlinx.coroutines.delay
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.roundToInt

/** The program the graphics card runs: the website's (web/src/app/shared/inside-view.ts), word for word. One triangle over
 *  the whole view, and for each point on it the way it looks (up, then round), as a place on the 360° photo: its middle
 *  straight ahead, its left and right edges behind, its width wrapping round. */
private const val INSIDE_VERTEX = "attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.0,1.0);}"
private const val INSIDE_FRAGMENT = """#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;uniform sampler2D t;uniform vec2 f;uniform float yaw;uniform float pitch;
void main(){
  vec3 d=normalize(vec3(v.x*f.x,v.y*f.y,-1.0));
  float cp=cos(pitch),sp=sin(pitch);
  d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
  float cy=cos(yaw),sy=sin(yaw);
  d=vec3(d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy);
  gl_FragColor=texture2D(t,vec2(0.5+atan(d.x,-d.z)/6.28318531,0.5-asin(clamp(d.y,-1.0,1.0))/3.14159265));
}"""

/**
 * The graphics card's side of the inside (OpenGL ES 2, on its own thread): the program, the photo on it, and drawing it
 * each time it's asked (never on a timer). It says how big a picture the card takes (most), so the larger or the smaller
 * is loaded, and keeps the photo, so it's put back if the drawing surface is made again (the phone went to sleep).
 */
class InsideRenderer(private val most: (Int) -> Unit) : GLSurfaceView.Renderer {
    /** where it's looking: set on the main thread, read on the card's */
    @Volatile var look = InsideLook(0.0, 0.0, 75.0)
    private var bitmap: Bitmap? = null
    private var program = 0
    private var texture = 0
    private var width = 1
    private var height = 1
    private val triangle: FloatBuffer = ByteBuffer.allocateDirect(6 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        .apply { put(floatArrayOf(-1f, -1f, 3f, -1f, -1f, 3f)); position(0) }

    /** The photo, on the card's thread (GLSurfaceView.queueEvent). */
    fun show(photo: Bitmap) {
        bitmap = photo
        upload()
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        program = link()
        texture = 0
        val most = IntArray(1)
        GLES20.glGetIntegerv(GLES20.GL_MAX_TEXTURE_SIZE, most, 0)
        Handler(Looper.getMainLooper()).post { most(most[0]) }
        upload()
    }

    override fun onSurfaceChanged(gl: GL10?, w: Int, h: Int) {
        width = w.coerceAtLeast(1)
        height = h.coerceAtLeast(1)
        GLES20.glViewport(0, 0, width, height)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES20.glClearColor(0.12f, 0.12f, 0.13f, 1f)
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
        if (program == 0 || texture == 0) return
        val l = look
        val (fx, fy) = Inside.focal(l.fov, width.toDouble(), height.toDouble())
        GLES20.glUseProgram(program)
        val at = GLES20.glGetAttribLocation(program, "p")
        GLES20.glEnableVertexAttribArray(at)
        GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, triangle)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
        GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "t"), 0)
        GLES20.glUniform2f(GLES20.glGetUniformLocation(program, "f"), fx.toFloat(), fy.toFloat())
        GLES20.glUniform1f(GLES20.glGetUniformLocation(program, "yaw"), Math.toRadians(l.yaw).toFloat())
        GLES20.glUniform1f(GLES20.glGetUniformLocation(program, "pitch"), Math.toRadians(l.pitch).toFloat())
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3)
    }

    private fun upload() {
        val photo = bitmap ?: return
        if (program == 0) return
        if (texture != 0) GLES20.glDeleteTextures(1, intArrayOf(texture), 0)
        val ids = IntArray(1)
        GLES20.glGenTextures(1, ids, 0)
        texture = ids[0]
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texture)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_REPEAT)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, photo, 0)
    }

    private fun compile(type: Int, source: String): Int {
        val shader = GLES20.glCreateShader(type)
        GLES20.glShaderSource(shader, source)
        GLES20.glCompileShader(shader)
        val ok = IntArray(1)
        GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, ok, 0)
        if (ok[0] == 0) {
            GLES20.glDeleteShader(shader)
            return 0
        }
        return shader
    }

    private fun link(): Int {
        val vertex = compile(GLES20.GL_VERTEX_SHADER, INSIDE_VERTEX)
        val fragment = compile(GLES20.GL_FRAGMENT_SHADER, INSIDE_FRAGMENT)
        if (vertex == 0 || fragment == 0) return 0
        val p = GLES20.glCreateProgram()
        GLES20.glAttachShader(p, vertex)
        GLES20.glAttachShader(p, fragment)
        GLES20.glLinkProgram(p)
        val ok = IntArray(1)
        GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
        return if (ok[0] == 0) 0 else p
    }
}

/** Where the inside's being looked at: held by what shows it, when that needs to know (where it starts facing, a hotspot's place). */
class InsideLooking(start: InsideLook) {
    var look by mutableStateOf(start)
    /** Which way that is, in whole degrees round from the photo's middle, as where it starts facing is kept. */
    val heading: Int get() = (((look.yaw % 360.0) + 360.0) % 360.0).roundToInt() % 360
}

@Composable
fun rememberLooking(inside: SpinInside, shared: Shared): InsideLooking =
    remember(inside.url, inside.heading) { InsideLooking(Inside.start(inside.heading.toDouble(), shared.words.insides)) }

/**
 * A listing's 360° photo of the inside (migration 136), the interior spin, in its spin's viewer: looked round by
 * dragging, pinched to zoom (or the zoom buttons), by TalkBack (a slider saying where it's facing), or "Look round"
 * (never on its own). It starts facing the business's front. The larger picture loads where the graphics card takes it,
 * else the smaller. The screenshots draw it without a graphics card (LocalInspectionMode), so none of it is called there.
 * [bare]: only the photo and its dots (a business making it or its hotspots has the rest beside it), and [tapped] is where on
 * the photo it's tapped.
 */
@Composable
fun InsidePane(
    inside: SpinInside, title: String, shared: Shared, modifier: Modifier = Modifier, looking: InsideLooking = rememberLooking(inside, shared),
    spots: List<ListingSpot> = inside.spots, bare: Boolean = false, tapped: ((Double, Double) -> Unit)? = null,
) {
    val context = LocalContext.current
    val still = LocalInspectionMode.current
    val words = shared.words
    val rules = words.insides
    var look by looking::look
    var moved by remember { mutableStateOf(false) }
    var playing by remember { mutableStateOf(false) }
    var ready by remember(inside.url) { mutableStateOf(false) }
    var failed by remember(inside.url) { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var most by remember { mutableIntStateOf(0) }
    val renderer = remember { InsideRenderer { most = it } }
    var surface by remember { mutableStateOf<GLSurfaceView?>(null) }
    var openSpot by remember(inside.url) { mutableStateOf<Int?>(null) }
    var dotsShown by remember { mutableStateOf(true) }
    // a hotspot from the list: turned to face it, and its card opened (again, closed)
    val pick: (ListingSpot) -> Unit = { s ->
        playing = false
        if (openSpot == s.id) {
            openSpot = null
        } else {
            val yaw = s.yaw
            val pitch = s.pitch
            if (yaw != null && pitch != null) {
                val round = (((yaw - look.yaw) % 360.0 + 540.0) % 360.0) - 180.0
                look = Inside.turn(look, round, pitch - look.pitch, rules)
                moved = true
            }
            openSpot = s.id
        }
    }

    val tap by rememberUpdatedState(tapped)

    LaunchedEffect(inside.url, most, attempt) {
        if (most == 0 || still) return@LaunchedEffect
        failed = false
        val url = if (most >= 4096 || inside.small.isBlank()) inside.url else inside.small
        val request = ImageRequest.Builder(context).data(url).size(Size.ORIGINAL).allowHardware(false).memoryCachePolicy(CachePolicy.DISABLED).build()
        val photo = (SingletonImageLoader.get(context).execute(request) as? SuccessResult)?.image?.toBitmap()
        if (photo == null) {
            failed = true
            return@LaunchedEffect
        }
        surface?.queueEvent { renderer.show(photo) }
        surface?.requestRender()
        ready = true
    }
    LaunchedEffect(playing) {
        // turning slowly to the right, until stopped
        while (playing) {
            delay(33)
            look = Inside.turn(look, 0.5, 0.0, rules)
        }
    }
    SideEffect {
        renderer.look = look
        surface?.requestRender()
    }

    val facing = Inside.facing(look.yaw, inside.heading.toDouble())
    Box(modifier.fillMaxSize().background(Color(0xFF1F1F22))) {
        if (!still) {
            AndroidView(
                factory = { ctx ->
                    GLSurfaceView(ctx).apply {
                        setEGLContextClientVersion(2)
                        preserveEGLContextOnPause = true
                        setRenderer(renderer)
                        renderMode = GLSurfaceView.RENDERMODE_WHEN_DIRTY
                    }.also { surface = it }
                },
                modifier = Modifier.fillMaxSize(),
            )
        }
        Box(
            Modifier.fillMaxSize()
                .pointerInput(ready) {
                    if (!ready) return@pointerInput
                    detectTransformGestures { _, pan, zoom, _ ->
                        playing = false
                        if (pan.getDistance() > 0.5f) moved = true
                        var next = Inside.drag(look, pan.x.toDouble(), pan.y.toDouble(), size.width.toDouble(), size.height.toDouble(), rules)
                        if (zoom != 1f) next = Inside.zoom(next, zoom.toDouble(), rules)
                        look = next
                    }
                }
                .pointerInput(ready, tapped != null) {
                    if (!ready || tapped == null) return@pointerInput
                    detectTapGestures { at ->
                        val (yaw, pitch) = Inside.aim(at.x.toDouble(), at.y.toDouble(), look, size.width.toDouble(), size.height.toDouble(), rules)
                        tap?.invoke(yaw, pitch)
                    }
                }
                .semantics {
                    contentDescription = words.spin("insideLabel", mapOf("title" to title))
                    stateDescription = Inside.facingLine(facing.toDouble(), words)
                    progressBarRangeInfo = ProgressBarRangeInfo(facing.toFloat(), 0f..359f)
                    setProgress { target ->
                        if (!ready) return@setProgress false
                        look = look.copy(yaw = Inside.start(inside.heading + target.toDouble(), rules).yaw)
                        true
                    }
                },
        )
        if (ready && dotsShown && !still && spots.isNotEmpty()) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val w = maxWidth.value.toDouble()
                val h = maxHeight.value.toDouble()
                SpotDots(spots.mapIndexedNotNull { n, s ->
                    if (s.yaw == null || s.pitch == null) null
                    else Inside.project(s.yaw, s.pitch, look, w, h)?.let { (x, y) -> SpotPlaced(s, n + 1, x / w, y / h) }
                }, openSpot, if (bare) null else ({ playing = false; openSpot = it.id }))
            }
        }
        if (ready && !bare && spots.isNotEmpty()) {
            Column(Modifier.align(Alignment.TopCenter).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                SpotBar(spots, words.spots, words.spots.word("inside"), openSpot, dotsShown, { dotsShown = it }, pick)
                spots.firstOrNull { it.id == openSpot }?.let { SpotCard(it, words.spots, { openSpot = null }, Modifier.padding(horizontal = 16.dp), words.video) }
            }
        }
        val note = when {
            failed -> null
            !ready -> words.spin("insideLoading")
            !moved && !bare -> words.spin("insideHint")
            else -> null
        }
        if (failed) {
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(words.spin("insideFailed"), style = T.body.copy(color = Color.White))
                PillButton(words.spin("insideAgain"), { attempt += 1 }, kind = ButtonKind.White, height = 40.dp)
            }
        } else if (note != null) {
            Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 84.dp).heightIn(min = 34.dp).background(Color.White.copy(alpha = 0.92f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 8.dp)) {
                Text(note, style = T.strong)
            }
        }
        if (ready && !bare) {
            PillButton(if (playing) words.spin("stopLooking") else words.spin("lookRound"), { moved = true; playing = !playing }, Modifier.align(Alignment.BottomStart).padding(16.dp), kind = ButtonKind.White, height = 40.dp)
            Column(Modifier.align(Alignment.BottomEnd).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                ZoomButton("+", words.spin("zoomIn")) { moved = true; look = Inside.zoom(look, 1.25, rules) }
                ZoomButton("−", words.spin("zoomOut")) { moved = true; look = Inside.zoom(look, 0.8, rules) }
            }
        }
    }
}

@Composable
private fun ZoomButton(label: String, name: String, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).background(Color.White, CircleShape).clickable(role = Role.Button, onClickLabel = name, onClick = onClick).semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = T.strong.copy(fontSize = 22.sp, fontWeight = FontWeight.Bold))
    }
}
