package au.com.tyrebiter.app.ui

import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.center
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toOffset
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import kotlin.math.pow
import kotlinx.coroutines.launch

/**
 * How far a photo's zoomed in and where it's been moved to, in pixels from the middle of the screen. The place under the
 * fingers (or the mouse) stays under them as it grows, and it's never moved past its own edges.
 */
@Stable
class Zoom {
    var scale by mutableFloatStateOf(1f)
        private set
    var move by mutableStateOf(Offset.Zero)
        private set
    /** The photo's own shape, once it's loaded: across the screen as it is, or down it. */
    var photo by mutableStateOf(Size.Unspecified)

    val zoomed: Boolean get() = scale > 1.01f

    /** Grown by [factor] round [at] (from the middle), and moved by [drag]. */
    fun by(factor: Float, at: Offset, drag: Offset, room: IntSize) {
        val next = (scale * factor).coerceIn(1f, MOST)
        val real = next / scale
        scale = next
        move = kept(at + (move - at) * real + drag, room)
    }

    fun reset() {
        scale = 1f
        move = Offset.Zero
    }

    /** No further than the photo's own edges: where it's narrower than the screen it stays in the middle. */
    private fun kept(to: Offset, room: IntSize): Offset {
        val w = room.width.toFloat()
        val h = room.height.toFloat()
        val fit = if (photo == Size.Unspecified || photo.width <= 0f || photo.height <= 0f) null else minOf(w / photo.width, h / photo.height)
        val over = { whole: Float, side: Float -> ((whole * scale - side) / 2).coerceAtLeast(0f) }
        val x = over(if (fit == null) w else photo.width * fit, w)
        val y = over(if (fit == null) h else photo.height * fit, h)
        return Offset(to.x.coerceIn(-x, x), to.y.coerceIn(-y, y))
    }

    companion object {
        /** As far in as it goes, and what a double tap goes to. */
        const val MOST = 5f
        const val TAPPED = 2.5f
    }
}

/**
 * A listing's photos over everything, as big as the screen lets them be: swiped along or with the arrows, pinched or
 * double-tapped to look closer, and dragged round while they're zoomed. With a keyboard the arrow keys turn them, plus and
 * minus zoom, and Escape closes; with a mouse, Ctrl and the wheel zoom. Each photo is its address, or its own bytes (a
 * dispute report's pictures, which are never kept on the phone).
 */
@Composable
fun PhotoViewer(photos: List<Any>, start: Int, close: () -> Unit, turned: (Int) -> Unit = {}) {
    val side = LocalAppWindow.current.side
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        PhotoPages(photos, rememberPagerState(start.coerceIn(photos.indices)) { photos.size }, side, close, turned)
    }
}

/** The viewer as it's drawn: the photo, which one it is, Close, and in a wide window the arrows and every photo along the foot. */
@Composable
fun PhotoPages(photos: List<Any>, pager: PagerState, side: Boolean, close: () -> Unit, turned: (Int) -> Unit = {}) {
    val scope = rememberCoroutineScope()
    val zoom = remember { Zoom() }
    val keys = remember { FocusRequester() }
    var room by remember { mutableStateOf(IntSize.Zero) }
    val go = { to: Int -> if (to in photos.indices) scope.launch { pager.animateScrollToPage(to) } }
    LaunchedEffect(Unit) { runCatching { keys.requestFocus() } }
    LaunchedEffect(pager.settledPage) {
        zoom.reset()
        turned(pager.settledPage)
    }
    OnBlack {
        Box(
            Modifier.fillMaxSize().focusRequester(keys).focusable().onKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (e.key) {
                    Key.DirectionLeft -> go(pager.currentPage - 1)
                    Key.DirectionRight -> go(pager.currentPage + 1)
                    Key.Plus, Key.Equals, Key.NumPadAdd -> zoom.by(1.5f, Offset.Zero, Offset.Zero, room)
                    Key.Minus, Key.NumPadSubtract -> zoom.by(1 / 1.5f, Offset.Zero, Offset.Zero, room)
                    else -> return@onKeyEvent false
                }
                true
            },
        ) {
            HorizontalPager(pager, Modifier.fillMaxSize().padding(bottom = if (side && photos.size > 1) 92.dp else 0.dp), userScrollEnabled = !zoom.zoomed, key = { it }) { page ->
                // only the photo that's showing is zoomed: its neighbours wait as they are
                val mine = page == pager.currentPage
                Box(
                    Modifier.fillMaxSize().zooming(zoom, mine) { room = it },
                    contentAlignment = Alignment.Center,
                ) {
                    AsyncImage(
                        photos[page], contentDescription = null, contentScale = ContentScale.Fit,
                        onSuccess = { if (mine) zoom.photo = it.painter.intrinsicSize },
                        modifier = Modifier.fillMaxSize().graphicsLayer {
                            if (mine) {
                                scaleX = zoom.scale
                                scaleY = zoom.scale
                                translationX = zoom.move.x
                                translationY = zoom.move.y
                            }
                        }.semantics {
                            contentDescription = "Photo ${page + 1} of ${photos.size}"
                            customActions = listOf(
                                CustomAccessibilityAction("Zoom in") { zoom.by(1.5f, Offset.Zero, Offset.Zero, room); true },
                                CustomAccessibilityAction("Zoom out") { zoom.by(1 / 1.5f, Offset.Zero, Offset.Zero, room); true },
                            )
                        },
                    )
                }
            }
            Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Tag("${pager.currentPage + 1} / ${photos.size}", Color.White)
                PillButton("Close", close, kind = ButtonKind.White, height = 40.dp)
            }
            if (side && photos.size > 1) {
                if (pager.currentPage > 0) ArrowButton("Previous photo", back = true, Modifier.align(Alignment.CenterStart).padding(start = 16.dp)) { go(pager.currentPage - 1) }
                if (pager.currentPage < photos.lastIndex) ArrowButton("Next photo", back = false, Modifier.align(Alignment.CenterEnd).padding(end = 16.dp)) { go(pager.currentPage + 1) }
                PhotoStrip(photos, pager.currentPage, Modifier.align(Alignment.BottomCenter)) { go(it) }
            }
        }
    }
}

/** Every photo, small, along the foot of a wide window: the one showing has a white edge. */
@Composable
private fun PhotoStrip(photos: List<Any>, at: Int, modifier: Modifier, pick: (Int) -> Unit) {
    val list = rememberLazyListState()
    LaunchedEffect(at) { list.animateScrollToItem(maxOf(0, at - 3)) }
    LazyRow(modifier.padding(vertical = 12.dp), list, PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        itemsIndexed(photos) { i, photo ->
            val shape = RoundedCornerShape(10.dp)
            AsyncImage(
                photo, contentDescription = "Photo ${i + 1}", contentScale = ContentScale.Crop,
                modifier = Modifier.size(88.dp, 66.dp).clip(shape).background(NotYet)
                    .then(if (i == at) Modifier.border(3.dp, Color.White, shape) else Modifier).selectable(i == at, role = Role.Button) { pick(i) },
            )
        }
    }
}

/** Pinched, dragged while it's zoomed, double-tapped, or Ctrl and the mouse's wheel; anything else is the pager's. */
@Composable
private fun Modifier.zooming(zoom: Zoom, mine: Boolean, measured: (IntSize) -> Unit): Modifier {
    val scope = rememberCoroutineScope()
    return this
        .pointerInput(zoom, mine) {
            if (!mine) return@pointerInput
            measured(size)
            detectTapGestures(onDoubleTap = { tap ->
                val at = tap - size.center.toOffset()
                val to = if (zoom.zoomed) 1f else Zoom.TAPPED
                scope.launch { animate(zoom.scale, to) { v, _ -> zoom.by(v / zoom.scale, at, Offset.Zero, size) } }
            })
        }
        .pointerInput(zoom, mine) {
            if (!mine) return@pointerInput
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                do {
                    val e = awaitPointerEvent()
                    if (e.changes.count { it.pressed } > 1 || zoom.zoomed) {
                        zoom.by(e.calculateZoom(), e.calculateCentroid(useCurrent = false).let { if (it == Offset.Unspecified) Offset.Zero else it - size.center.toOffset() }, e.calculatePan(), size)
                        e.changes.forEach { if (it.positionChanged()) it.consume() }
                    }
                } while (e.changes.any { it.pressed })
            }
        }
        .pointerInput(zoom, mine) {
            if (!mine) return@pointerInput
            awaitPointerEventScope {
                while (true) {
                    val e = awaitPointerEvent()
                    if (e.type != PointerEventType.Scroll || !e.keyboardModifiers.isCtrlPressed) continue
                    val c = e.changes.firstOrNull() ?: continue
                    zoom.by(1.15f.pow(-c.scrollDelta.y), c.position - size.center.toOffset(), Offset.Zero, size)
                    c.consume()
                }
            }
        }
}
