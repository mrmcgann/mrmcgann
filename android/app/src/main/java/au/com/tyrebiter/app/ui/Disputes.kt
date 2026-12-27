package au.com.tyrebiter.app.ui

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.DisputeForm
import au.com.tyrebiter.app.data.DisputeLines
import au.com.tyrebiter.app.data.DisputeMessage
import au.com.tyrebiter.app.data.DisputeSent
import au.com.tyrebiter.app.data.DisputeView
import au.com.tyrebiter.app.data.DisputeWords
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.addToDispute
import au.com.tyrebiter.app.data.closeDispute
import au.com.tyrebiter.app.data.dispute
import au.com.tyrebiter.app.data.disputeForm
import au.com.tyrebiter.app.data.disputePicture
import au.com.tyrebiter.app.data.fileDispute
import coil3.compose.AsyncImage
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Dispute reports (migration 96), the website's pages in the app: a buyer files one when they and the seller can't sort out
// a problem with a purchase, both say what happened with pictures, and our team steps in if they still can't. The pictures
// are only for the two of them and our team: each is asked for with the member's own sign-in, and never kept on the phone.

/** The API doesn't have it, or it isn't theirs. */
private val Exception.gone: Boolean get() = this is ApiFailure && status == 404

/** How many pixels across a picture on a report is redrawn at, as the website's. */
private const val PICTURE_SIDE = 1600

/** What someone's writing for a report: their words, and up to five pictures, each redrawn on the phone before it's sent
 *  (so where and when it was taken stays on it). */
@Stable
class ReportMessage(private val scope: CoroutineScope, private val w: DisputeWords, private val unreadable: String) {
    var body by mutableStateOf("")
    var pictures by mutableStateOf<List<ByteArray>>(emptyList())
    var preparing by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    val room: Int get() = (w.limits.pictures - pictures.size).coerceAtLeast(0)

    /** Adds what there's room for, one at a time; [after]: they've all been read. */
    fun add(uris: List<Uri>, after: () -> Unit = {}, redraw: (Uri, Int) -> ByteArray?) {
        val todo = uris.take(room)
        if (todo.isEmpty() || preparing) return after()
        preparing = true
        problem = null
        scope.launch {
            try {
                for (uri in todo) {
                    val jpeg = withContext(Dispatchers.Default) {
                        // a very detailed one can still be more than each may be: smaller, then
                        redraw(uri, PICTURE_SIDE)?.let { if (it.size > w.limits.pictureBytes) redraw(uri, PICTURE_SIDE / 2) else it }
                    }
                    if (jpeg == null) problem = unreadable else pictures = pictures + jpeg
                }
            } finally {
                preparing = false
                after()
            }
        }
    }

    fun drop(i: Int) { pictures = pictures.filterIndexed { j, _ -> j != i } }

    fun clear() {
        body = ""
        pictures = emptyList()
        problem = null
    }
}

// ---- filing one

/** The form, kept while the phone turns and the pictures are chosen: what's wrong, what's happened, and the pictures. */
class FileDisputeModel(private val member: MemberSession, private val invoice: String, val w: DisputeWords, unreadable: String) : ViewModel() {
    var form by mutableStateOf<Load<DisputeForm>>(Load.Loading)
    var reason by mutableStateOf("")
    val message = ReportMessage(viewModelScope, w, unreadable)
    var busy by mutableStateOf(false)

    suspend fun load() {
        form = try {
            Load.Ready(member.api.disputeForm(invoice))
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            if (e.gone) Load.Missing else (form as? Load.Ready) ?: Load.Failed.also { member.words(e) }
        }
    }

    fun reload() { viewModelScope.launch { load() } }

    fun send(done: (DisputeSent) -> Unit) {
        if (busy || message.preparing) return
        val problem = if (reason.isEmpty()) w["chooseReason"] else w.textProblem(message.body, first = true)
        message.problem = problem
        if (problem != null) return
        busy = true
        viewModelScope.launch {
            try {
                val sent = member.api.fileDispute(invoice, reason, message.body, message.pictures)
                reason = ""
                message.clear()
                done(sent)
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                message.problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }
}

@Composable
fun FileDisputeScreen(invoice: String, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val model = viewModel(key = "file-dispute:$invoice") { FileDisputeModel(member, invoice, shared.words.buy.dispute, shared.words.sell.list["photoUnreadable"]) }
    LaunchedEffect(model) { model.load() }
    FileDisputeContent(model, shared, nav, pictureActions(model.message)) { sent ->
        // the report itself, in the form's place
        nav.back()
        nav.push(Route.Dispute(sent.id, picturesKept = sent.pictures == null))
    }
}

/** The form as it's drawn. */
@Composable
fun FileDisputeContent(model: FileDisputeModel, shared: Shared, nav: Nav, pictures: PhotoActions, sent: (DisputeSent) -> Unit) {
    val w = model.w
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["formTitle"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            when (val s = model.form) {
                Load.Loading -> Loading()
                Load.Missing -> Empty(w["noPurchase"], "")
                Load.Failed -> CantReach({ model.reload() })
                is Load.Ready -> {
                    val f = s.value
                    About(f.ref, f.quantity, f.title, f.lot, nav)
                    val open = f.open
                    if (open != null) {
                        Notice(w["openAlready"], ok = true)
                        PillButton(w["see"], { nav.push(Route.Dispute(open)) }, Modifier.fillMaxWidth())
                    } else {
                        Text(w["formLead"], style = T.muted)
                        Text(w["what"], style = T.title, modifier = Modifier.semantics { heading() })
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            w.reasons.forEach { r ->
                                val problem = f.reasons.firstOrNull { it.key == r.key }?.problem
                                ReasonRow(r.label, r.hint, DisputeLines.why(problem), model.reason == r.key, enabled = problem == null) {
                                    model.reason = r.key
                                    model.message.problem = null
                                }
                            }
                        }
                        Writing(model.message, w["tell"], w["tellHint"], w["picturesHint"], w, shared, pictures)
                        Text(w["noMoney"], style = T.small)
                        PillButton(if (model.busy) w["sending"] else w["send"], { model.send(sent) }, Modifier.fillMaxWidth(), enabled = !model.busy && !model.message.preparing)
                    }
                }
            }
            Spacer(Modifier.padding(bottom = 12.dp))
        }
    }
}

/** A reason, with a line under it; and why it can't be chosen yet, while it can't. */
@Composable
private fun ReasonRow(label: String, hint: String, why: String, on: Boolean, enabled: Boolean, pick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(C.soft, RoundedCornerShape(Shape.field))
            .selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = pick).padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(22.dp).alpha(if (enabled) 1f else 0.5f).border(if (on) 7.dp else 2.dp, if (on) C.blue else C.muted, CircleShape))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(label, style = if (enabled) T.strong else T.strong.copy(color = C.muted))
            Text(hint, style = T.small)
            if (why.isNotEmpty()) Text(why, style = T.label)
        }
    }
}

// ---- a report

/** A report as the buyer or the seller reads it, what they're adding to it, and its pictures (in memory only, while it's open). */
class DisputeModel(private val member: MemberSession, private val id: Long, val w: DisputeWords, unreadable: String) : ViewModel() {
    var view by mutableStateOf<Load<DisputeView>>(Load.Loading)
    val message = ReportMessage(viewModelScope, w, unreadable)
    var pictures by mutableStateOf<Map<Long, ByteArray>>(emptyMap())
    var busy by mutableStateOf(false)
    /** Asked first: the buyer closing it, now it's sorted out. */
    var closing by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    /** Added, but not every picture was. */
    var note by mutableStateOf<String?>(null)

    suspend fun load() {
        view = try {
            Load.Ready(member.api.dispute(id))
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            if (e.gone) Load.Missing else (view as? Load.Ready) ?: Load.Failed.also { member.words(e) }
        }
    }

    fun reload() { viewModelScope.launch { load() } }

    /** Its pictures, one at a time; one that doesn't come leaves its place empty until the report's read again. */
    suspend fun loadPictures(v: DisputeView) {
        for (p in v.pictures) {
            if (p.id in pictures) continue
            val bytes = try {
                member.api.disputePicture(id, p.id)
            } catch (c: CancellationException) {
                throw c
            } catch (_: Exception) {
                continue
            }
            pictures = pictures + (p.id to bytes)
        }
    }

    /** Off this screen: the pictures aren't kept. */
    fun forget() { pictures = emptyMap() }

    private fun act(work: suspend () -> Unit) {
        busy = true
        problem = null
        note = null
        viewModelScope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    fun add() {
        if (busy || message.preparing) return
        message.problem = w.textProblem(message.body, first = false)
        if (message.problem != null) return
        act {
            val sent = member.api.addToDispute(id, message.body, message.pictures)
            message.clear()
            note = sent.pictures
            load()
        }
    }

    fun close() {
        if (busy) return
        act {
            member.api.closeDispute(id)
            closing = false
            load()
        }
    }
}

@Composable
fun DisputeScreen(route: Route.Dispute, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val model = viewModel(key = "dispute:${route.id}") { DisputeModel(member, route.id, shared.words.buy.dispute, shared.words.sell.list["photoUnreadable"]) }
    LaunchedEffect(model) { model.load() }
    val ready = (model.view as? Load.Ready)?.value
    LaunchedEffect(ready) { ready?.let { model.loadPictures(it) } }
    DisposableEffect(model) { onDispose { model.forget() } }
    DisputeContent(model, route.picturesKept, shared, nav, pictureActions(model.message))
}

/** The report as it's drawn. */
@Composable
fun DisputeContent(model: DisputeModel, picturesKept: Boolean, shared: Shared, nav: Nav, pictures: PhotoActions) {
    val w = model.w
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["heading"], nav)
        when (val s = model.view) {
            Load.Loading -> Loading()
            Load.Missing -> Empty(w["notFound"], "", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            Load.Failed -> CantReach({ model.reload() }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            is Load.Ready -> Refreshable({ model.load() }) { Report(model, s.value, picturesKept, shared, nav, pictures) }
        }
    }
}

@Composable
private fun Report(model: DisputeModel, v: DisputeView, picturesKept: Boolean, shared: Shared, nav: Nav, pictures: PhotoActions) {
    val w = model.w
    val context = LocalContext.current
    var full by remember { mutableStateOf<Long?>(null) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(w.reason(v.reason)?.label.orEmpty() + ".", style = T.d2, modifier = Modifier.semantics { heading() })
        About("${v.ref} · ${w["filedOn", mapOf("day" to DisputeLines.whenSaid(v.createdAt))]}", v.quantity, v.title, v.lot, nav)
        if (!picturesKept) Notice(w["picturesFailed"])
        if (v.closed) {
            Filled(C.panel, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(16.dp), gap = 6.dp) {
                Text(w["closed"], style = T.strong)
                w.outcomeWords(v.outcome).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
                v.outcomeNote?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
            }
        } else {
            BuyLines.enquiryDay(v.reviewBy.orEmpty()).takeIf { it.isNotEmpty() }?.let { Text(w["reviewBy", mapOf("day" to it)], style = T.muted) }
        }
        // the other side, to get in touch with: most problems are sorted out between them
        v.other?.let { o ->
            Filled(C.panel, Modifier.fillMaxWidth(), gap = 6.dp) {
                Text(w[if (v.isSeller) "buyer" else "seller"], style = T.strong)
                DisputeLines.party(o).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
                o.mobile?.takeIf { it.isNotEmpty() }?.let { mobile ->
                    // shown as words too: a phone link may do nothing on some devices
                    TextLink(SellLines.phoneShown(mobile), { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${mobile.filter { it.isDigit() || it == '+' }}".toUri())) } })
                }
                o.email?.takeIf { it.isNotEmpty() }?.let { SelectionContainer { Text(it, style = T.body) } }
            }
        }
        Filled(C.panel, Modifier.fillMaxWidth(), gap = 8.dp) {
            Text(w["sale"], style = T.strong)
            DisputeLines.facts(v.sale, v.isSeller, w).forEach { (label, says) ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(label, style = T.muted, modifier = Modifier.weight(1f))
                    Text(says, style = T.body, modifier = Modifier.weight(2f))
                }
            }
        }
        v.messages.forEach { m -> Said(m, w, model.pictures) { full = it } }
        if (v.can.add) {
            Writing(model.message, w["add"], w["addLead"], null, w, shared, pictures)
            model.note?.let { Notice(it) }
            PillButton(if (model.busy && !model.closing) w["sending"] else w["addSend"], model::add, Modifier.fillMaxWidth(), enabled = !model.busy && !model.message.preparing)
        }
        model.problem?.let { Notice(it) }
        if (v.can.sorted) {
            if (!model.closing) {
                PillButton(w["sorted"], { model.closing = true }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !model.busy)
            } else {
                Filled(C.sunSoft, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
                    Text(w["sortedConfirm"], style = T.body, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    PillButton(w["sortedYes"], model::close, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !model.busy)
                    PillButton(w["sortedNo"], { model.closing = false }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !model.busy)
                }
            }
        }
        TextLink("‹ " + w[if (v.isSeller) "backSale" else "back"], { nav.go(if (v.isSeller) Route.MyListings() else Route.Purchase(v.invoice)) })
        Spacer(Modifier.padding(bottom = 12.dp))
    }
    // a picture over everything, with every other one that's here a swipe away
    val here = v.pictures.filter { it.id in model.pictures }
    full?.let { id ->
        val at = here.indexOfFirst { it.id == id }
        if (at >= 0) PhotoViewer(here.map { model.pictures.getValue(it.id) }, at, close = { full = null })
    }
}

/** What it's about: a line over the listing's title, which opens it. */
@Composable
private fun About(over: String, quantity: Int, title: String, lot: Long, nav: Nav) {
    Column {
        Text(over, style = T.muted)
        TextLink((if (quantity > 1) "$quantity × " else "") + title, { nav.push(Route.Listing(lot)) })
    }
}

/** One thing said on it: who and when, their words, and their pictures to tap. */
@Composable
private fun Said(m: DisputeMessage, w: DisputeWords, pictures: Map<Long, ByteArray>, open: (Long) -> Unit) {
    val ours = m.role != "buyer" && m.role != "seller"
    Filled(if (ours) C.sunSoft else if (m.mine) C.blueSoft else C.panel, Modifier.fillMaxWidth(), round = 22.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
        Text("${DisputeLines.from(m.role, m.to, m.mine, w)} · ${DisputeLines.whenSaid(m.at)}", style = T.label)
        SelectionContainer { Text(m.body, style = T.body) }
        if (m.pictures.isNotEmpty()) Tiles {
            m.pictures.forEachIndexed { i, p ->
                val bytes = pictures[p.id]
                PictureTile(bytes, w["picture", mapOf("n" to "${i + 1}")], if (bytes == null) Modifier else Modifier.clickable(role = Role.Button) { open(p.id) })
            }
        }
    }
}

/** Their words, and pictures from the phone or its camera; each picture can be taken off again before it's sent. */
@Composable
private fun Writing(message: ReportMessage, label: String, hint: String, picturesHint: String?, w: DisputeWords, shared: Shared, actions: PhotoActions) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LongField(label, message.body, { message.body = it.take(w.limits.max) }, hint = "$hint ${message.body.length} / ${w.limits.max}")
        if (picturesHint != null) {
            Text(w["pictures"], style = T.label)
            Text(picturesHint, style = T.small)
        }
        if (message.pictures.isNotEmpty()) Tiles {
            message.pictures.forEachIndexed { i, bytes ->
                val name = w["picture", mapOf("n" to "${i + 1}")]
                PictureTile(bytes, name) {
                    Box(
                        Modifier.align(Alignment.TopEnd).padding(6.dp).size(28.dp).background(C.night.copy(alpha = 0.8f), CircleShape)
                            .clickable(role = Role.Button) { message.drop(i) }.semantics { contentDescription = "${w["remove"]}: $name" },
                        contentAlignment = Alignment.Center,
                    ) { Glyph(Ico.Close, size = 14.dp, color = Color.White) }
                }
            }
        }
        if (message.room > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(if (message.preparing) "…" else w["addPictures"], actions.choose, Modifier.weight(1f), kind = ButtonKind.Soft, enabled = !message.preparing)
                actions.camera?.let { PillButton(shared.words.sell.photos["camera"], it, Modifier.weight(1f), kind = ButtonKind.Soft, icon = Ico.Camera, enabled = !message.preparing) }
            }
        }
        message.problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    }
}

/** Pictures side by side: three across on a phone, more where there's room. */
@Composable
private fun Tiles(content: @Composable () -> Unit) = CardGrid(min = 96.dp, gap = 8.dp, content = content)

/** A picture from its own bytes (null while it's on its way): never an address, so nothing keeps a copy. */
@Composable
private fun PictureTile(bytes: ByteArray?, name: String, modifier: Modifier = Modifier, over: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit = {}) {
    Box(Modifier.then(modifier).aspectRatio(1f).clip(RoundedCornerShape(14.dp)).background(C.soft)) {
        AsyncImage(bytes, contentDescription = name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        over()
    }
}

/** The phone's photos and its camera, for what someone's writing on a report. */
@Composable
private fun pictureActions(message: ReportMessage): PhotoActions {
    val context = LocalContext.current
    val app = context.applicationContext
    val redraw = { uri: Uri, side: Int -> redrawn(app, uri, side) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(5)) { uris -> message.add(uris, redraw = redraw) }
    // what the camera writes is read once, then gone
    val file = remember { File(context.cacheDir, "camera").apply { mkdirs() }.resolve("report.jpg") }
    val shot = remember { FileProvider.getUriForFile(context, "${context.packageName}.photos", file) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        if (ok) message.add(listOf(shot), after = { file.delete() }, redraw) else file.delete()
    }
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    return PhotoActions(
        choose = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        camera = if (hasCamera) ({ runCatching { camera.launch(shot) } }) else null,
    )
}
