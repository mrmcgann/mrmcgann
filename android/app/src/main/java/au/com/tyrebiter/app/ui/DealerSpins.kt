package au.com.tyrebiter.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.SpinWork
import au.com.tyrebiter.app.TyrebiterApplication
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.DealerSpins
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SpinJob
import au.com.tyrebiter.app.data.SpinListing
import au.com.tyrebiter.app.data.SpinMakeWords
import au.com.tyrebiter.app.data.SpinSender
import au.com.tyrebiter.app.data.SpinStore
import au.com.tyrebiter.app.data.WaitingSpin
import au.com.tyrebiter.app.data.blurNewSpins
import au.com.tyrebiter.app.data.blurSpin
import au.com.tyrebiter.app.data.dealerSpins
import au.com.tyrebiter.app.data.removeInside
import au.com.tyrebiter.app.data.removeSpin
import au.com.tyrebiter.app.data.turnInside
import au.com.tyrebiter.app.data.turnSpin
import au.com.tyrebiter.app.data.unblurSpin
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * A business's 360° spins in the app (build 17; register section 121): its open listings with each one's spin, its inside and
 * its hotspots, the spins taken with this device that haven't been sent yet, and what can be done with each. The website's
 * page (/dealer/spins) with a camera: the same words, the same calls.
 */
class SpinsModel(private val member: MemberSession, val work: SpinWork?) : ViewModel() {
    val api = member.api
    var page by mutableStateOf<DealerSpins?>(null)
    var failed by mutableStateOf(false)
    /** They aren't a business's, or their part on its team doesn't make spins: the API's words. */
    var refused by mutableStateOf<String?>(null)
    var find by mutableStateOf("")
    /** The button that's working, and the one asked about ("remove:123"). */
    var busy by mutableStateOf<String?>(null)
    var asking by mutableStateOf<String?>(null)
    /** What was done, or went wrong. */
    var said by mutableStateOf<Said?>(null)
    /** The last spin that was sent and said so. */
    private var told = 0L

    /** [say], beside what was pressed: a [part] of a listing's page, or the business's page (no [lot]). One that's just been
     *  [sent] is said on both. */
    data class Said(val lot: Long?, val part: Part?, val say: Say, val sent: Boolean = false)
    enum class Part { Outside, Inside }

    fun listing(id: Long): SpinListing? = page?.listings?.firstOrNull { it.id == id }
    fun said(lot: Long? = null, part: Part? = null): Say? = said?.takeIf { it.lot == lot && it.part == part || lot == null && it.sent }?.say

    suspend fun load() {
        try {
            val p = api.dealerSpins()
            page = p
            failed = false
            refused = null
            work?.sender?.know(p.listings)
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            val words = member.words(e)
            if (e is ApiFailure && !e.offline && e.status in 400..499) refused = words
            else if (page == null) failed = true
        }
    }

    fun reload() { viewModelScope.launch { load() } }

    /** One's just gone on its listing: the listings as they are now, and said once. */
    suspend fun sent(s: SpinSender.Sent, words: SpinMakeWords) {
        if (s.at <= told) return
        told = s.at
        load()
        said = Said(s.lot, Part.Outside, Say(true, MemberWords.fill(words.app["sent"], mapOf("title" to s.title))), sent = true)
    }

    /** One of a listing's buttons (or, with no listing, the business's own): done, then the page as it is now. */
    fun act(name: String, on: Long?, done: String, work: suspend () -> Unit) {
        if (busy != null) return
        busy = name
        said = null
        val part = if (on == null) null else if (name.startsWith("inside")) Part.Inside else Part.Outside
        viewModelScope.launch {
            try {
                work()
                asking = null
                load()
                said = Said(on, part, Say(true, done))
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                said = Said(on, part, Say(false, member.words(e)))
            } finally {
                busy = null
            }
        }
    }

    /** A spin looked at and used: kept on this device, and on its way. */
    suspend fun keep(of: SpinOf, taken: SpinTaken) {
        val w = work ?: return
        val user = api.auth.tokens?.member ?: return
        w.sender.add(
            WaitingSpin(SpinStore.newId(), user, of.lot, of.title.takeIf { of.lot != null }, of.stock, reverse = taken.reverse, blur = taken.blur, takenAt = System.currentTimeMillis()),
            taken.pictures,
        )
        said = null
        w.send()
    }

    fun again(spin: WaitingSpin) { viewModelScope.launch { work?.run { sender.again(spin); send() } } }
    fun drop(spin: WaitingSpin) { viewModelScope.launch { work?.sender?.remove(spin); asking = null } }
}

@Composable
private fun rememberSpins(): SpinsModel {
    val member = LocalMember.current
    val work = (LocalContext.current.applicationContext as? TyrebiterApplication)?.spins
    return viewModel(key = "dealer-spins") { SpinsModel(member, work) }
}

/** What's waiting on this device, and how the connection is, kept up to date while a page shows them. */
@Composable
private fun rememberWaiting(model: SpinsModel, w: SpinMakeWords): WaitingView {
    val work = model.work ?: return WaitingView()
    val waiting by work.sender.waiting.collectAsState()
    val now by work.sender.now.collectAsState()
    val sent by work.sender.sent.collectAsState()
    val connection by remember(work) { work.connections() }.collectAsState(work.connection())
    LaunchedEffect(work) { work.wake() }
    LaunchedEffect(sent) { sent?.let { model.sent(it, w) } }
    return remember(waiting, now, connection, work.wifiOnly, model.page) { WaitingView(waiting, now, waiting.associate { it.id to work.sender.state(it).first }) }
}

/** How many spins are on this device that haven't been sent, for the menu. */
@Composable
fun spinsWaiting(): Int = (LocalContext.current.applicationContext as? TyrebiterApplication)?.spins?.sender?.waiting?.collectAsState()?.value?.size ?: 0

/** The waiting spins as they're drawn: each one's state, and the one being sent. */
data class WaitingView(val spins: List<WaitingSpin> = emptyList(), val now: SpinSender.Now? = null, val states: Map<String, SpinJob.State> = emptyMap())

// ---- the business's page

@Composable
fun DealerSpinsScreen(shared: Shared, nav: Nav) {
    val model = rememberSpins()
    val waiting = rememberWaiting(model, shared.words.spinMake)
    var taking by remember { mutableStateOf<SpinOf?>(null) }
    var wifiOnly by remember { mutableStateOf(model.work?.wifiOnly == true) }
    LaunchedEffect(model) { model.load() }
    OnRefresh(model::reload)
    DealerSpinsContent(model, waiting, wifiOnly, { wifiOnly = it; model.work?.wifiOnly = it }, shared, nav) { taking = it }
    taking?.let { of -> TakeSpin(of, model, shared) { taking = null } }
}

/** The camera, for a listing or a stock number. */
@Composable
private fun TakeSpin(of: SpinOf, model: SpinsModel, shared: Shared, close: () -> Unit) {
    val work = model.work ?: return
    val blur = model.page?.blur
    SpinCameraDialog(of, blur?.on?.takeIf { blur.ready }, work.store::taking, shared, { model.keep(of, it) }) {
        work.store.taken()
        close()
    }
}

/** The page as it's drawn: what's waiting, how new spins are made, then the listings. */
@Composable
fun DealerSpinsContent(model: SpinsModel, waiting: WaitingView, wifiOnly: Boolean, onWifi: (Boolean) -> Unit, shared: Shared, nav: Nav, take: (SpinOf) -> Unit) {
    val w = shared.words.spinMake
    val p = w.page
    val page = model.page
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(p["title"], nav)
        LazyColumn(
            Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = Shape.gutter, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item("lede") { Text(w.app["lede"], style = T.muted) }
            val refused = model.refused
            when {
                refused != null -> item("refused") { Notice(refused) }
                page == null && model.failed -> item("failed") { Empty(p["failed"], "") { PillButton(p["again"], { model.failed = false; model.reload() }) } }
                page == null -> item("loading") { Loading() }
                else -> {
                    if (waiting.spins.isNotEmpty()) item("waiting") { WaitingBox(model, waiting, w) }
                    model.said()?.let { item("said") { Said(it) } }
                    if (!page.live) item("not-live") { Empty(p["notLive"], "") }
                    else if (!page.can) item("no-package") {
                        Empty(p["noPackage"], if (page.owner) "" else p["noPackageTeam"]) {
                            if (page.owner) PillButton(p["noPackageOwner"], { nav.web("/account/store") }, Modifier.fillMaxWidth())
                        }
                    } else item("making") { Making(model, page, wifiOnly, onWifi, w, take) }
                    if (page.listings.isEmpty()) item("none") { Text(p["none"], style = T.muted) }
                    else {
                        if (page.listings.size > 6) item("find") { Field(w.app["find"], model.find, { model.find = it }) }
                        val found = page.listings.filter { it.matches(model.find) }
                        if (found.isEmpty()) item("no-match") { Text(w.app["noMatch"], style = T.muted) }
                        items(found, key = { it.id }) { l -> ListingRow(l, w) { nav.push(Route.DealerSpin(l.id)) } }
                    }
                    item("rules") {
                        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { p.list("rules").forEach { Text("• $it", style = T.small) } }
                    }
                }
            }
        }
    }
}

/** How new spins are made: blurred or not, on Wi-Fi only, and one of something that isn't listed yet. */
@Composable
private fun Making(model: SpinsModel, page: DealerSpins, wifiOnly: Boolean, onWifi: (Boolean) -> Unit, w: SpinMakeWords, take: (SpinOf) -> Unit) {
    var typing by rememberSaveable { mutableStateOf(false) }
    var stock by rememberSaveable { mutableStateOf("") }
    var problem by rememberSaveable { mutableStateOf<String?>(null) }
    Filled(C.panel, Modifier.fillMaxWidth(), gap = 12.dp) {
        if (page.blur.ready) {
            if (page.blur.set) {
                SwitchRow(w.blur["setting"], page.blur.on) { on -> model.act("blur-new", null, w.blur[if (on) "settingOn" else "settingOff"]) { model.api.blurNewSpins(on) } }
                Text(w.blur["settingHint"], style = T.small)
            } else Text("${w.blur[if (page.blur.on) "settingOn" else "settingOff"]} ${w.blur["settingTeam"]}", style = T.muted)
            HorizontalDivider(color = C.line)
        }
        SwitchRow(w.app["wifiOnly"], wifiOnly, onWifi)
        Text(w.app["wifiHint"], style = T.small)
    }
    Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (!typing) TextLink(w.app["notListed"], { typing = true })
        else Filled(C.panel, Modifier.fillMaxWidth(), gap = 12.dp) {
            Text(w.app["notListed"], style = T.title, modifier = Modifier.semantics { heading() })
            Field(w.app["stock"], stock, { stock = it; problem = null }, error = problem, hint = w.app["stockHint"])
            PillButton(w.app["take"], {
                problem = w.stockProblem(stock)
                if (problem == null) {
                    val number = stock.trim()
                    // one that's listed after all is that listing's
                    val listed = page.listings.firstOrNull { it.stockRef?.trim().equals(number, ignoreCase = true) }
                    take(if (listed != null) SpinOf(listed.id, listed.title, null) else SpinOf(null, MemberWords.fill(w.page["stock"], mapOf("stock" to number)), number))
                    typing = false
                    stock = ""
                }
            }, Modifier.fillMaxWidth())
            PillButton(w.app["cancel"], { typing = false; problem = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
        }
    }
}

/** One of the listings: its photo, its stock number, and the spin it has. */
@Composable
private fun ListingRow(l: SpinListing, w: SpinMakeWords, open: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).testTag("spin-listing-${l.id}"),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(104.dp, 78.dp).clip(RoundedCornerShape(Shape.field)).background(C.panel2)) {
            AsyncImage(l.coverUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(l.title, style = T.strong, maxLines = 2, overflow = TextOverflow.Ellipsis)
            facts(l, w).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
            Text(l.spin?.let(w::line) ?: w.page["noSpin"], style = T.small.copy(color = if (l.spin != null) C.ink2 else C.muted))
            if (l.spots.all > 0) Text(w.line(l.spots), style = T.small.copy(color = C.ink2))
        }
        Glyph(Ico.Chevron, size = 16.dp, color = C.muted)
    }
}

/** "Stock number H123 · Draft" */
private fun facts(l: SpinListing, w: SpinMakeWords): String = listOfNotNull(
    l.stockRef?.takeIf { it.isNotBlank() }?.let { MemberWords.fill(w.page["stock"], mapOf("stock" to it)) },
    when (l.status) { "draft" -> w.page["draft"]; "scheduled" -> w.page["scheduled"]; else -> null },
).joinToString(" · ")

// ---- what's waiting on this device

@Composable
private fun WaitingBox(model: SpinsModel, waiting: WaitingView, w: SpinMakeWords) {
    Filled(C.sun, Modifier.fillMaxWidth().testTag("spins-waiting"), gap = 14.dp) {
        Text(w.app["waitingTitle"], style = T.h, modifier = Modifier.semantics { heading() })
        Text(w.app["onlyHere"], style = T.body.copy(color = C.ink2))
        waiting.spins.forEach { Waiting(model, it, waiting, w, named = true) }
    }
}

/** One spin on this device: what it's of, where it's up to, and what can be done about it. */
@Composable
private fun Waiting(model: SpinsModel, spin: WaitingSpin, waiting: WaitingView, w: SpinMakeWords, named: Boolean) {
    val a = w.app
    val now = waiting.now?.takeIf { it.id == spin.id }
    val state = waiting.states[spin.id] ?: SpinJob.State.Send
    val ask = "drop:${spin.id}"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (named) Text(spin.title ?: MemberWords.fill(w.page["stock"], mapOf("stock" to spin.stock.orEmpty())), style = T.strong)
        val line = when {
            now?.blurring == true -> a["blurring"]
            now != null -> MemberWords.fill(a["sending"], mapOf("pct" to (now.gone * 100).toInt().toString()))
            state == SpinJob.State.Listing -> MemberWords.fill(a["waitsListing"], mapOf("stock" to spin.stock.orEmpty()))
            state == SpinJob.State.Stopped -> if (spin.sent) MemberWords.fill(w.blur["notBlurred"], mapOf("why" to spin.why.orEmpty())) else spin.why.orEmpty()
            state == SpinJob.State.Offline -> a["waitsOnline"]
            state == SpinJob.State.Wifi -> a["waitsWifi"]
            else -> a["next"]
        }
        Text(line, style = T.body, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (now != null) LinearProgressIndicator(progress = { if (now.blurring) 1f else now.gone }, Modifier.fillMaxWidth(), color = C.ink, trackColor = C.bg.copy(alpha = 0.5f))
        else if (model.asking == ask) {
            Text(a["removeAsk"], style = T.strong)
            EqualRow {
                PillButton(a["removeYes"], { model.drop(spin) }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, height = 46.dp)
                PillButton(a["removeNo"], { model.asking = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
            }
        } else EqualRow {
            if (state == SpinJob.State.Stopped) PillButton(a["retry"], { model.again(spin) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 46.dp)
            if (state == SpinJob.State.Wifi) PillButton(a["now"], { model.again(spin) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, height = 46.dp)
            if (spin.sent) PillButton(a["leaveBlur"], { model.drop(spin) }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
            else PillButton(a["remove"], { model.asking = ask }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
        }
    }
}

// ---- one listing's

@Composable
fun DealerSpinScreen(id: Long, shared: Shared, nav: Nav) {
    val model = rememberSpins()
    val waiting = rememberWaiting(model, shared.words.spinMake)
    var taking by remember { mutableStateOf<SpinOf?>(null) }
    var looking by remember { mutableStateOf(false) }
    var facing by remember { mutableStateOf(false) }
    var inside by remember { mutableStateOf(false) }
    var spots by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(model) { if (model.page == null) model.load() }
    OnRefresh(model::reload)
    val l = model.listing(id)
    if (spots && l != null) {
        val leave = { spots = false; model.reload() }
        BackHandler(onBack = leave)
        Column(Modifier.fillMaxSize().background(C.bg)) {
            CompositionLocalProvider(LocalWayBack provides true) { TopBar(shared.words.spinMake.page["title"], nav.backTo(leave)) }
            SpotsEditor(id, shared, leave)
        }
        return
    }
    DealerSpinContent(model, id, waiting, shared, nav, SpinDoing({ taking = it }, { looking = true }, { facing = true }, { inside = true }, { spots = true }))
    taking?.let { of -> TakeSpin(of, model, shared) { taking = null } }
    if (looking) l?.spin?.let { SpinViewer(it.view(l.inside), l.title, shared) { looking = false } }
    if (facing) l?.inside?.let { i ->
        InsideFacing(i.view, l.title, shared, model.busy == "inside-turn", { heading ->
            model.act("inside-turn", id, shared.words.spinMake.insides["turned"]) { model.api.turnInside(id, heading); facing = false }
        }) { facing = false }
    }
    if (inside && l != null) InsideMaker(l, model, shared) { inside = false }
}

/** What was done, or went wrong. */
@Composable
private fun Said(say: Say) = Notice(say.text, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, ok = say.ok)

/** What a listing's buttons open. */
class SpinDoing(val take: (SpinOf) -> Unit, val look: () -> Unit, val inside: () -> Unit, val chooseInside: () -> Unit, val spots: () -> Unit)

/** A listing's page as it's drawn: its spin of the outside, its photo of the inside, and its hotspots. */
@Composable
fun DealerSpinContent(model: SpinsModel, id: Long, waiting: WaitingView, shared: Shared, nav: Nav, doing: SpinDoing) {
    val w = shared.words.spinMake
    val l = model.listing(id)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.page["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            val refused = model.refused
            when {
                refused != null -> Notice(refused)
                l == null && model.failed -> CantReach({ model.failed = false; model.reload() })
                l == null && model.page == null -> Loading()
                l == null -> Empty(w.page["none"], "")
                else -> {
                    ScreenHead(l.title, facts(l, w))
                    Outside(model, l, waiting, w, doing)
                    InsideBox(model, l, w, doing)
                    if (l.spin != null || l.inside != null) SpotsBox(l, shared.words.spots.word("title"), w, doing)
                }
            }
        }
    }
}

/** The spin of the outside: look at it, take it (again), turn it the other way, blur it, take it off. */
@Composable
private fun Outside(model: SpinsModel, l: SpinListing, waiting: WaitingView, w: SpinMakeWords, doing: SpinDoing) {
    val p = w.page
    val b = w.blur
    val spin = l.spin
    val busy = model.busy != null
    val can = model.page?.can == true
    Filled(C.panel, Modifier.fillMaxWidth().testTag("spin-outside"), gap = 12.dp) {
        Text(w.app["outside"], style = T.h, modifier = Modifier.semantics { heading() })
        waiting.spins.filter { it.lot == l.id }.forEach { Waiting(model, it, waiting, w, named = false) }
        model.said(l.id, SpinsModel.Part.Outside)?.let { Said(it) }
        if (spin == null) Text(p["noSpin"], style = T.muted)
        else {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).clip(RoundedCornerShape(Shape.field)).background(C.panel2).clickable(role = Role.Button, onClickLabel = p["look"], onClick = doing.look)) {
                AsyncImage(spin.urls.firstOrNull(), contentDescription = p["look"], contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                Box(Modifier.align(Alignment.BottomCenter).padding(12.dp).background(C.card.copy(alpha = 0.92f), RoundedCornerShape(50)).padding(horizontal = 14.dp, vertical = 8.dp)) {
                    Text(p["look"], style = T.strong)
                }
            }
            Text(w.line(spin), style = T.muted)
            if (spin.blurred) Text(b["blurred"], style = T.label)
        }
        if (can) PillButton(w.app[if (spin == null) "take" else "again"], { doing.take(SpinOf(l.id, l.title, null)) }, Modifier.fillMaxWidth(), enabled = !busy, kind = if (spin == null) ButtonKind.Blue else ButtonKind.Dark)
        if (spin == null) return@Filled
        val ask = "remove:${l.id}"
        if (model.asking == ask) {
            Text(p["removeAsk"], style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            PillButton(p["removeYes"], { model.act("remove", l.id, p["removed"]) { model.api.removeSpin(l.id) } }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = !busy)
            PillButton(p["removeNo"], { model.asking = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            return@Filled
        }
        if (can) PillButton(p["turn"], { model.act("turn", l.id, p["turned"]) { model.api.turnSpin(l.id, !spin.reverse) } }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
        if (spin.blurred) PillButton(b["off"], { model.act("unblur", l.id, b["offDone"]) { model.api.unblurSpin(l.id) } }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
        else if (can && model.page?.blur?.ready == true) {
            PillButton(b["blur"], { model.act("blur", l.id, b["saved"]) { model.api.blurSpin(l.id) } }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            Text(if (model.busy == "blur") b["blurring"] else b["how"], style = T.small, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
        TextLink(p["remove"], { model.asking = ask; model.said = null }, colour = C.badInk)
    }
}

/** The inside: one 360° photo, looked round, faced another way, changed or taken off. */
@Composable
private fun InsideBox(model: SpinsModel, l: SpinListing, w: SpinMakeWords, doing: SpinDoing) {
    val i = w.insides
    val inside = l.inside
    val busy = model.busy != null
    val can = model.page?.can == true
    Filled(C.panel, Modifier.fillMaxWidth().testTag("spin-inside"), gap = 12.dp) {
        Text(i["part"], style = T.h, modifier = Modifier.semantics { heading() })
        model.said(l.id, SpinsModel.Part.Inside)?.let { Said(it) }
        Text(if (inside == null) i["none"] else w.line(inside), style = T.muted)
        if (inside == null) Text(i["lede"], style = T.small)
        if (l.spin == null) Text(i["needsSpin"], style = T.small)
        val ask = "inside:${l.id}"
        if (inside == null) {
            if (can) PillButton(i["add"], doing.chooseInside, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
        } else if (model.asking == ask) {
            Text(i["removeAsk"], style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            PillButton(i["removeYes"], { model.act("inside-remove", l.id, i["removed"]) { model.api.removeInside(l.id) } }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = !busy)
            PillButton(i["removeNo"], { model.asking = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
        } else {
            PillButton(i["look"], doing.inside, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            if (can) PillButton(i["another"], doing.chooseInside, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            TextLink(i["remove"], { model.asking = ask; model.said = null }, colour = C.badInk)
        }
    }
}

/** Its hotspots: how many, and the way to them. */
@Composable
private fun SpotsBox(l: SpinListing, title: String, w: SpinMakeWords, doing: SpinDoing) {
    Filled(C.panel, Modifier.fillMaxWidth().testTag("spin-spots"), gap = 12.dp) {
        Text(title, style = T.h, modifier = Modifier.semantics { heading() })
        Text(w.line(l.spots), style = T.muted)
        if (l.spots.all == 0) Text(w.spots["lede"], style = T.small)
        PillButton(w.openSpots(l.spots.all), doing.spots, Modifier.fillMaxWidth(), kind = ButtonKind.White)
    }
}

/** Over everything: the inside to look round, with the way it starts facing to change. */
@Composable
private fun InsideFacing(inside: au.com.tyrebiter.app.data.SpinInside, title: String, shared: Shared, busy: Boolean, face: (Int) -> Unit, close: () -> Unit) {
    val i = shared.words.spinMake.insides
    val looking = rememberLooking(inside, shared)
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        OnBlack {
            InsidePane(inside, title, shared, looking = looking)
            Row(Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(i["startHere"], { face(looking.heading) }, kind = ButtonKind.White, height = 44.dp, enabled = !busy)
                Box(Modifier.weight(1f))
                PillButton("Close", close, kind = ButtonKind.Dark, height = 44.dp)
            }
        }
    }
}
