package au.com.tyrebiter.app.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.graphics.scale
import au.com.tyrebiter.app.data.InsideMaking
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpinInside
import au.com.tyrebiter.app.data.SpinListing
import au.com.tyrebiter.app.data.sendInside
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt

/** Why a photo can't be the inside: the key of its words (notPanorama, tooSmall, tooBig, unreadable). */
private class InsideProblem(val key: String) : Exception(key)

/** A 360° photo ready to send: its two pictures, and as it's looked round here. */
private class Panorama(val large: ByteArray, val small: ByteArray, val view: SpinInside)

/**
 * A photo from a 360° camera made ready on this device (the website's insidePictures()): checked, drawn afresh at the two sizes
 * every inside is, with nothing in either but the picture. Both are kept in the app's cache only while they're looked at.
 */
private suspend fun panorama(context: Context, uri: Uri, m: InsideMaking): Panorama = withContext(Dispatchers.Default) {
    val photo = try {
        decoded(context, uri, m)
    } catch (e: InsideProblem) {
        throw e
    } catch (_: OutOfMemoryError) {
        throw InsideProblem("unreadable")
    } catch (_: Exception) {
        throw InsideProblem("unreadable")
    }
    val large = jpeg(photo, m.qualities, m.largeBytes) ?: throw InsideProblem("tooBig")
    val small = jpeg(photo.scale(m.smallWidth, m.smallHeight), m.qualities, m.smallBytes) ?: throw InsideProblem("tooBig")
    val folder = File(context.cacheDir, "inside").apply { deleteRecursively(); mkdirs() }
    val name = System.currentTimeMillis()
    val files = listOf("$name-large.jpg" to large, "$name-small.jpg" to small).map { (n, bytes) -> File(folder, n).apply { writeBytes(bytes) } }
    Panorama(large, small, SpinInside("file://${files[0].path}", "file://${files[1].path}", 0))
}

/** The photo at the size it's kept, however big the camera made it. */
private fun decoded(context: Context, uri: Uri, m: InsideMaking): Bitmap {
    if (Build.VERSION.SDK_INT >= 28) {
        var problem: String? = null
        val photo = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            problem = m.problem(info.size.width, info.size.height)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            if (problem == null) decoder.setTargetSize(m.width, m.height) else decoder.setTargetSize(1, 1)
        }
        problem?.let { throw InsideProblem(it) }
        return photo
    }
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, size) }
    m.problem(size.outWidth, size.outHeight)?.let { throw InsideProblem(it) }
    var sample = 1
    while (size.outWidth / (sample * 2) >= m.width) sample *= 2
    val photo = context.contentResolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) } ?: throw InsideProblem("unreadable")
    return photo.scale(m.width, m.height)
}

/** A JPEG small enough to send, at the best of the qualities that is, or null when none are. */
private fun jpeg(picture: Bitmap, qualities: List<Double>, most: Int): ByteArray? = qualities.firstNotNullOfOrNull { q ->
    ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.JPEG, (q * 100).roundToInt(), it) }.toByteArray().takeIf { it.size <= most }
}

/** Adding a listing's inside, or another in its place: a 360° photo chosen from this device, looked round and faced the way it's
 *  to start, then sent. (The website's InsideMaker.) */
@Composable
fun InsideMaker(l: SpinListing, model: SpinsModel, shared: Shared, close: () -> Unit) {
    val w = shared.words.spinMake
    val i = w.insides
    val member = LocalMember.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var photo by remember { mutableStateOf<Panorama?>(null) }
    var reading by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf<Float?>(null) }
    var heading by remember { mutableStateOf(0) }
    var set by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            error = null
            reading = true
            photo = null
            try {
                photo = panorama(context, uri, w.inside)
                heading = 0
                set = false
            } catch (e: InsideProblem) {
                error = i[e.key]
            } finally {
                reading = false
            }
        }
    }
    val choose = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    Dialog(onDismissRequest = { if (sent == null) close() }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false)) {
        val p = photo
        if (p == null) InsideHow(l.title, reading, error, shared, choose, close)
        else {
            val looking = rememberLooking(p.view, shared)
            InsideLooked(p.view, l.title, looking, set, sent, error, shared, {
                heading = looking.heading
                set = true
            }, {
                scope.launch {
                    error = null
                    sent = 0f
                    try {
                        model.api.sendInside(l.id, heading, p.large, p.small) { gone -> sent = gone }
                        model.load()
                        model.said = SpinsModel.Said(l.id, SpinsModel.Part.Inside, Say(true, i[if (l.spin != null) "saved" else "savedNoSpin"]))
                        close()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = member.words(e)
                    } finally {
                        sent = null
                    }
                }
            }, choose, close)
        }
    }
}

/** How to take one, and choosing it. */
@Composable
fun InsideHow(title: String, reading: Boolean, error: String?, shared: Shared, choose: () -> Unit, close: () -> Unit) {
    val i = shared.words.spinMake.insides
    Column(
        Modifier.fillMaxSize().background(C.bg).systemBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = Spread.Form.max).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(MemberWords.fill(i["makerTitle"], mapOf("title" to title)), style = T.d3, modifier = Modifier.semantics { heading() })
            Text(i["lede"], style = T.muted)
            Filled(C.panel, Modifier.fillMaxWidth(), gap = 12.dp) {
                Text(i["howTitle"], style = T.title, modifier = Modifier.semantics { heading() })
                Steps(i.list("how"))
            }
            error?.let { Notice(it) }
            PillButton(if (reading) i["reading"] else i["choose"], choose, Modifier.fillMaxWidth(), enabled = !reading)
            PillButton(i["cancel"], close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        }
    }
}

/** The photo looked round before it's sent, and which way it starts facing. */
@Composable
private fun InsideLooked(
    inside: SpinInside, title: String, looking: InsideLooking, set: Boolean, sent: Float?, error: String?, shared: Shared,
    startHere: () -> Unit, save: () -> Unit, another: () -> Unit, close: () -> Unit,
) {
    val i = shared.words.spinMake.insides
    val pane: @Composable (Modifier) -> Unit = { m -> InsidePane(inside, title, shared, m.clip(RoundedCornerShape(Shape.field)), looking, bare = true) }
    val controls: @Composable () -> Unit = {
        Text(i["preview"], style = T.body)
        PillButton(i["startHere"], startHere, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = sent == null)
        if (set) Text(i["startSet"], style = T.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        error?.let { Notice(it) }
        if (sent != null) {
            Text(MemberWords.fill(i["saving"], mapOf("pct" to minOf(99, (sent * 100).toInt()).toString())), style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            LinearProgressIndicator(progress = { sent }, Modifier.fillMaxWidth(), color = C.blue, trackColor = C.panel2)
        } else {
            PillButton(i["save"], save, Modifier.fillMaxWidth())
            PillButton(i["another"], another, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
            TextLink(i["cancel"], close, colour = C.muted)
        }
    }
    // beside the photo in a wide window, under it otherwise: the photo's the same one either way, so it isn't read again
    BoxWithConstraints(Modifier.fillMaxSize().background(C.bg).systemBarsPadding()) {
        val across = maxWidth > maxHeight
        Beside(across, { pane(if (across) Modifier.fillMaxHeight() else Modifier.fillMaxWidth().aspectRatio(4f / 3)) }, controls)
    }
}

/** Two parts of a dialog over the whole screen: side by side when it's wider than it's tall, else one under the other. Both stay
 *  as they are when it's turned. */
@Composable
fun Beside(across: Boolean, first: @Composable () -> Unit, second: @Composable () -> Unit) {
    val one = remember { androidx.compose.runtime.movableContentOf<@Composable () -> Unit> { it() } }
    if (across) {
        Row(Modifier.fillMaxSize().padding(horizontal = Shape.gutter, vertical = 16.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            Box(Modifier.weight(1.5f).fillMaxHeight(), contentAlignment = Alignment.Center) { one(first) }
            Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) { second() }
        }
    } else {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.widthIn(max = Spread.Page.max), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                one(first)
                second()
            }
        }
    }
}
