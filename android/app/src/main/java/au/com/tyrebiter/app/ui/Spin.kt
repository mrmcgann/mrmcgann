package au.com.tyrebiter.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import au.com.tyrebiter.app.data.ListingSpin
import au.com.tyrebiter.app.data.ListingSpot
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Spin
import au.com.tyrebiter.app.data.Spots
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowRgb565
import coil3.toBitmap
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * A listing's 360° spin in its photos (migration 88): the second page, its first picture with the 360° tag. A tap opens it
 * over everything to turn (a sideways drag there turns it, rather than moving to another photo).
 */
@Composable
fun SpinPage(spin: ListingSpin, title: String, shared: Shared, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    val label = shared.words.spin("label", mapOf("title" to title))
    Box(modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = label) { open = true }.semantics { contentDescription = label }) {
        AsyncImage(spin.urls.firstOrNull(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        Tag(shared.words.spin("tag"), C.ink, Modifier.align(Alignment.TopStart).padding(12.dp))
        Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 34.dp).background(C.card.copy(alpha = 0.92f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 8.dp)) {
            Text(shared.words.spin("open"), style = T.strong)
        }
    }
    if (open) SpinViewer(spin, title, shared) { open = false }
}

/**
 * The spin over everything: turned by dragging, by TalkBack (it's a slider saying how far round), or "Spin it" (never on
 * its own). The pictures load once it's open, six at a time, with how far along, each drawn at most 960 pixels on its
 * longer side (720 for a spin of more than 40), so even 72 of them fit in memory. A spin with a 360° photo of the inside
 * (migration 136) has Outside and Inside under its bar, as the reference site's 360° spins puts its interior spin with its
 * exterior one: the inside is looked round there (InsidePane). Its hotspots (migration 144) are dots on the pictures
 * they're on and a list under it (the list turns it to one and opens its card); Hide hotspots takes the dots away.
 */
@Composable
fun SpinViewer(spin: ListingSpin, title: String, shared: Shared, close: () -> Unit) {
    val context = LocalContext.current
    val count = spin.urls.size
    val images = remember(spin) { mutableStateListOf<ImageBitmap?>().apply { repeat(count) { add(null) } } }
    var loaded by remember(spin) { mutableIntStateOf(0) }
    var failed by remember(spin) { mutableStateOf(false) }
    var frame by remember(spin) { mutableIntStateOf(0) }
    var playing by remember { mutableStateOf(false) }
    var moved by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var insideOn by remember(spin) { mutableStateOf(false) }
    var openSpot by remember(spin) { mutableStateOf<Int?>(null) }
    var dotsShown by remember { mutableStateOf(true) }
    val scope = rememberCoroutineScope()
    val ready = count > 0 && loaded >= count
    val words = shared.words

    LaunchedEffect(spin, attempt) {
        failed = false
        loaded = 0
        val side = if (count > 40) 720 else 960
        val loader = SingletonImageLoader.get(context)
        spin.urls.withIndex().chunked(6).forEach { chunk ->
            coroutineScope {
                chunk.map { (i, url) ->
                    async {
                        val request = ImageRequest.Builder(context).data(url).size(side, side).allowRgb565(true).memoryCachePolicy(CachePolicy.DISABLED).build()
                        i to (loader.execute(request) as? SuccessResult)?.image?.toBitmap()?.asImageBitmap()
                    }
                }.awaitAll().forEach { (i, bitmap) -> if (bitmap != null) { images[i] = bitmap; loaded += 1 } else failed = true }
            }
        }
    }
    LaunchedEffect(playing) {
        // round and round, as if dragged slowly to the right, until stopped
        while (playing) {
            delay(90)
            val step = Spin.step(100.0, count)
            frame = Spin.frame(frame, step, step, count, spin.reverse)
        }
    }

    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        OnBlack {
            val angle = Spin.angle(frame, count)
            val inside = spin.inside
            if (insideOn && inside != null) InsidePane(inside, title, shared, Modifier.padding(top = 120.dp))
            else Box(
                Modifier.align(Alignment.Center).fillMaxWidth().aspectRatio(spin.width.toFloat() / spin.height.coerceAtLeast(1))
                    .pointerInput(ready, count) {
                        if (!ready) return@pointerInput
                        var from = 0
                        var dx = 0.0
                        detectHorizontalDragGestures(onDragStart = { from = frame; dx = 0.0; playing = false }) { change, amount ->
                            change.consume()
                            dx += amount
                            if (kotlin.math.abs(dx) > 3) moved = true
                            frame = Spin.frame(from, dx, Spin.step(size.width.toDouble(), count), count, spin.reverse)
                        }
                    }
                    .semantics {
                        contentDescription = words.spin("label", mapOf("title" to title))
                        stateDescription = words.spin("angle", mapOf("deg" to angle.toString()))
                        progressBarRangeInfo = ProgressBarRangeInfo(angle.toFloat(), 0f..359f)
                        setProgress { target ->
                            if (!ready) return@setProgress false
                            frame = ((target / 360f) * count).roundToInt().mod(count)
                            true
                        }
                    },
            ) {
                val image = images.getOrNull(frame) ?: images.firstOrNull()
                if (image != null) Image(image, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
                else Box(Modifier.fillMaxSize().background(NotYet))
                if (ready && dotsShown) {
                    SpotDots(spin.spots.mapIndexedNotNull { n, s -> Spots.at(s, frame, count)?.let { (x, y) -> SpotPlaced(s, n + 1, x, y) } }, openSpot,
                        { playing = false; openSpot = it.id })
                }
            }
            Column(Modifier.fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Tag(if (insideOn) words.spin("insideTag") else words.spin("tag"), Color.White)
                    Box(Modifier.weight(1f))
                    if (ready && !insideOn) PillButton(if (playing) words.spin("stop") else words.spin("play"), { moved = true; playing = !playing }, kind = ButtonKind.White, height = 40.dp)
                    PillButton("Close", close, kind = ButtonKind.Dark, height = 40.dp)
                }
                if (inside != null) {
                    Row(
                        Modifier.padding(horizontal = 16.dp).background(Color.White.copy(alpha = 0.14f), RoundedCornerShape(50)).padding(4.dp)
                            .semantics { contentDescription = words.spin("views") },
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        SwitchPill(words.spin("outside"), !insideOn) { insideOn = false }
                        SwitchPill(words.spin("inside"), insideOn) { playing = false; insideOn = true }
                    }
                }
            }
            val note = when {
                failed -> null
                !ready -> words.spin("loading", mapOf("pct" to (if (count > 0) minOf(100, loaded * 100 / count) else 0).toString()))
                !moved -> words.spin("hint")
                else -> null
            }
            if (!insideOn && ready && spin.spots.isNotEmpty()) {
                val pick: (ListingSpot) -> Unit = { s ->
                    playing = false
                    if (openSpot == s.id) {
                        openSpot = null
                    } else {
                        if (Spots.at(s, frame, count) == null) s.frame?.let { frame = it.mod(count.coerceAtLeast(1)); moved = true }
                        openSpot = s.id
                    }
                }
                Column(
                    Modifier.align(Alignment.BottomCenter).padding(bottom = if (note == null) 24.dp else 80.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    spin.spots.firstOrNull { it.id == openSpot }?.let { SpotCard(it, words.spots, { openSpot = null }, Modifier.padding(horizontal = 16.dp), words.video) }
                    SpotBar(spin.spots, words.spots, words.spots.word("outside"), openSpot, dotsShown, { dotsShown = it }, pick)
                }
            }
            if (insideOn) {
                // the inside's own notes are its pane's
            } else if (failed) {
                Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(words.spin("failed"), style = T.body.copy(color = Color.White))
                    PillButton(words.spin("again"), { scope.launch { images.indices.forEach { images[it] = null }; attempt += 1 } }, kind = ButtonKind.White, height = 40.dp)
                }
            } else if (note != null) {
                Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 32.dp).heightIn(min = 34.dp).background(Color.White.copy(alpha = 0.92f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 8.dp)) {
                    Text(note, style = T.strong)
                }
            }
        }
    }
}

/** Where a picture will be, on a viewer's black. */
internal val NotYet = Color(0xFF1F1F22)

/** A viewer's black, with its buttons, cards and notes white on it: the same day and night. */
@Composable
fun OnBlack(content: @Composable BoxScope.() -> Unit) {
    OnBright { Box(Modifier.fillMaxSize().background(Color.Black).systemBarsPadding(), content = content) }
}

/** Outside or Inside: the one showing filled in white. */
@Composable
private fun SwitchPill(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 36.dp).background(if (on) Color.White else Color.Transparent, RoundedCornerShape(50))
            .selectable(selected = on, role = Role.Tab, onClick = onClick).padding(horizontal = 18.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = T.strong.copy(fontSize = 15.sp, color = if (on) C.ink else Color.White))
    }
}
