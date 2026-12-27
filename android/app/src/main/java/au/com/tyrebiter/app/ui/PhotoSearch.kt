package au.com.tyrebiter.app.ui

import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import androidx.core.graphics.scale
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.PhotoFound
import au.com.tyrebiter.app.data.PhotoWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.photoSearch
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/** A photo search the results screen shows a line for (register section 82): the search it became, and the photo. */
data class PhotoNote(val query: String, val found: PhotoFound, val thumb: ImageBitmap?)

/** The app's last photo search, kept while it runs (its results say they're from it). */
class PhotoNotes {
    var note by mutableStateOf<PhotoNote?>(null)
}

/** This app's (none in the screenshots, unless one gives its own). */
val LocalPhotoNotes = staticCompositionLocalOf<PhotoNotes?> { null }

/**
 * Searching with a photo, kept by a ViewModel so turning the phone while Claude looks at it keeps it: the photo redrawn
 * (off the main thread), its little picture, sent once, then what it found or what went wrong in the API's words.
 */
class PhotoSearchModel(private val api: TyrebiterApi) : ViewModel() {
    var busy by mutableStateOf(false)
        private set
    var thumb by mutableStateOf<ImageBitmap?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var found by mutableStateOf<PhotoNote?>(null)
        private set
    private var job: Job? = null

    fun search(read: () -> ByteArray?, w: PhotoWords) {
        if (busy) return
        busy = true
        problem = null
        job = viewModelScope.launch {
            try {
                val jpeg = withContext(Dispatchers.Default) { read() }
                if (jpeg == null) {
                    problem = w.said["notImage"] ?: ApiFailure.FALLBACK
                    return@launch
                }
                val small = withContext(Dispatchers.Default) { thumbOf(jpeg) }
                thumb = small
                val f = api.photoSearch(jpeg)
                found = PhotoNote(f.query, f, small)
            } catch (e: ApiFailure) {
                problem = e.message
                thumb = null
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                problem = w.said["failed"] ?: ApiFailure.FALLBACK
                thumb = null
            } finally {
                busy = false
            }
        }
    }

    /** Done with (found, closed or cancelled: a search still going is stopped): ready for the next photo. */
    fun clear() {
        job?.cancel()
        job = null
        busy = false
        thumb = null
        problem = null
        found = null
    }

    companion object {
        /** The photo, small (at most 224 pixels across), for the panel and the results' line. */
        fun thumbOf(jpeg: ByteArray): ImageBitmap? {
            val b = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size) ?: return null
            val longest = max(b.width, b.height)
            val s = if (longest > 224) 224.0 / longest else 1.0
            return b.scale((b.width * s).roundToInt().coerceAtLeast(1), (b.height * s).roundToInt().coerceAtLeast(1)).asImageBitmap()
        }
    }
}

/**
 * Search with a photo over the whole screen, the way the reference site's app's search by photo works: "Take a photo" (the
 * camera writes it into the app's own cache, where it's read once and deleted) or "Choose a photo" (the system's photo
 * picker: no permission), redrawn here as a JPEG at most 1,568 pixels across and sent once; found, its search opens and
 * its results say they're from the photo.
 */
@Composable
fun PhotoSearchDialog(api: TyrebiterApi, shared: Shared, nav: Nav, close: () -> Unit) {
    val w = shared.words.photo
    val model = viewModel(key = "photo-search") { PhotoSearchModel(api) }
    val notes = LocalPhotoNotes.current
    val context = LocalContext.current
    val app = context.applicationContext
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) model.search({ redrawn(app, uri, w.limits.side) }, w)
    }
    val shotFile = remember { File(context.cacheDir, "camera").apply { mkdirs() }.resolve("search.jpg") }
    val shot = remember { FileProvider.getUriForFile(context, "${context.packageName}.photos", shotFile) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        if (ok) model.search({ redrawn(app, shot, w.limits.side).also { shotFile.delete() } }, w) else shotFile.delete()
    }
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    val found = model.found
    LaunchedEffect(found) {
        if (found != null) {
            notes?.note = found
            model.clear()
            close()
            nav.open(found.found.href)
        }
    }
    Dialog(onDismissRequest = { model.clear(); close() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        PhotoSearchPanel(
            w, model.busy, model.thumb, model.problem,
            take = if (hasCamera) ({ runCatching { camera.launch(shot) } }) else null,
            choose = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            privacy = { model.clear(); close(); nav.go(Route.Legal("privacy")) },
            close = { model.clear(); close() },
        )
    }
}

/**
 * The panel as it's drawn (the screenshots draw it on its own): what it does, the photo's choices and how to take a good
 * one, that the photo goes to Claude and isn't kept (before anything's chosen), the photo while Claude looks at it, and
 * what went wrong with another try.
 */
@Composable
fun PhotoSearchPanel(
    w: PhotoWords, busy: Boolean, thumb: ImageBitmap?, problem: String?,
    take: (() -> Unit)?, choose: () -> Unit, privacy: () -> Unit, close: () -> Unit,
) {
    Column(Modifier.fillMaxSize().background(Color.White)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = w["close"], onClick = close).semantics { contentDescription = w["close"] },
                contentAlignment = Alignment.Center,
            ) { Glyph(Ico.Close, size = 18.dp, color = C.muted) }
            Text(w["title"], style = T.title, modifier = Modifier.weight(1f).padding(horizontal = 4.dp).semantics { heading() })
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            if (busy) {
                Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    thumb?.let { Image(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(160.dp).clip(RoundedCornerShape(22.dp))) }
                    Row(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator(Modifier.size(22.dp), color = C.blue, strokeWidth = 3.dp)
                        Text(w["looking"], style = T.strong)
                    }
                }
            } else {
                Text(w["lede"], style = T.body)
                problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    take?.let { PillButton(w["take"], it, Modifier.fillMaxWidth(), icon = Ico.Camera) }
                    PillButton(if (problem == null) w["choose"] else w["another"], choose, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                }
                Text(w["tips"], style = T.small.copy(color = C.muted))
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(w["privacy"], style = T.small.copy(color = C.muted))
                    TextLink(w["privacyLink"], privacy)
                }
            }
        }
    }
}

/**
 * The results' line after a photo search: the photo, what it was searched for, the line when it had to be wider, and
 * "Try another photo".
 */
@Composable
fun PhotoNoteBox(note: PhotoNote, w: PhotoWords, again: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(22.dp)).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        note.thumb?.let { Image(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(56.dp).clip(RoundedCornerShape(14.dp))) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(w["from"]) }
                    append(" ")
                    append(note.found.line)
                },
                style = T.body,
            )
            note.found.widened?.let { Text(it, style = T.small) }
            Text(w["notQuite"], style = T.small.copy(color = C.muted))
            TextLink(w["another"], again)
        }
    }
}
