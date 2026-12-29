package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.DealerSpot
import au.com.tyrebiter.app.data.Inside
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpinMakeWords
import au.com.tyrebiter.app.data.SpotDraft
import au.com.tyrebiter.app.data.Spots
import au.com.tyrebiter.app.data.SpotsPage
import au.com.tyrebiter.app.data.VideoWords
import au.com.tyrebiter.app.data.dealerSpots
import au.com.tyrebiter.app.data.removeSpot
import au.com.tyrebiter.app.data.saveSpot
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * A listing's hotspots, for its business (migration 144; the website's SpinSpotsEditor): what buyers should look at on its spin
 * or its inside, each placed with a tap, followed round if they like, and said in their own words with a photo or a video.
 */
class SpotsModel(private val member: MemberSession, val lot: Long, private val w: SpinMakeWords, private val video: VideoWords) : ViewModel() {
    private val api = member.api
    var page by mutableStateOf<SpotsPage?>(null)
    var failed by mutableStateOf(false)
    /** The spin, or the inside. */
    var place by mutableStateOf("outside")
    /** The picture the spin's turned to. */
    var frame by mutableIntStateOf(0)
    var draft by mutableStateOf<SpotDraft?>(null)
    var asking by mutableStateOf<Int?>(null)
    /** What placing it last said, when it couldn't be. */
    var placing by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var said by mutableStateOf<String?>(null)

    val here: List<DealerSpot> get() = page?.spots.orEmpty().filter { it.place == place }
    fun count(at: String): Int = page?.spots.orEmpty().count { it.place == at }

    fun load() {
        failed = false
        viewModelScope.launch {
            try {
                val p = api.dealerSpots(lot)
                page = p
                if (p.spin == null && p.inside != null) place = "inside"
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                member.words(e)
                failed = page == null
            }
        }
    }

    private fun quiet() {
        said = null
        error = null
        placing = null
        asking = null
    }

    fun choose(at: String) {
        quiet()
        place = at
    }

    fun add() {
        quiet()
        draft = SpotDraft(place = place)
    }

    /** One of theirs to change, the spin turned to where it was placed. */
    fun change(s: DealerSpot) {
        quiet()
        draft = SpotDraft.of(s)
        s.frame?.let { frame = it }
    }

    fun set(to: (SpotDraft) -> SpotDraft) { draft = draft?.let(to) }

    fun cancel() {
        draft = null
        quiet()
    }

    /** Tapped on the spin's picture, or on the inside: where it is. */
    fun tapped(x: Double, y: Double) {
        val d = draft ?: return
        val frames = page?.spin?.frames ?: return
        val (next, how) = d.placed(frame, x, y, frames, w.spot)
        placing = when (how) {
            SpotDraft.Placing.Placed -> null
            SpotDraft.Placing.Far -> w.spots["far"]
            SpotDraft.Placing.Full -> w.spots["full"]
        }
        draft = next
    }

    fun facing(yaw: Double, pitch: Double) {
        placing = null
        set { it.copy(yaw = yaw, pitch = pitch.coerceIn(-w.spot.pitchMax, w.spot.pitchMax)) }
    }

    /** What its place says: tap where it is, or that it's placed (on how many pictures). */
    fun placed(d: SpotDraft): String = placing ?: when {
        !d.placed -> w.spots["needPlace"]
        d.outside -> "${w.spots["placed"]} ${w.points(d.track.size)}."
        else -> w.spots["placed"]
    }

    private fun act(done: String, work: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        said = null
        viewModelScope.launch {
            try {
                work()
                said = done
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                error = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    fun save() {
        val d = draft ?: return
        val link = d.video.trim()
        error = w.problem(d) ?: w.spots["needPlace"].takeIf { !d.placed } ?: video["notYouTube"].takeIf { link.isNotEmpty() && video.id(link) == null }
        if (error != null) return
        act(w.spots["saved"]) {
            val s = api.saveSpot(lot, d)
            page = page?.let { p -> p.copy(spots = if (d.id != null) p.spots.map { if (it.id == d.id) s else it } else p.spots + s) }
            draft = null
        }
    }

    fun remove(s: DealerSpot) = act(w.spots["removed"]) {
        api.removeSpot(lot, s.id)
        page = page?.let { p -> p.copy(spots = p.spots.filter { it.id != s.id }) }
        asking = null
    }
}

@Composable
fun SpotsEditor(lot: Long, shared: Shared, done: () -> Unit) {
    val member = LocalMember.current
    val model = viewModel(key = "spots:$lot") { SpotsModel(member, lot, shared.words.spinMake, shared.words.video) }
    LaunchedEffect(model) { model.load() }
    SpotsContent(model, shared, done)
}

/** The editor as it's drawn: the spin (or the inside) with its dots, then the one being placed, or the list of them. */
@Composable
fun SpotsContent(model: SpotsModel, shared: Shared, done: () -> Unit) {
    val s = shared.words.spinMake.spots
    val page = model.page
    if (page == null) {
        Column(Modifier.fillMaxSize().padding(horizontal = Shape.gutter, vertical = 20.dp)) {
            if (model.failed) Empty(s["failed"], "") { PillButton(s["again"], model::load) } else Loading()
        }
        return
    }
    // with room for two, the spin stays in sight beside the form: then the page has all the room there is, not the listing's own
    Pane(Spread.Full) {
        TwoColumns(
            rememberScrollState(),
            first = {
                Part {
                    Text(MemberWords.fill(s["title"], mapOf("title" to page.title)), style = T.d3, modifier = Modifier.semantics { heading() })
                    if (model.draft == null) Text(s["lede"], style = T.muted)
                    if (page.inside != null) {
                        ChipRow(
                            listOf("outside" to "${s["onSpin"]} (${model.count("outside")})", "inside" to "${s["onInside"]} (${model.count("inside")})"),
                            model.place, enabled = model.draft == null, pick = model::choose,
                        )
                    }
                }
            },
            side = { Part { View(model, page, shared) } },
            rest = {
                Part {
                    val d = model.draft
                    model.said?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, ok = true) }
                    if (d != null) {
                        SpotForm(model, page, d, shared)
                    } else {
                        model.error?.let { Notice(it) }
                        Mine(model, page, shared)
                        PillButton(s["done"], done, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                        s.list("rules").forEach { Text("• $it", style = T.small) }
                    }
                }
            },
            modifier = Modifier.padding(top = 20.dp), gap = 16.dp, looking = true,
        )
    }
}

/** One of the editor's parts, in from the page's edge while it's the only column. */
@Composable
private fun Part(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxWidth().padding(horizontal = Shape.gutter), verticalArrangement = Arrangement.spacedBy(16.dp), content = content)

/** The spin or the inside with its dots: tapped where a hotspot is while one's being placed. */
@Composable
private fun View(model: SpotsModel, page: SpotsPage, shared: Shared) {
    val s = shared.words.spinMake.spots
    val d = model.draft
    val shown = model.here.filter { it.id != d?.id }.map { it.view(page.photos) } + listOfNotNull(d?.takeIf { it.placed }?.view)
    val round = Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.field))
    val spin = page.spin
    val inside = page.inside
    if (model.place == "outside") {
        if (spin == null) {
            Text(s["noSpin"], style = T.muted)
            return
        }
        val pictures = rememberSpinPictures(spin.urls)
        SpinTurn(
            pictures, model.frame.mod(spin.urls.size.coerceAtLeast(1)), { model.frame = it }, spin.reverse, page.title, shared.words,
            round.background(NotYet).aspectRatio(spin.width.toFloat() / spin.height.coerceAtLeast(1)).testTag("spots-view"),
            tapped = if (d != null) model::tapped else null,
        ) {
            // on the picture they're the same day and night, as buyers see them
            if (pictures.ready) OnBright { SpotDots(shown.mapIndexedNotNull { n, h -> Spots.at(h, model.frame, spin.frames)?.let { (x, y) -> SpotPlaced(h, n + 1, x, y) } }, d?.let { 0 }, null) }
        }
        if (pictures.failed) TextLink(shared.words.spin("again"), pictures::again)
        else if (!pictures.ready) Text(shared.words.spin("loading", mapOf("pct" to pictures.part.toString())), style = T.small)
        if (d != null) TextLink(s["placeMiddle"], { model.tapped(0.5, 0.5) })
    } else if (inside != null) {
        val view = inside.view
        val looking = rememberLooking(view, shared)
        // one that's being changed is turned to
        LaunchedEffect(d?.id, d?.place) {
            val yaw = d?.yaw ?: return@LaunchedEffect
            looking.look = Inside.start(yaw, shared.words.insides).copy(pitch = d.pitch ?: 0.0)
        }
        OnBright { InsidePane(view, page.title, shared, round.aspectRatio(4f / 3).testTag("spots-view"), looking, shown, bare = true, tapped = if (d != null) model::facing else null) }
        if (d != null) TextLink(s["placeMiddle"], { model.facing(tenth(looking.look.yaw), tenth(looking.look.pitch)) })
    }
}

private fun tenth(v: Double) = kotlin.math.floor(v * 10 + 0.5) / 10

/** The hotspots here, each with Change and Take it off, and adding another. */
@Composable
private fun Mine(model: SpotsModel, page: SpotsPage, shared: Shared) {
    val w = shared.words.spinMake
    val s = w.spots
    val kinds = shared.words.spots
    val here = model.here
    if (here.isEmpty()) Text(s["none"], style = T.muted)
    here.forEachIndexed { n, h ->
        val v = h.view(page.photos)
        Filled(C.panel, Modifier.fillMaxWidth().testTag("spot-${h.id}"), gap = 10.dp) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OnBright {
                    Box(Modifier.size(28.dp).background(spotColour(v), CircleShape), contentAlignment = Alignment.Center) {
                        Text((n + 1).toString(), style = T.strong.copy(fontSize = 13.sp, color = Color.White))
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(h.label, style = T.strong)
                    Text(kinds.name(h.kind) + (h.note?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), style = T.small)
                }
            }
            if (model.asking == h.id) {
                Text(MemberWords.fill(s["removeAsk"], mapOf("label" to h.label)), style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                EqualRow {
                    PillButton(s["removeYes"], { model.remove(h) }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, height = 46.dp, enabled = !model.busy)
                    PillButton(s["removeNo"], { model.asking = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp, enabled = !model.busy)
                }
            } else EqualRow {
                if (page.can) PillButton(s["change"], { model.change(h) }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
                PillButton(s["remove"], { model.asking = h.id }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
            }
        }
    }
    if (page.can && (model.place == "inside" || page.spin != null)) {
        if (here.size < w.spot.max) PillButton(s["add"], model::add, Modifier.fillMaxWidth())
        else Text(MemberWords.fill(s["most"], mapOf("n" to w.spot.max.toString())), style = T.muted)
    }
}

/** The one being added or changed: where it is, what it shows, and a photo or a video of it. */
@Composable
private fun SpotForm(model: SpotsModel, page: SpotsPage, d: SpotDraft, shared: Shared) {
    val w = shared.words.spinMake
    val s = w.spots
    val video = shared.words.video
    val context = LocalContext.current
    Text(if (d.outside) s["placeOutside"] else s["placeInside"], style = T.strong)
    Text(model.placed(d), style = T.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    if (d.placed) TextLink(s["placeAgain"], { model.placing = null; model.set { it.unplaced() } })
    if (d.outside && d.placed) Text(s["follow"], style = T.small)
    Text(s["kind"], style = T.label)
    ChipWrap(shared.words.spots.kinds.map { it.key to it.name }, d.kind) { k -> model.set { it.copy(kind = k) } }
    Field(s["label"], d.label, { v -> model.set { it.copy(label = v.take(w.spot.labelMax + 20)) } }, hint = s["labelHint"])
    LongField(s["note"], d.note, { v -> model.set { it.copy(note = v.take(w.spot.noteMax + 40)) } }, hint = "${d.note.trim().length} / ${w.spot.noteMax}", lines = 3)
    if (page.photos.isNotEmpty()) {
        Text(s["photo"], style = T.label)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            item("none") { PhotoChoice(s["noPhoto"], null, d.photo == null) { model.set { it.copy(photo = null) } } }
            itemsIndexed(page.photos, key = { _, p -> p.id }) { n, p ->
                PhotoChoice(p.angle ?: MemberWords.fill(s["photoNumber"], mapOf("n" to (n + 1).toString())), p.url, d.photo == p.id) { model.set { it.copy(photo = p.id) } }
            }
        }
    }
    Field(s["video"], d.video, { v -> model.set { it.copy(video = v) } }, hint = s["videoHint"], kind = FieldKind.Url, placeholder = video["placeholder"])
    Text(s["videoRules"], style = T.small)
    video.id(d.video.trim())?.let { id -> TextLink("${s["videoOn"]} ›", { openVideo(context, id) }) }
    model.error?.let { Notice(it) }
    PillButton(s["save"], model::save, Modifier.fillMaxWidth(), enabled = !model.busy)
    PillButton(s["cancel"], model::cancel, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !model.busy)
}

/** One of the listing's photos to go with a hotspot, or none. */
@Composable
private fun PhotoChoice(name: String, url: String?, on: Boolean, pick: () -> Unit) {
    Column(
        Modifier.width(112.dp).selectable(selected = on, role = Role.RadioButton, onClick = pick).semantics(mergeDescendants = true) { contentDescription = name },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(4f / 3).clip(RoundedCornerShape(10.dp)).background(C.panel2)
                .border(if (on) 3.dp else 0.dp, if (on) C.blue else Color.Transparent, RoundedCornerShape(10.dp)),
            contentAlignment = Alignment.Center,
        ) { if (url != null) AsyncImage(url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        Text(name, style = T.small)
    }
}
