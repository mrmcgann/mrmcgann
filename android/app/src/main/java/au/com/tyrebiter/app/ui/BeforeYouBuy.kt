package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.AppConfig
import au.com.tyrebiter.app.data.BeforeYouBuyWords
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.Partner
import au.com.tyrebiter.app.data.Place
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StoreLines
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Workshop
import au.com.tyrebiter.app.data.Workshops
import au.com.tyrebiter.app.data.partners
import au.com.tyrebiter.app.data.places
import au.com.tyrebiter.app.data.workshops
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException

// Before you buy (migration 160; register section 114), as the website shows it: the two rows under a listing's background
// check, booking an inspection with a company that does them, and finding a mechanic near a place. The companies are the
// API's; the words are the website's (shared.json "words.beforeYouBuy").

/** Under a listing's check: having it looked over, while a company covers it, and its vehicle history report, while they're
 *  sold: that's bought on the website, in the phone's browser, and read there or here. */
@Composable
fun BeforeYouBuyRows(listing: Listing, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.beforeYouBuy
    val b = listing.bundle
    Column(modifier.fillMaxWidth()) {
        if (b.inspect) Ahead(w.rows["inspection"], w.rows["inspectionLine"], w.rows["inspectionGo"], "book-inspection") { nav.go(Route.Inspections(b.lot.id)) }
        b.report?.let { r -> Ahead(w.rows["report"], w.rows["reportLine"], w.reportGo(r.price), "buy-report") { nav.web("/history-report?lot=${b.lot.id}") } }
    }
}

@Composable
private fun Ahead(title: String, line: String, go: String, tag: String, open: () -> Unit) {
    HorizontalDivider(color = C.line)
    Column(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = T.strong)
        Text(line, style = T.muted)
        TextLink(go, open, Modifier.testTag(tag))
    }
}

/**
 * Booking a pre-purchase inspection (the website's /inspections): ask the seller first, then the companies that cover it (a
 * listing's state and what it is, else the state chosen), each with what it looks at and its price. It's booked and paid for
 * on their own site, in the phone's browser.
 */
@Composable
fun InspectionsScreen(route: Route.Inspections, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val partners = viewModel(key = "partners:booking") { LoadModel { api.partners() } }
    val lotLoad = viewModel(key = "lot-card:${route.lot}") { LoadModel { route.lot?.let { api.lot(it).bundle.lot } } }
    val list by partners.state.collectAsState()
    val lotState by lotLoad.state.collectAsState()
    var state by rememberSaveable { mutableStateOf("") }
    OnRefresh {
        partners.reload()
        lotLoad.reload()
    }
    if (lotState is Load.Loading) {
        Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(shared.words.beforeYouBuy.inspections["title"], nav); Loading() }
        return
    }
    InspectionsContent(
        (lotState as? Load.Ready)?.value, (list as? Load.Ready)?.value, list is Load.Failed || list is Load.Missing, state, { state = it },
        LocalAppConfig.current?.vehicle, shared, nav, partners::reload,
    )
}

/** Inspections as they're drawn (the screenshots draw them from the API's own companies). */
@Composable
fun InspectionsContent(
    lot: CardLot?, partners: List<Partner>?, failed: Boolean, state: String, pick: (String) -> Unit, vehicle: AppConfig.Vehicle?,
    shared: Shared, nav: Nav, retry: () -> Unit = {},
) {
    val w = shared.words.beforeYouBuy
    val p = w.inspections
    val names = { s: String -> shared.words.background.place(s) }
    val at = lot?.state ?: state.ifEmpty { null }
    val shown = BeforeYouBuyWords.partners(partners, "inspection", at, lot?.category)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(p["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                ScreenHead("${p["title"]}.", p["lede"])
                lot?.let { l -> TextLink(w.forListing(l.title, l.place.orEmpty()), { nav.go(Route.Listing(l.id)) }, Modifier.testTag("inspect-for")) }
            }
            Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                w.steps.forEachIndexed { i, s ->
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("${i + 1}. ${s.title}", style = T.title)
                        Text(s.text, style = T.muted)
                        if (i == 0 && lot != null) TextLink(p["ask"], { nav.go(Route.Listing(lot.id)) })
                    }
                }
            }
            // still being bid on: a winning bid is a purchase, so it's looked at first
            if (lot != null && lot.status == "live" && !lot.isAsking && !lot.isBuyOnly) {
                Filled(C.sun, Modifier.fillMaxWidth().testTag("inspect-auction"), pad = PaddingValues(16.dp)) { Text(p["auction"], style = T.body) }
            }
            when {
                partners == null && failed -> CantReach(retry)
                partners == null -> Loading()
                BeforeYouBuyWords.partners(partners, "inspection").isEmpty() -> Empty(p["off"], p["noneAny"])
                else -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text("${p["who"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
                    if (lot == null) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(p["where"], style = T.label)
                        SelectBox(p["where"], listOf(FilterOption("", p["whereAll"])) + STATES.map { FilterOption(it, names(it).removePrefix("the ")) }, state, pick = pick)
                    }
                    if (shown.isEmpty()) {
                        Empty(w.nobody(names(at.orEmpty()).ifEmpty { p["whereAll"] }), p["noneAny"], Modifier.testTag("inspect-none"))
                    } else {
                        shown.forEach { c -> BookingCard(c, w, w.places(c, names), w.facts(c), w.card["book"], nav) { nav.web(BeforeYouBuyWords.link(c, "inspections", lot?.id)) } }
                        Text(w.note, style = T.small)
                    }
                }
            }
            if (vehicle?.report != null || vehicle?.mechanics == true) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                HorizontalDivider(Modifier.padding(bottom = 12.dp), color = C.line)
                if (vehicle.report != null) {
                    Text(p["report"], style = T.muted)
                    TextLink(p["reportGo"], { nav.web("/history-report" + if (lot != null) "?lot=${lot.id}" else "") }, Modifier.testTag("inspect-report"))
                }
                // a mechanic near the listing
                if (vehicle.mechanics) TextLink(p["mechanic"], { nav.go(Route.Mechanics(lot?.near)) }, Modifier.testTag("inspect-mechanic"))
            }
        }
    }
}

private val STATES = listOf("QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT")

/** Where a listing is, as a place to look near: "Toowoomba, QLD 4350". */
private val CardLot.near: String? get() = if (suburb.isNullOrEmpty() || state.isNullOrEmpty() || postcode.isNullOrEmpty()) null else "$suburb, $state $postcode"

/** A company's card: its name and where it works, what it says it does, what it's compared by, and booking on its own site,
 *  with what it pays us said under it. */
@Composable
private fun BookingCard(p: Partner, w: BeforeYouBuyWords, places: String?, facts: List<Pair<String, String>>, book: String, nav: Nav, open: () -> Unit) {
    PartnerCard {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(p.name, style = T.h, modifier = Modifier.semantics { heading() })
                places?.let { Text(it, style = T.small) }
            }
            if (p.sample || p.sponsored) Tag(w.card[if (p.sample) "example" else "sponsored"], C.panel)
        }
        p.blurb?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
        if (facts.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { facts.forEach { (label, value) -> DetailLine(label, value) } }
        PillButton(book, open, Modifier.fillMaxWidth().testTag("book-${p.slug}"), height = 46.dp)
        Text(listOfNotNull("${w.card["leaving"]}.", p.commissionNote?.takeIf { it.isNotEmpty() }).joinToString(" "), style = T.small)
    }
}

/** A detail and what it says, one beside the other: a company's price, a line of a report. */
@Composable
fun DetailLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
        Text(label, style = T.muted, modifier = Modifier.width(124.dp))
        Text(value, style = T.muted.copy(color = C.ink, fontWeight = FontWeight.SemiBold), modifier = Modifier.weight(1f))
    }
}

/**
 * Find a mechanic (the website's /mechanics): the businesses on Tyrebiter with a workshop near a suburb or postcode, nearest
 * first, each with how to reach it and its repairer licence; and a company that books one online, on its own site.
 */
@Composable
fun MechanicsScreen(route: Route.Mechanics, api: TyrebiterApi, shared: Shared, nav: Nav) {
    var near by rememberSaveable { mutableStateOf(route.near.orEmpty()) }
    var within by rememberSaveable { mutableStateOf(route.within.orEmpty()) }
    val partners = viewModel(key = "partners:booking") { LoadModel { api.partners() } }
    val list by partners.state.collectAsState()
    var found by remember { mutableStateOf<Workshops?>(null) }
    var failed by remember { mutableStateOf(false) }
    var asks by remember { mutableIntStateOf(0) }
    OnRefresh {
        partners.reload()
        asks++
    }
    LaunchedEffect(near, within, asks) {
        found = null
        failed = false
        if (near.isEmpty()) return@LaunchedEffect
        try {
            found = api.workshops(near, within)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            failed = true
        }
    }
    MechanicsContent(
        near, within, found, failed, (list as? Load.Ready)?.value, LocalAppConfig.current?.vehicle?.mechanics != false, api::places, shared, nav, { asks++ },
    ) { f ->
        f["near"]?.let { near = it }
        f["within"]?.let { within = it }
    }
}

/** Find a mechanic as it's drawn (the screenshots draw it from the API's own answer). */
@Composable
fun MechanicsContent(
    near: String, within: String, found: Workshops?, failed: Boolean, partners: List<Partner>?, on: Boolean, places: (suspend (String) -> List<Place>)?,
    shared: Shared, nav: Nav, retry: () -> Unit = {}, change: (Map<String, String>) -> Unit,
) {
    val w = shared.words.beforeYouBuy
    val m = w.mechanics
    // those that work where they're looking, once a place is given
    val online = BeforeYouBuyWords.partners(partners, "mechanic", BeforeYouBuyWords.state(near))
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(m["title"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            ScreenHead("${m["title"]}.", m["lede"])
            if (!on) {
                Empty(m["off"], "")
                return@Column
            }
            NearField(shared.words.search.near, near.ifEmpty { null }, within.ifEmpty { null }, places, search = false, change = change)
            if (near.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("${m["onTyrebiter"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
                val all = found?.workshops
                when {
                    failed -> CantReach(retry)
                    found == null -> Loading()
                    all == null -> Text(m["unknown"], style = T.muted, modifier = Modifier.testTag("mechanics-unknown"))
                    else -> {
                        Text(w.found(all.size, found.within ?: 50, near), style = T.muted, modifier = Modifier.testTag("mechanics-found"))
                        all.forEach { shop -> WorkshopRow(shop, w, nav) }
                        if (all.isNotEmpty()) Text(m["note"], style = T.small)
                    }
                }
            }
            if (online.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("${m["online"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
                online.forEach { c -> BookingCard(c, w, w.from(c), emptyList(), w.card["find"], nav) { nav.web(BeforeYouBuyWords.link(c, "mechanics")) } }
                Text(w.mechanicNote, style = T.small)
            }
        }
    }
}

/** A business with a workshop: its logo, name, address and repairer licence, how far it is, and how to reach it. */
@Composable
private fun WorkshopRow(shop: Workshop, w: BeforeYouBuyWords, nav: Nav) {
    val context = LocalContext.current
    val m = w.mechanics
    val round = RoundedCornerShape(14.dp)
    Column(Modifier.fillMaxWidth().testTag("mechanic-${shop.slug}")) {
        HorizontalDivider(color = C.line)
        Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.Top) {
            if (!shop.logoUrl.isNullOrEmpty()) {
                AsyncImage(shop.logoUrl, null, Modifier.size(52.dp).clip(round).background(Color.White).border(1.dp, C.line, round), contentScale = ContentScale.Fit)
            } else {
                Box(Modifier.size(52.dp).clip(round).background(storeFill(shop.colour)).nightEdge(round), contentAlignment = Alignment.Center) {
                    Text(shop.name.take(1), style = T.h.copy(color = storeInk(shop.colour)))
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(shop.name, style = T.title)
                Text(w.away(shop.distance), style = T.label)
                StoreLines.address(shop.street, shop.suburb, shop.state, shop.postcode).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.muted) }
                shop.licence?.takeIf { it.isNotEmpty() }?.let { Text(w.licence(it), style = T.small) }
                shop.phone?.takeIf { it.isNotEmpty() }?.let { phone ->
                    TextLink(phone, { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${phone.filter { it.isDigit() || it == '+' }}".toUri())) } })
                }
                shop.link?.takeIf { it.isNotEmpty() }?.let { link -> TextLink(m["workshop"], { Browser.open(context, link) }) }
                TextLink(m["store"], { nav.go(Route.Store(shop.slug)) })
            }
        }
    }
}
