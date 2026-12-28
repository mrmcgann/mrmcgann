package au.com.tyrebiter.app.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CourierBooking
import au.com.tyrebiter.app.data.CourierEstimate
import au.com.tyrebiter.app.data.CourierForm
import au.com.tyrebiter.app.data.CourierOption
import au.com.tyrebiter.app.data.CourierOrder
import au.com.tyrebiter.app.data.CourierParty
import au.com.tyrebiter.app.data.CourierPrices
import au.com.tyrebiter.app.data.CourierWords
import au.com.tyrebiter.app.data.Couriers
import au.com.tyrebiter.app.data.EstimateOption
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Parcel
import au.com.tyrebiter.app.data.ParcelDraft
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.askAboutCourier
import au.com.tyrebiter.app.data.buyCourier
import au.com.tyrebiter.app.data.cancelCourier
import au.com.tyrebiter.app.data.confirmCourier
import au.com.tyrebiter.app.data.courier
import au.com.tyrebiter.app.data.courierEstimate
import au.com.tyrebiter.app.data.courierForm
import au.com.tyrebiter.app.data.courierLabel
import au.com.tyrebiter.app.data.courierPrices
import au.com.tyrebiter.app.data.couriers
import au.com.tyrebiter.app.data.sendShipping
import au.com.tyrebiter.app.data.serviceInvoice
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlin.math.max

// Shipping estimates and Book a courier (migration 162; register section 116), the website's in the app: what a courier would
// cost to each state, under a seller's own shipping costs; a courier booked for a sale by its seller, or by a buyer who can't
// get there, or for anything else; and where each one is. Paid for first, as anything bought on its own is (ServicePay). The
// words are the website's (shared.json "words.courier"), and where a booking is now is said by the API.

// ---- the parcel

/** What something's sent in: a bag or a box, its sides, its weight, and how many the same. The same boxes in List an item, on
 *  a shipping template and when a courier's booked. */
@Composable
fun ParcelFields(d: ParcelDraft, c: CourierWords, change: (ParcelDraft) -> Unit) {
    val w = c.parcel
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        RadioRow(w["bag"], d.kind == "bag", under = w["bagHint"]) { change(d.copy(kind = "bag")) }
        RadioRow(w["box"], d.kind == "box", under = w["boxHint"]) { change(d.copy(kind = "box")) }
        // two and two on a phone, so each one's name is on a line
        val sizes: List<@Composable () -> Unit> = listOf(
            { Field(w["length"], d.length, { change(d.copy(length = it.take(6))) }, kind = FieldKind.Number) },
            { Field(w["width"], d.width, { change(d.copy(width = it.take(6))) }, kind = FieldKind.Number) },
            { Field(w["height"], d.height, { change(d.copy(height = it.take(6))) }, kind = FieldKind.Number) },
            { Field(w["weight"], d.weight, { change(d.copy(weight = it.take(6))) }, kind = FieldKind.Decimal) },
        )
        sizes.chunked(if (LocalAppWindow.current.side) 4 else 2).forEach { row -> EqualRow(gap = 10.dp) { row.forEach { it() } } }
        Text(w["hint"], style = T.small)
        Pick(w["count"], (1..max(c.limits.count, 1)).map { FilterOption("$it", "$it") }, d.count, "1", hint = w["countHint"]) { change(d.copy(count = it.ifEmpty { "1" })) }
    }
}

/** A suburb, its state and postcode, to type. */
@Composable
private fun PlaceFields(p: CourierParty, shared: Shared, change: (CourierParty) -> Unit) {
    val w = shared.words.courier.form
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(w["suburb"], p.suburb, { change(p.copy(suburb = it.take(60))) }, kind = FieldKind.Suburb)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Pick(w["state"], shared.words.sell.states.map { FilterOption(it, it) }, p.state, w["state"], Modifier.weight(1f)) { change(p.copy(state = it)) }
            Field(w["postcode"], p.postcode, { v -> change(p.copy(postcode = v.filter { it.isDigit() }.take(4))) }, Modifier.weight(1f), kind = FieldKind.Postcode)
        }
    }
}

// ---- an estimate

/** What prices are for: a parcel, and where it goes from. */
private data class Priced(val parcel: ParcelDraft, val places: List<String>)

/**
 * What a courier would cost, worked out under a seller's own shipping costs: what they send it in, the prices they've seen, and
 * how it went. Kept with the listing or template it's on while the phone turns.
 */
class CourierCosts(private val member: MemberSession, private val scope: CoroutineScope) {
    var parcel by mutableStateOf(ParcelDraft())
    var open by mutableStateOf(false)
    /** Where they'd send from, once they've changed it (a template's: it isn't anywhere). */
    var typed by mutableStateOf<CourierParty?>(null)
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    /** They've put them on it. */
    var used by mutableStateOf(false)
    private var got by mutableStateOf<Pair<CourierEstimate, Priced>?>(null)

    private fun priced(from: CourierParty) = Priced(parcel, listOf(from.suburb, from.state, from.postcode))

    /** The last prices, while they're for what's asked now: another parcel or another place, and they're not shown. */
    fun prices(from: CourierParty): CourierEstimate? = got?.takeIf { it.second == priced(from) }?.first

    /** Prices that have been asked for already (a picture's). */
    fun show(e: CourierEstimate, from: CourierParty) {
        open = true
        got = e to priced(from)
    }

    /** On another listing or template: what that's sent in, and nothing asked yet. */
    fun start(p: Parcel?) {
        parcel = ParcelDraft.of(p)
        open = false
        typed = null
        problem = null
        used = false
        got = null
    }

    fun ask(from: CourierParty, template: Boolean, c: CourierWords) {
        val sent = parcel.typed
        val now = priced(from)
        problem = if (!template && listOf(from.suburb, from.state, from.postcode).any { it.isEmpty() }) c.estimate["noPlace"] else c.problem(sent)
        if (problem != null || busy) return
        busy = true
        scope.launch {
            try {
                got = member.api.courierEstimate(from, sent) to now
                used = false
            } catch (x: CancellationException) {
                throw x
            } catch (x: Exception) {
                problem = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    /** What it's sent in as it's kept with a listing or a template: once it's all there, else none ([JsonNull]); null, so it's
     *  left as it is, while couriers are off. */
    fun kept(on: Boolean, c: CourierWords, carried: Boolean = true): JsonElement? =
        if (!on) null else if (carried && c.problem(parcel.typed) == null) parcel.typed.json else JsonNull
}

/**
 * "What would a courier cost?" (the website's CourierEstimate): what it's sent in, then what it costs to each state at our
 * prices, and the ways to put them on the listing or [template], which stay the seller's to change.
 */
@Composable
fun CourierEstimateBox(costs: CourierCosts, home: CourierParty, template: Boolean, shared: Shared, use: (List<EstimateOption>) -> Unit) {
    val c = shared.words.courier
    val w = c.estimate
    val from = if (template) costs.typed ?: home else home
    Filled(C.panel, Modifier.fillMaxWidth().testTag("courier-estimate"), round = 22.dp, pad = PaddingValues(16.dp), gap = 14.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(w["title"], style = T.title, modifier = Modifier.semantics { heading() })
            Text(w["lead"], style = T.small)
        }
        if (!costs.open) {
            PillButton(w["open"], { costs.open = true }, Modifier.testTag("courier-open"), kind = ButtonKind.Soft, height = 46.dp)
            return@Filled
        }
        if (template) {
            Text(w["place"], style = T.label)
            PlaceFields(from, shared) { costs.typed = it }
        }
        Text(c.parcel["title"], style = T.label)
        ParcelFields(costs.parcel, c) { costs.parcel = it }
        costs.problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
        val e = costs.prices(from)
        PillButton(
            w[if (costs.busy) "busy" else if (e == null) "go" else "again"], { costs.ask(from, template, c) },
            Modifier.fillMaxWidth().testTag("courier-ask"), kind = ButtonKind.Dark, enabled = !costs.busy,
        )
        if (e == null) return@Filled
        Text(c.asked(e), style = T.small, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        Column {
            Line(w.list("columns"), T.small)
            e.states.forEach { s ->
                HorizontalDivider(color = C.line)
                Line(listOf(c.state(s.state), c.cell(s, regional = false), c.cell(s, regional = true)), T.muted.copy(color = C.ink))
            }
        }
        e.choices.forEach { way ->
            val one = way.options.singleOrNull()
            val label = w[if (one != null) "useOne" else "use"]
            Filled(C.card, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(14.dp), gap = 8.dp) {
                Text(way.title + (one?.let { ": ${MemberWords.moneyAuto(it.cost)}" } ?: ""), style = T.strong)
                Text(way.note, style = T.small)
                PillButton(label, {
                    use(way.options)
                    costs.used = true
                }, Modifier.testTag("courier-use-${way.key}").semantics { contentDescription = "$label: ${way.title}" }, kind = ButtonKind.Soft, height = 44.dp)
            }
        }
        if (costs.used) Notice(w[if (template) "usedTemplate" else "used"], Modifier.semantics { liveRegion = LiveRegionMode.Polite }, ok = true)
        Text(w["foot"], style = T.small)
    }
}

/** A line of the table: a state, its main city's price and its regional one, each as wide as the next. */
@Composable
private fun Line(cells: List<String>, style: TextStyle) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        cells.forEach { Text(it, style = style, modifier = Modifier.weight(1f)) }
    }
}

// ---- a booking's parts

/** Its colour, by how it's going: a quiet one is grey on the page, and white in a box that has a colour of its own. */
@Composable
@ReadOnlyComposable
private fun courierFill(tone: String, boxed: Boolean): Color = when (tone) {
    "good" -> C.mint
    "bad" -> C.sun
    else -> if (boxed) C.card else C.panel
}

/** Its label to print, fetched as the member and opened in the phone's PDF viewer, which prints it and passes it on. */
@Composable
fun CourierLabelButton(b: CourierBooking, shared: Shared, modifier: Modifier = Modifier) {
    val member = LocalMember.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    PillButton(shared.words.courier.page["label"], {
        busy = true
        problem = null
        scope.launch {
            try {
                openPdf(context, member.api.courierLabel(b.id), "courier-label-${b.ref}")
            } catch (x: CancellationException) {
                throw x
            } catch (x: Exception) {
                problem = member.words(x)
            } finally {
                busy = false
            }
        }
    }, modifier.testTag("courier-label"), kind = ButtonKind.Dark, enabled = !busy, height = 46.dp)
    problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
}

/**
 * A sale's courier, for either side of it (the website's SaleCourier): where the one that's booked is, with its tracking number
 * and, for whoever's handing it over, its label; or booking one, and for a seller who's still to say what shipping costs, what
 * a courier would cost. What can be done is the API's answer ([can]).
 */
@Composable
fun SaleCourier(invoice: String, b: CourierBooking?, can: String?, seller: Boolean, shared: Shared, nav: Nav) {
    val c = shared.words.courier
    if (b != null) {
        Filled(courierFill(b.tone, boxed = true), Modifier.fillMaxWidth().testTag("sale-courier"), round = 16.dp, pad = PaddingValues(14.dp), gap = 6.dp) {
            Text(b.title, style = T.strong)
            Text(c.saleLine(b, seller), style = T.body)
            b.number?.let { SelectionContainer { Text(MemberWords.fill(c.sale["track"], mapOf("number" to it)), style = T.body) } }
            if (b.label) CourierLabelButton(b, shared)
            TextLink(c.sale["see"], { nav.push(Route.Courier(b.id)) }, colour = if (b.tone == "good" || b.tone == "bad") C.brightLink else C.blue)
        }
    }
    val book = { nav.push(Route.NewCourier(invoice)) }
    when {
        can == "book" && seller -> {
            PillButton(c.sale[if (b == null) "book" else "again"], book, Modifier.fillMaxWidth().testTag("sale-courier-book"), icon = Ico.Truck)
            Text(c.sale["lead"], style = T.small)
        }
        can == "book" -> TextLink(c.sale["buyer"], book, Modifier.testTag("sale-courier-book"))
        can == "price" -> TextLink(c.sale["cost"], book)
    }
}

// ---- their bookings

/** The couriers a member has booked, newest first. Back from Stripe's page in the phone's browser, the one that's just been
 *  paid for is opened. */
@Composable
fun CouriersScreen(route: Route.Couriers, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var mine by remember { mutableStateOf<Couriers?>(null) }
    var failed by remember { mutableStateOf(false) }
    var checking by rememberSaveable { mutableStateOf(route.session != null) }
    var problem by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            mine = member.api.couriers()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (mine == null) failed = true
            member.words(x)
        }
    }
    LaunchedEffect(Unit) {
        val session = route.session
        if (session != null && checking) {
            val booked = try {
                untilItsIn { member.api.confirmCourier(session) }
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                problem = member.words(x)
                null
            }
            checking = false
            if (booked != null) nav.push(Route.Courier(booked.id))
        }
        load()
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.courier.page["title"], nav)
        Refreshable(::load) { CouriersContent(mine, failed, checking, problem, shared, nav) { scope.launch { load() } } }
    }
}

/** The list as it's drawn, with "Send something else" for anything that isn't a sale. */
@Composable
fun CouriersContent(mine: Couriers?, failed: Boolean, checking: Boolean, problem: String?, shared: Shared, nav: Nav, retry: () -> Unit = {}) {
    val c = shared.words.courier
    val w = c.page
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        ScreenHead("${w["title"]}.", w["lede"])
        if (checking) Says(w["confirming"])
        problem?.let { Notice(it) }
        when {
            mine == null && failed -> CantReach(retry)
            mine == null -> Loading()
            else -> {
                if (mine.on) PillButton(w["other"], { nav.push(Route.NewCourier()) }, Modifier.testTag("couriers-new"), icon = Ico.Box) else Says(c.form["off"])
                if (mine.couriers.isEmpty()) {
                    if (!checking) Text(w["none"], style = T.muted)
                } else {
                    Column { mine.couriers.forEach { b -> CourierRow(b) { nav.push(Route.Courier(b.id)) } } }
                }
            }
        }
    }
}

@Composable
private fun CourierRow(b: CourierBooking, open: () -> Unit) {
    HorizontalDivider(color = C.line)
    Column(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).semantics(mergeDescendants = true) {}.padding(vertical = 14.dp).testTag("courier-${b.id}"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(b.contents, style = T.strong, modifier = Modifier.weight(1f))
            b.price?.let { Text(MemberWords.moneyAuto(it), style = T.strong) }
        }
        Text("${b.route}, ${b.carrier}", style = T.small)
        Text(b.line, style = T.small)
        Tag(b.title, courierFill(b.tone, boxed = false))
    }
}

/** Something said in a quiet box. */
@Composable
private fun Says(words: String, modifier: Modifier = Modifier) {
    Filled(C.panel, modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) { Text(words, style = T.body) }
}

/** What can be done with a booking (the screen runs them; the screenshots never press them). */
class CourierActions(
    val cancel: () -> Unit = {}, val help: (reason: String, note: String) -> Unit = { _, _ -> }, val invoice: () -> Unit = {},
)

/**
 * One courier booking: where it is, its tracking number, what to do now it's booked (its label), where it's been, its facts,
 * cancelling it until the courier has it, and telling our team something's wrong. The other side of a sale sees where it is,
 * never what it cost. While it's being booked or cancelled it looks again by itself, as long as it's on screen.
 */
@Composable
fun CourierScreen(id: Long, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val w = shared.words.courier.page
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var doc by remember(id) { mutableStateOf<CourierBooking?>(null) }
    var missing by remember(id) { mutableStateOf(false) }
    var failed by remember(id) { mutableStateOf(false) }
    /** Goes up to look again: a change they made, or trying again. */
    var looks by remember(id) { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            doc = member.api.courier(id)
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (x is ApiFailure && x.status == 404) missing = true
            else {
                if (doc == null) failed = true
                member.words(x)
            }
        }
    }
    LaunchedEffect(id, looks) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            load()
            // then again by itself while it changes by itself: every few seconds for a minute, then less often
            var waited = 0L
            while (true) {
                val pause = doc?.lookAgain ?: break
                val next = if (waited < 60_000) pause else max(pause, 15_000)
                delay(next)
                waited += next
                load()
            }
        }
    }

    /** Asks for one thing at a time, and says what stopped it. */
    fun act(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                problem = member.words(x)
            } finally {
                busy = false
            }
        }
    }
    val b = doc
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["title"], nav)
        when {
            missing -> Empty(w["notFound"], "", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            b != null -> Refreshable(::load) {
                CourierContent(
                    b, busy, problem, shared, nav,
                    CourierActions(
                        cancel = { act { doc = member.api.cancelCourier(id); looks++ } },
                        help = { reason, note -> act { doc = member.api.askAboutCourier(id, reason, note); looks++ } },
                        invoice = { b.sale?.let { s -> act { openPdf(context, member.api.serviceInvoice(s.id), "tyrebiter-tax-invoice-${s.ref}") } } },
                    ),
                )
            }
            failed -> CantReach({ looks++ }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            else -> Loading()
        }
    }
}

/** A booking as it's drawn (the screenshots draw one from the API's own answer). */
@Composable
fun CourierContent(b: CourierBooking, busy: Boolean, problem: String?, shared: Shared, nav: Nav, actions: CourierActions = CourierActions()) {
    val c = shared.words.courier
    val w = c.page
    val todo = c.todo(b)
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(b.contents, style = T.d3, modifier = Modifier.semantics { heading() })
            Text("${b.route}, ${b.name}. ${b.ref}", style = T.muted)
        }
        Filled(
            courierFill(b.tone, boxed = false), Modifier.fillMaxWidth().testTag("courier-now").semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            pad = PaddingValues(20.dp), gap = 6.dp,
        ) {
            Text(b.title, style = T.h)
            Text(b.line, style = T.body)
        }
        if (b.status in setOf("booked", "collected", "delivered")) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(w["tracking"], style = T.small)
                    SelectionContainer { Text(b.number ?: w["noTracking"], style = if (b.number == null) T.body else T.title) }
                }
                b.number?.let { CopyButton(it, w["tracking"]) }
            }
        }
        if (todo.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (todo.size > 1) Text(w["todo"], style = T.title, modifier = Modifier.semantics { heading() })
                todo.forEachIndexed { i, step -> Text(if (todo.size > 1) "${i + 1}. $step" else step, style = T.body) }
                if (b.label) {
                    CourierLabelButton(b, shared, Modifier.fillMaxWidth())
                    if (todo.size > 1) Text(w["labelNone"], style = T.small)
                }
            }
        }
        b.asked?.let { Says(c.asked(it)) }
        b.answer?.let { Says(c.answer(it)) }
        if (b.events.isNotEmpty()) {
            Column {
                Text(w["events"], style = T.title, modifier = Modifier.padding(bottom = 8.dp).semantics { heading() })
                val zone = LocalZone.current
                val now = LocalNow.current
                b.events.forEach { e ->
                    HorizontalDivider(color = C.line)
                    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(e.what, style = T.body)
                        Text(e.time(zone, now()), style = T.small)
                    }
                }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { c.facts(b).forEach { (label, value) -> DetailLine(label, value) } }
        Column {
            // the sale it's for
            val title = b.listing
            val sale = b.invoice
            if (title != null && sale != null) TextLink("$title ›", { nav.push(if (b.role == "buyer") Route.Purchase(sale) else b.lot?.let(Route::MyListing) ?: Route.MyListings()) })
            // one on a business's account is on its monthly invoice
            b.sale?.takeIf { it.how != "account" }?.let { s -> TextLink("${w["invoice"]} ${s.ref}", { if (!busy) actions.invoice() }) }
            if (b.sale?.refunded == true) Text(shared.words.services["refunded"], style = T.muted)
        }
        if (b.canCancel) Cancel(busy, shared, actions.cancel)
        if (b.canAsk) SomethingWrong(b.asked, busy, c, actions.help)
        problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    }
}

/** Cancelling it, asked on the page. */
@Composable
private fun Cancel(busy: Boolean, shared: Shared, yes: () -> Unit) {
    val w = shared.words.courier.page
    var asking by rememberSaveable { mutableStateOf(false) }
    if (!asking) {
        TextLink(w["cancel"], { asking = true }, Modifier.testTag("courier-cancel"), colour = C.badInk)
        return
    }
    Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
        Text(w["cancelAsk"], style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        PillButton(w[if (busy) "cancelling" else "cancelYes"], yes, Modifier.fillMaxWidth().testTag("courier-cancel-yes"), kind = ButtonKind.Danger, enabled = !busy)
        PillButton(w["keep"], { asking = false }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
    }
}

/** Something's wrong with it: which, and what happened, for our team. Once it's sent ([asked]) it folds away. */
@Composable
private fun SomethingWrong(asked: String?, busy: Boolean, c: CourierWords, send: (String, String) -> Unit) = key(asked) { Asking(busy, c, send) }

@Composable
private fun Asking(busy: Boolean, c: CourierWords, send: (String, String) -> Unit) {
    val w = c.page
    var helping by rememberSaveable { mutableStateOf(false) }
    var reason by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    if (!helping) {
        TextLink(w["help"], { helping = true }, Modifier.testTag("courier-help"))
        return
    }
    Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 12.dp) {
        Text(w["help"], style = T.title, modifier = Modifier.semantics { heading() })
        Text(w["helpLead"], style = T.small)
        c.help.forEach { r -> RadioRow(r.label, reason == r.key) { reason = r.key } }
        LongField(w["helpNote"], note, { note = it.take(400) })
        PillButton(w[if (busy) "helpBusy" else "helpGo"], { send(reason, note) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy && reason.isNotEmpty())
        PillButton(w["helpClose"], { helping = false }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
    }
}

// ---- booking one

/** One end of it: where it's picked up, or where it goes. */
enum class CourierSide(val key: String) { From("from"), To("to") }

/**
 * Booking a courier, kept while the phone turns and while they top up: the form as the API starts it, what they've typed, and
 * each courier's price with what it was for.
 */
class NewCourierModel(private val member: MemberSession, private val c: CourierWords, val sale: String?) : ViewModel() {
    var form by mutableStateOf<CourierForm?>(null)
        private set
    /** It couldn't be opened: the API's words, or none when it couldn't be reached. */
    var refused by mutableStateOf<String?>(null)
        private set
    var failed by mutableStateOf(false)
        private set
    var from by mutableStateOf(CourierParty())
    var to by mutableStateOf(CourierParty())
    var parcel by mutableStateOf(ParcelDraft())
    var contents by mutableStateOf("")
    var note by mutableStateOf("")
    var day by mutableStateOf("")
    var agree by mutableStateOf(false)
    var asking by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var picked by mutableStateOf("")
        private set
    var sending by mutableStateOf(false)
        private set
    /** The shipping cost their buyer's been told, and what stopped it. */
    var sentCost by mutableStateOf<String?>(null)
        private set
    var costProblem by mutableStateOf<String?>(null)
        private set
    private var got by mutableStateOf<Pair<CourierPrices, Priced>?>(null)

    private val priced: Priced get() = Priced(parcel, CourierSide.entries.flatMap { s -> whole(s).let { listOf(it.suburb, it.state, it.postcode, "${it.business}") } })
    /** The last prices, while they're for what's here now: change any of it, and they're not shown ([stale]). */
    val prices: CourierPrices? get() = got?.takeIf { it.second == priced }?.first
    val stale: Boolean get() = got != null && prices == null && !asking
    val option: CourierOption? get() = prices?.options?.firstOrNull { it.key == picked }
    val order: CourierOrder get() = CourierOrder(prices?.quote, picked, day, whole(CourierSide.From), whole(CourierSide.To), contents, note, agree)

    /** A sale's other side, which comes from the sale. */
    fun fixed(side: CourierSide): Boolean = form?.role == if (side == CourierSide.To) "seller" else "buyer"
    fun given(side: CourierSide): CourierParty = (if (side == CourierSide.From) form?.from else form?.to) ?: CourierParty()
    fun typed(side: CourierSide): CourierParty = if (side == CourierSide.From) from else to
    fun put(side: CourierSide, p: CourierParty) { if (side == CourierSide.From) from = p else to = p }

    /** The whole of one end: what the sale says, then what's typed where it doesn't. */
    private fun whole(side: CourierSide): CourierParty {
        val typed = typed(side)
        if (!fixed(side)) return typed
        val g = given(side)
        return g.copy(name = g.name.ifEmpty { typed.name }, line1 = g.line1.ifEmpty { typed.line1 }, phone = g.phone.ifEmpty { typed.phone }, business = typed.business)
    }

    /** The form, with what they've typed since kept when it's only asked again (back from topping up). */
    fun start(f: CourierForm) {
        if (form == null) {
            from = f.from ?: CourierParty()
            to = f.to ?: CourierParty()
            parcel = ParcelDraft.of(f.parcel)
            contents = f.contents
        }
        form = f
        refused = null
        failed = false
    }

    suspend fun load() {
        try {
            start(member.api.courierForm(sale))
        } catch (x: CancellationException) {
            throw x
        } catch (x: Exception) {
            val said = member.words(x)
            if (x is ApiFailure && x.status in 400..499 && x.status != 401) refused = said else if (form == null) failed = true
        }
    }

    fun reload() { viewModelScope.launch { load() } }

    fun ask() {
        val sent = parcel.typed
        val now = priced
        problem = c.problem(sent)
        if (problem != null || asking) return
        asking = true
        viewModelScope.launch {
            try {
                show(member.api.courierPrices(sale, whole(CourierSide.From), whole(CourierSide.To), sent), now)
            } catch (x: CancellationException) {
                throw x
            } catch (x: Exception) {
                got = null
                problem = member.words(x)
            } finally {
                asking = false
            }
        }
    }

    /** Prices for what's here now. */
    fun show(p: CourierPrices) = show(p, priced)

    private fun show(p: CourierPrices, what: Priced) {
        got = p to what
        sentCost = null
        p.options.firstOrNull()?.let(::choose)
    }

    /** The same day when this one picks up then too, else its first. */
    fun choose(o: CourierOption) {
        picked = o.key
        if (o.pickup.none { it.day == day }) day = o.pickup.firstOrNull()?.day.orEmpty()
    }

    /** Shipping arranged after the sale: the cost they've just seen goes to their buyer (seller_send_shipping(), migration 90). */
    fun sendCost(price: Double) {
        val invoice = sale ?: return
        if (sending) return
        sending = true
        costProblem = null
        viewModelScope.launch {
            try {
                member.api.sendShipping(invoice, price, "")
                sentCost = MemberWords.fill(c.form["sentCost"], mapOf("amount" to MemberWords.moneyAuto(price)))
            } catch (x: CancellationException) {
                throw x
            } catch (x: Exception) {
                costProblem = member.words(x)
            } finally {
                sending = false
            }
        }
    }

    /** Booked: another one starts afresh. */
    fun clear() {
        form = null
        got = null
        picked = ""
        day = ""
        note = ""
        agree = false
        problem = null
        costProblem = null
        sentCost = null
    }
}

/**
 * Book a courier (the website's /account/couriers/new), as the reference site books one from a sale: a seller sending it to the
 * buyer's address, a buyer sending a courier to pick it up, or anything else with no sale at all. Where from and to, what it's
 * in, then each courier's price to choose from, the day, and paying: nothing's booked until it's paid for. Before a buyer's
 * payment is confirmed the prices are still there, for a seller who said they'd send the cost.
 */
@Composable
fun NewCourierScreen(route: Route.NewCourier, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val model = viewModel(key = route.key) { NewCourierModel(member, shared.words.courier, route.sale) }
    // back from topping up, an account that wasn't authenticated may be now, and so may the sale be paid for
    LaunchedEffect(model) { model.load() }
    val pay = remember(model) { ServicePayState(member, scope) }
    NewCourierContent(model, pay, member.minTopup, shared, nav) { booked ->
        // the booking itself, in the form's place
        model.clear()
        nav.back()
        nav.push(if (booked == null) Route.Couriers() else Route.Courier(booked.id))
    }
}

/** The form as it's drawn. */
@Composable
fun NewCourierContent(
    model: NewCourierModel, pay: ServicePayState, minTopup: Double, shared: Shared, nav: Nav, scroll: ScrollState = rememberScrollState(), booked: (CourierBooking?) -> Unit = {},
) {
    val c = shared.words.courier
    val w = c.form
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            val f = model.form
            val refused = model.refused
            when {
                f == null && refused != null -> Empty(refused, "")
                f == null && model.failed -> CantReach(model::reload)
                f == null -> Loading()
                else -> {
                    ScreenHead("${w["title"]}.", MemberWords.fill(w[f.role], mapOf("title" to f.title)))
                    if (!f.on) Says(w["off"])
                    else if (f.why == "booked") Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
                        Text(w["booked"], style = T.body)
                        f.booking?.let { id -> TextLink(w["open"], { nav.back(); nav.push(Route.Courier(id)) }) }
                    } else Form(model, f, pay, minTopup, shared, nav, booked)
                }
            }
        }
    }
}

@Composable
private fun Form(model: NewCourierModel, f: CourierForm, pay: ServicePayState, minTopup: Double, shared: Shared, nav: Nav, booked: (CourierBooking?) -> Unit) {
    val c = shared.words.courier
    val w = c.form
    if (f.why == "unpaid") Says(w["unpaid"])
    if (f.why == "sent") Says(w["sent"])
    if (!f.authenticated) {
        Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
            Text(MemberWords.fill(w["authenticate"], mapOf("min" to MemberWords.moneyAuto(minTopup))), style = T.body)
            TextLink("${w["topUp"]} ›", { nav.push(Route.Balance) })
        }
    }
    CourierSide.entries.forEach { End(it, model, shared) }
    Panel {
        Text(c.page["parcel"], style = T.title, modifier = Modifier.semantics { heading() })
        ParcelFields(model.parcel, c) { model.parcel = it }
        Field(w["contents"], model.contents, { model.contents = it.take(c.limits.contents) }, hint = w["contentsHint"])
        model.problem?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
        if (model.stale) Text(w["changed"], style = T.small, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        PillButton(w[if (model.asking) "seeing" else "see"], model::ask, Modifier.fillMaxWidth().testTag("courier-see"), kind = ButtonKind.Dark, enabled = !model.asking)
    }
    model.prices?.let { Choices(it, model, f, pay, shared, nav, booked) }
}

/** One end of it. A sale's other side comes from the sale: only what it doesn't say is asked for. */
@Composable
private fun End(side: CourierSide, model: NewCourierModel, shared: Shared) {
    val w = shared.words.courier.form
    val typed = model.typed(side)
    val put = { p: CourierParty -> model.put(side, p) }
    Panel(Modifier.testTag("courier-${side.key}")) {
        Text(w[side.key], style = T.title, modifier = Modifier.semantics { heading() })
        if (model.fixed(side)) {
            val g = model.given(side)
            Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (g.name.isNotEmpty()) Text(g.name, style = T.strong)
                if (g.company.isNotEmpty() && g.company != g.name) Text(g.company, style = T.body)
                if (g.line1.isNotEmpty()) Text(listOf(g.line1, g.line2).filter { it.isNotEmpty() }.joinToString(", "), style = T.body)
                Text(g.place, style = T.body)
            }
            Text(w[if (side == CourierSide.To) "theirs" else "sellers"], style = T.small)
            if (g.name.isEmpty()) Field(w["name"], typed.name, { put(typed.copy(name = it.take(60))) }, kind = FieldKind.Name)
            if (g.line1.isEmpty()) Field(w["line1"], typed.line1, { put(typed.copy(line1 = it.take(100))) }, kind = FieldKind.Street)
            if (g.phone.isEmpty()) Field(w["phone"], typed.phone, { put(typed.copy(phone = it.take(20))) }, hint = w["phoneHint"], kind = FieldKind.Phone)
        } else {
            Field(w["name"], typed.name, { put(typed.copy(name = it.take(60))) }, kind = FieldKind.Name)
            Field(w["company"], typed.company, { put(typed.copy(company = it.take(60))) })
            Field(w["line1"], typed.line1, { put(typed.copy(line1 = it.take(100))) }, kind = FieldKind.Street)
            Field(w["line2"], typed.line2, { put(typed.copy(line2 = it.take(60))) })
            PlaceFields(typed, shared, put)
            Field(w["phone"], typed.phone, { put(typed.copy(phone = it.take(20))) }, hint = w["phoneHint"], kind = FieldKind.Phone)
        }
        CheckRow(w["business"], typed.business) { put(typed.copy(business = !typed.business)) }
    }
}

/** Each courier's price, then the day, the driver's note, what they won't carry, and paying. */
@Composable
private fun Choices(p: CourierPrices, model: NewCourierModel, f: CourierForm, pay: ServicePayState, shared: Shared, nav: Nav, booked: (CourierBooking?) -> Unit) {
    val c = shared.words.courier
    val w = c.form
    val member = LocalMember.current
    fun amount(words: String, n: Double) = MemberWords.fill(words, mapOf("amount" to MemberWords.moneyAuto(n)))
    Panel {
        Text(w["prices"], style = T.title, modifier = Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite })
        if (f.role == "seller") {
            if (f.free) Text(w["paidFree"], style = T.small) else f.paid?.takeIf { it > 0 }?.let { Text(amount(w["paid"], it), style = T.small) }
        }
        p.options.forEach { o ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val under = listOf(o.eta.orEmpty(), o.door, w[if (o.print) "print" else "noPrint"]).filter { it.isNotEmpty() }.joinToString(" ") { "$it." }
                RadioRow(o.name, model.picked == o.key, detail = MemberWords.moneyAuto(o.price), under = under) { model.choose(o) }
                if (f.role == "seller" && !f.later && !f.free) c.over(o.price, f.paid)?.let { Text(it, style = T.small, modifier = Modifier.padding(start = 14.dp)) }
            }
        }
        val o = model.option ?: return@Panel
        if (f.why == "unpaid") {
            if (f.later) {
                model.sentCost?.let { Notice(it, ok = true) } ?: PillButton(amount(w["sendCost"], o.price), { model.sendCost(o.price) }, Modifier.fillMaxWidth(), enabled = !model.sending)
                model.costProblem?.let { Notice(it) }
            }
            return@Panel
        }
        val hours = o.between?.let { MemberWords.fill(w["dayWhen"], mapOf("when" to it)) + " " }.orEmpty()
        Pick(w["day"], o.pickup.map { d -> FilterOption(d.day, d.label) }, model.day, w["day"], hint = hours + w["dayHint"]) { model.day = it }
        Field(w["note"], model.note, { model.note = it.take(c.limits.note) }, hint = w["noteHint"])
        Filled(C.panel, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp), gap = 8.dp) {
            Text(w["never"], style = T.strong)
            c.never.forEach { Text("• $it", style = T.muted.copy(color = C.ink)) }
            Text(w["neverFoot"], style = T.small)
        }
        CheckRow(w["agree"], model.agree) { model.agree = !model.agree }
        Text("${w["terms"]} ${w["cover"]}", style = T.small)
        if (f.authenticated) {
            Text(w["pay"], style = T.title, modifier = Modifier.semantics { heading() })
            ServicePay(pay, o.price, shared, nav, wrong = { c.problem(model.order) }, buy = { how -> member.api.buyCourier(model.order, how) }) { booked(it.courier) }
        }
    }
}
