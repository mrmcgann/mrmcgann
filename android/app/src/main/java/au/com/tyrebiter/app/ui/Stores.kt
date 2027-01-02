package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.StoreCard
import au.com.tyrebiter.app.data.StoreLines
import au.com.tyrebiter.app.data.StorePage
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.store
import au.com.tyrebiter.app.data.storeFields
import au.com.tyrebiter.app.data.stores
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A store's colour as Compose draws it (the dark one when it hasn't chosen), and the words that read on it (white or dark:
 *  the website's textOn()): a business's own colours, the same day and night. */
@Composable
@ReadOnlyComposable
fun storeFill(hex: String?): Color = BuyLines.rgb(hex)?.let { (r, g, b) -> Color(r.toFloat(), g.toFloat(), b.toFloat()) } ?: C.night
fun storeInk(hex: String?): Color = if (BuyLines.textOn(hex) == "#FFFFFF") Color.White else LightLook.ink

/** An edge at night round something in a business's own colour, which may be as dark as the page. */
@Composable
fun Modifier.nightEdge(shape: RoundedCornerShape): Modifier = if (C.look.dark) border(1.dp, C.line, shape) else this

/** Every store on show (the website's /stores), newest first: each in its own colours, opening its page. */
@Composable
fun StoresScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "stores") { LoadModel { api.stores() } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    StoresContent(state, shared, nav, model::reload)
}

@Composable
fun StoresContent(state: Load<List<StoreCard>>, shared: Shared, nav: Nav, retry: () -> Unit) {
    val w = shared.words.stores.list
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["title"] ?: "Stores", nav)
        LazyVerticalGrid(
            GridCells.Adaptive(300.dp), contentPadding = PaddingValues(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            across {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(w["heading"] ?: "", style = T.d2, modifier = Modifier.semantics { heading() })
                    Text(w["lede"] ?: "", style = T.muted)
                    TextLink(w["open"] ?: "", { nav.web("/account/store") })
                    // the dealer directory (migration 110), on the website: every store on show by state and suburb
                    TextLink(w["directory"] ?: "", { nav.web("/dealers") })
                }
            }
            when (state) {
                Load.Loading -> across { Loading() }
                Load.Failed, Load.Missing -> across { CantReach(retry) }
                is Load.Ready -> {
                    if (state.value.isEmpty()) across {
                        Empty(w["empty"] ?: "", "") { PillButton(w["openFirst"] ?: "", { nav.web("/account/store") }) }
                    }
                    items(state.value, key = { it.slug }) { s -> StoreTile(s) { nav.go(Route.Store(s.slug)) } }
                }
            }
        }
    }
}

@Composable
private fun StoreTile(s: StoreCard, onOpen: () -> Unit) {
    val ink = storeInk(s.colour)
    Filled(
        storeFill(s.colour),
        Modifier.fillMaxWidth().nightEdge(RoundedCornerShape(Shape.soft)).clip(RoundedCornerShape(Shape.soft)).clickable(role = Role.Button, onClick = onOpen),
        pad = PaddingValues(20.dp),
    ) {
        s.logoUrl?.let { AsyncImage(it, null, Modifier.size(64.dp).clip(RoundedCornerShape(16.dp)).background(Color.White), contentScale = ContentScale.Crop) }
        Text(s.name, style = T.h.copy(color = ink))
        s.tagline?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body.copy(color = ink.copy(alpha = 0.9f))) }
        StoreLines.place(s.suburb, s.state, s.licence).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small.copy(color = ink.copy(alpha = 0.8f))) }
    }
}

/** One of a store's other locations (migration 109): in its own colours, with its logo, where it is and how many it has live. */
@Composable
private fun LocationTile(l: StorePage.Location, line: String, onOpen: () -> Unit) {
    val ink = storeInk(l.colour)
    Row(
        Modifier.fillMaxWidth().background(storeFill(l.colour), RoundedCornerShape(Shape.soft)).nightEdge(RoundedCornerShape(Shape.soft)).clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) {}.padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        l.logoUrl?.let { AsyncImage(it, null, Modifier.size(52.dp).clip(RoundedCornerShape(14.dp)).background(Color.White), contentScale = ContentScale.Crop) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(l.name, style = T.strong.copy(color = ink))
            if (line.isNotEmpty()) Text(line, style = T.small.copy(color = ink.copy(alpha = 0.85f)))
        }
    }
}

/** A store's own page (the website's /stores/[slug]), or "That store isn't open." when it isn't on show. */
@Composable
fun StoreScreen(route: Route.Store, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = route.key) { LoadModel { api.store(route.slug) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    when (val s = state) {
        Load.Loading -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar("", nav); Loading() }
        Load.Failed -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar("", nav); CantReach(model::reload, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) }
        Load.Missing -> Column(Modifier.fillMaxSize().background(C.bg)) {
            val w = shared.words.stores
            TopBar("", nav)
            Empty(w["missing"], w["missingSub"], Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) { PillButton(w["allStores"], { nav.go(Route.Stores) }) }
        }
        is Load.Ready -> StoreContent(s.value, route, shared, nav)
    }
}

/**
 * A store's page as it's drawn (the screenshots draw it from the API's own answer): its banner, logo and colours, what it
 * says about itself, how to reach it, its own pages and its record, its dealer services (migration 107), then its banners
 * taking turns, its top picks (migration 108), its other locations (migration 109) and every listing it has live, with a
 * search box and its categories once it has more than 6 (or a banner's search).
 */
@Composable
fun StoreContent(page: StorePage, route: Route.Store, shared: Shared, nav: Nav, still: Boolean = false) {
    val w = shared.words.stores
    val s = page.store
    val context = LocalContext.current
    val start = StoreLines.start(route.cat, route.q, shared.categories.map { it.key })
    var text by rememberSaveable(route.key) { mutableStateOf(start.second) }
    var cat by rememberSaveable(route.key) { mutableStateOf(start.first) }
    val shown = StoreLines.search(page.lots, text, cat) { it.storeFields }
    val cats = StoreLines.categories(page.lots) { it.storeFields }
    val list = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val open = { id: Long -> nav.go(Route.Listing(id)) }
    // the listings start after the head, the about and contact boxes, the banners and the heading
    val listingsAt = 4
    val card = if (LocalAppWindow.current.side) Layouts.card else 300.dp
    val gutter = Shape.gutter
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(s.name, nav)
        LazyVerticalGrid(
            GridCells.Adaptive(card), state = list, contentPadding = PaddingValues(start = gutter, end = gutter, bottom = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            across {
                // the head card sits over the foot of the banner, as on the website
                Box {
                    Box(Modifier.past(gutter).fillMaxWidth().height(140.dp).background(storeFill(s.colour))) {
                        s.bannerUrl?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                    }
                    Row(
                        Modifier.padding(top = 92.dp).fillMaxWidth().background(storeFill(s.colour), RoundedCornerShape(Shape.soft)).nightEdge(RoundedCornerShape(Shape.soft)).padding(20.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val ink = storeInk(s.colour)
                        s.logoUrl?.let { AsyncImage(it, "${s.name} logo", Modifier.size(72.dp).clip(RoundedCornerShape(18.dp)).background(Color.White), contentScale = ContentScale.Crop) }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(s.name, style = T.d3.copy(color = ink), modifier = Modifier.semantics { heading() })
                            s.tagline?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.strong.copy(color = ink)) }
                            StoreLines.meta(s.suburb, s.state, s.licence, s.abn).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small.copy(color = ink.copy(alpha = 0.85f))) }
                        }
                    }
                }
            }
            across {
                CardGrid(min = 320.dp, gap = 20.dp, packed = true) {
                    Panel(fill = C.panel) {
                        Text(w["about"], style = T.strong)
                        Text(s.about?.takeIf { it.isNotEmpty() } ?: w.aboutDefault(s.name), style = T.body)
                        // the makes our team has checked it's an authorised dealer for (migration 111)
                        w.authorised(page.makes).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.strong) }
                    }
                    // how to reach it, then its dealer services while its package includes them (migration 107; the API sends
                    // none otherwise)
                    Panel(fill = C.panel) {
                        Text(w["contact"], style = T.strong)
                        // its address (migration 110): the street address and postcode the business gives, with its suburb and state
                        StoreLines.address(s.street, s.suburb, s.state, s.postcode).takeIf { it.isNotEmpty() }?.let { SelectionContainer { Text(it, style = T.body) } }
                        s.phone?.takeIf { it.isNotEmpty() }?.let { phone ->
                            FlowRow(itemVerticalAlignment = Alignment.CenterVertically) {
                                Text("${w["phone"]} ", style = T.body)
                                TextLink(phone, { runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:${phone.filter { it.isDigit() || it == '+' }}".toUri())) } })
                            }
                        }
                        s.website?.takeIf { it.isNotEmpty() }?.let { site -> TextLink(site.removePrefix("https://"), { Browser.open(context, site) }) }
                        FlowRow(itemVerticalAlignment = Alignment.CenterVertically) {
                            Text(Words.feedbackLine(page.summary), style = T.body)
                            page.member?.let { m -> Text(" · ", style = T.body); TextLink(w["feedback"], { nav.go(Route.Member(m)) }) }
                        }
                        StoreLines.record(page.idVerified, page.since, w).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
                        // that it takes trade-ins, and its opening hours on its own clock (migration 79)
                        if (s.tradeIns) Text(w["tradeIns"], style = T.strong)
                        if (s.hours.values.any { it != null && it.size == 2 }) {
                            Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    buildAnnotatedString {
                                        append(w["hours"])
                                        withStyle(T.muted.toSpanStyle()) { append(" · ${w["hoursZone"].replace("{city}", shared.zone(s.state).name)}") }
                                    },
                                    style = T.strong,
                                )
                                w.days.forEach { d ->
                                    Beside(gap = 0.dp, align = Alignment.Top) {
                                        Text(d.label, style = T.label, modifier = Modifier.width(110.dp * wordsReach))
                                        Text(StoreLines.hoursLine(s.hours, d.id), style = T.body)
                                    }
                                }
                            }
                        }
                        s.pages.forEach { p -> InfoPageRow(p) }
                        Text(w["own"], style = T.small)
                    }
                    val tiles = w.services.tiles(s.services)
                    if (tiles.isNotEmpty()) Panel(fill = C.panel) {
                        Text(w.services.title, style = T.strong)
                        DealerServices(tiles, w.services)
                    }
                }
            }
            across {
                // where it is on our own map (migration 166, its pin put there by its owner), its banners taking turns, then its
                // top picks (migration 108: the listings it chose to show first, in its own order, side by side) and its other
                // locations (migration 109), one item so the listings' place stays the same
                Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                    s.map?.let { map ->
                        Column(Modifier.widthIn(max = 960.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Text(shared.words.map["title"], style = T.d3, modifier = Modifier.semantics { heading() })
                            StoreMapBox(map, s.name, StoreLines.address(s.street, s.suburb, s.state, s.postcode), shared.words.map)
                        }
                    }
                    if (s.promos.isNotEmpty()) Box(Modifier.widthIn(max = 960.dp)) {
                        StorePromos(s.promos, w, still) { p ->
                            cat = p.cat?.takeIf { it in shared.categories.map { c -> c.key } }
                            text = p.q ?: ""
                            scope.launch { list.animateScrollToItem(listingsAt) }
                        }
                    }
                    if (page.picks.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(w["topPicks"], style = T.d3, modifier = Modifier.semantics { heading() })
                        Shelf(page.picks, { it.id }, Modifier.past(gutter)) { MiniCard(it, shared, open) }
                    }
                    // its other locations (migration 109: the reference site's "Explore our ranges at other locations"), each opening its page
                    if (page.locations.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(w["locations"], style = T.d3, modifier = Modifier.semantics { heading() })
                        CardGrid(min = 320.dp, gap = 12.dp) { page.locations.forEach { l -> LocationTile(l, w.locationLine(l)) { nav.go(Route.Store(l.slug)) } } }
                    }
                }
            }
            across {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(w.selling(page.lots.size), style = T.d3, modifier = Modifier.semantics { heading() })
                    if (page.lots.size >= w.searchFrom || text.isNotEmpty() || cat != null) {
                        TextField(
                            value = text, onValueChange = { text = it.take(80) }, singleLine = true,
                            placeholder = { Text(w["search"], style = T.body.copy(color = C.muted)) },
                            leadingIcon = { Glyph(Ico.Search, color = C.muted) },
                            textStyle = T.body, shape = RoundedCornerShape(Shape.field),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = C.soft, unfocusedContainerColor = C.soft,
                                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
                            ),
                            modifier = Modifier.fillMaxWidth().fieldEdge().called(w["search"]),
                        )
                        if (cats.size > 1) {
                            ChipRow(listOf<Pair<String?, String>>(null to w.all(page.lots.size)) + cats.map { (k, n) -> k to w.category(shared.category(k)?.short ?: k, n) }, cat, edges = true) { k ->
                                cat = if (k == cat) null else k
                            }
                        }
                    }
                }
            }
            if (page.lots.isEmpty()) across { Empty(w["nothing"], w["later"]) }
            else if (shown.isEmpty()) across {
                Empty(w["noMatch"], "") { PillButton(w["showAll"], { text = ""; cat = null }, kind = ButtonKind.Soft) }
            }
            items(shown, key = { it.id }) { LotCard(it, shared, open, brand = false) }
        }
    }
}

/** One of the store's own pages, opened in place (the website's details and summary). */
@Composable
private fun InfoPageRow(p: StorePage.InfoPage) {
    var open by rememberSaveable(p.title) { mutableStateOf(false) }
    Filled(
        C.card, Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.field)).clickable(role = Role.Button) { open = !open },
        round = Shape.field, pad = PaddingValues(14.dp), gap = 8.dp,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(p.title, style = T.strong, modifier = Modifier.weight(1f))
            Glyph(Ico.Chevron, Modifier.rotate(if (open) 270f else 90f), size = 14.dp, color = C.muted)
        }
        if (open) SelectionContainer { Text(p.body, style = T.body) }
    }
}

/**
 * The store's banners taking turns (the reference site's carousel, the website's StorePromos): each for its few seconds, held
 * while it's touched, still when asked (`still`: the screenshots, and anyone who's turned animations off); a banner with
 * a category or a search narrows the store's listings to it.
 */
@Composable
fun StorePromos(promos: List<StorePage.Promo>, w: au.com.tyrebiter.app.data.StoreWords, still: Boolean, pick: (StorePage.Promo) -> Unit) {
    val pager = rememberPagerState { promos.size }
    val context = LocalContext.current
    val calm = still || runCatching {
        android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }.getOrDefault(false)
    var paused by rememberSaveable { mutableStateOf(false) }
    val pressed by pager.interactionSource.collectIsDraggedAsState()
    if (!calm && !paused && promos.size > 1) {
        LaunchedEffect(pager.currentPage, pager.isScrollInProgress, pressed) {
            if (pager.isScrollInProgress || pressed) return@LaunchedEffect
            delay(w.promoSeconds * 1000L)
            pager.animateScrollToPage((pager.currentPage + 1) % promos.size)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(w["banners"], style = T.eyebrow, modifier = Modifier.weight(1f))
            if (!calm && promos.size > 1) TextLink(if (paused) w["play"] else w["pause"], { paused = !paused })
        }
        HorizontalPager(pager, Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.field))) { i ->
            val p = promos[i]
            val linked = p.cat != null || p.q != null
            Box(
                Modifier.fillMaxWidth().aspectRatio(4f).background(C.panel)
                    .then(if (linked) Modifier.clickable(role = Role.Button) { pick(p) } else Modifier)
                    .semantics { contentDescription = "${p.alt}, ${w.bannerOf(i + 1, promos.size)}" },
            ) {
                p.url?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            }
        }
        if (promos.size > 1) {
            val scope = rememberCoroutineScope()
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
                promos.indices.forEach { i ->
                    val on = pager.currentPage == i
                    Box(
                        Modifier.size(28.dp).clickable(role = Role.Button) { scope.launch { pager.animateScrollToPage(i) } }
                            .semantics { contentDescription = w.showBanner(i + 1, promos.size) },
                        contentAlignment = Alignment.Center,
                    ) { Box(Modifier.size(if (on) 10.dp else 8.dp).background(if (on) C.ink else C.line, RoundedCornerShape(50))) }
                }
            }
        }
        Text(promos[pager.currentPage.coerceIn(0, promos.size - 1)].alt, style = T.small, modifier = Modifier.heightIn(min = 18.dp))
    }
}
