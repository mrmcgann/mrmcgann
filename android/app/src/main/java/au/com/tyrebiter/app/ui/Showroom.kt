package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ArticleCard
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.NewCarVersions
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Showroom
import au.com.tyrebiter.app.data.ShowroomDealer
import au.com.tyrebiter.app.data.ShowroomDealers
import au.com.tyrebiter.app.data.ShowroomHome
import au.com.tyrebiter.app.data.ShowroomMakePage
import au.com.tyrebiter.app.data.ShowroomModel
import au.com.tyrebiter.app.data.ShowroomModelPage
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.showroom
import au.com.tyrebiter.app.data.showroomMake
import au.com.tyrebiter.app.data.showroomModel
import coil3.compose.AsyncImage

// The New Car Showroom (migration 168; register section 122): new and demonstrator cars by make, then by model, with who's
// authorised to sell them and what there is to read; and, once a data company sends them, each model's versions and
// drive-away prices. The words are the website's (shared.json "words.showroom").

/** Ours, in the app; or a partner's own, in the browser. */
fun openShowroom(showroom: Showroom, context: android.content.Context, nav: Nav) = when (showroom) {
    Showroom.Ours -> nav.go(Route.Showroom)
    is Showroom.Partner -> Browser.open(context, showroom.url)
}

/** Discover's band: what the showroom is, and the way in. */
@Composable
fun ShowroomBand(showroom: Showroom, shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val w = shared.words.showroom
    val context = LocalContext.current
    Filled(C.sky, modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.card)).clickable(role = Role.Button) { openShowroom(showroom, context, nav) }.testTag("showroom-band"),
        round = Shape.card, pad = PaddingValues(22.dp), gap = 6.dp) {
        Text("${w["title"]}.", style = T.h)
        when (showroom) {
            Showroom.Ours -> {
                Text(w["lede"], style = T.body)
                Text("${w["missingBack"]} ›", style = T.strong.copy(color = C.brightLink))
            }
            is Showroom.Partner -> {
                Text(w.fill("partnerLede", "name" to showroom.name), style = T.body)
                Text("${w.fill("partnerGo", "name" to showroom.name)} ›", style = T.strong.copy(color = C.brightLink))
            }
        }
    }
}

/** The showroom's front page. */
@Composable
fun ShowroomScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "showroom") { LoadModel { api.showroom() } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    ShowroomContent(state, (LocalAppConfig.current?.showroom as? Showroom.Partner), shared, nav, model::reload)
}

/** The makes there are new cars and demonstrators of, new ones by type, and what's just been listed. While our team sends
 *  people to a partner's showroom instead, it says whose and opens it. */
@Composable
fun ShowroomContent(state: Load<ShowroomHome>, partner: Showroom.Partner?, shared: Shared, nav: Nav, retry: () -> Unit = {}) {
    val w = shared.words.showroom
    val context = LocalContext.current
    ShowroomPage(w["title"], nav) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ScreenHead("${w["title"]}.", if (partner == null) w["lede"] else w.fill("partnerLede", "name" to partner.name))
            if (partner != null) PillButton(w.fill("partnerGo", "name" to partner.name), { Browser.open(context, partner.url) }, kind = ButtonKind.Dark)
            TextLink("${w["about"]} ›", { nav.open(w["aboutHref"]) })
        }
        when (state) {
            Load.Loading -> Loading()
            Load.Failed, Load.Missing -> CantReach(retry)
            is Load.Ready -> {
                val d = state.value
                if (d.makes.isEmpty()) {
                    Empty(w["none"], w["noneLine"]) { PillButton(w["save"], { nav.go(Route.Results("cat=cars&cond=new", w["title"])) }) }
                } else {
                    Column(Modifier.testTag("showroom-makes"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("${w["makes"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
                            if (d.new + d.demo > 0) Text(w.here(d.new, d.demo), style = T.strong)
                        }
                        CardGrid(min = if (LocalAppWindow.current.side) 200.dp else 150.dp, gap = 12.dp, even = true) {
                            d.makes.forEach { m ->
                                Filled(C.panel, Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.soft)).clickable(role = Role.Button) { nav.go(Route.ShowroomMake(m.slug)) }.semantics(mergeDescendants = true) {},
                                    round = Shape.soft, pad = PaddingValues(16.dp), gap = 3.dp) {
                                    Text(m.make, style = T.title)
                                    Text(w.models(m.models), style = T.small)
                                    Text(w.here(m.new, m.demo), style = T.small)
                                }
                            }
                        }
                    }
                    if (d.kinds.size > 1) Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        Text("${w["kinds"]}.", style = T.h, modifier = Modifier.semantics { heading() })
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            d.kinds.forEach { k ->
                                val name = shared.kindLabel("cars", k.kind) ?: k.kind
                                PillButton("$name (${Words.count(k.n)})", { nav.go(Route.Results("cat=cars&type=${TyrebiterApi.enc(k.kind)}&cond=new", name)) }, kind = ButtonKind.Soft, height = 44.dp)
                            }
                        }
                    }
                }
                if (d.latest.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    ShowroomLots(w["latest"], d.latest, shared, nav, most = if (LocalAppWindow.current.side) 8 else 4)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (d.new > 0) PillButton(w["allNew"], { nav.go(Route.Results("cat=cars&cond=new", w["title"])) }, kind = ButtonKind.Dark)
                        if (d.demo > 0) PillButton(w["allDemo"], { nav.go(Route.Results("cat=cars&cond=demo", w["title"])) }, kind = ButtonKind.Soft)
                    }
                }
            }
        }
    }
}

/** One make in the showroom. */
@Composable
fun ShowroomMakeScreen(route: Route.ShowroomMake, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = route.key) { LoadModel { api.showroomMake(route.slug) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    ShowroomLoad(state, shared, nav, model::reload) { ShowroomMakeContent(it, shared, nav) }
}

/** A make as it's drawn: its models, each with what's here and what it starts from, what's just been listed, and what's
 *  beside it. */
@Composable
fun ShowroomMakeContent(d: ShowroomMakePage, shared: Shared, nav: Nav) {
    val w = shared.words.showroom
    ShowroomPage(d.make, nav) {
        ShowroomHead(w.fill("makeTitle", "make" to d.make), w.fill("makeLede", "make" to d.make), w.here(d.new, d.demo))
        Column(Modifier.testTag("showroom-models"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("${w["models"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
            CardGrid(min = 150.dp, gap = 16.dp, rows = 24.dp, most = 5) { d.models.forEachIndexed { i, m -> ModelTile(m, i, shared) { nav.go(Route.ShowroomModel(d.slug, m.slug)) } } }
        }
        if (d.latest.isNotEmpty()) ShowroomLots(w["latest"], d.latest, shared, nav, most = if (LocalAppWindow.current.side) 8 else 4)
        ShowroomBeside(d.make, d.slug, null, d.dealers, d.articles, d.used, shared, nav)
    }
}

private val MODEL_COLOURS = listOf("tangerine", "sky", "lime", "sun", "mint", "coral", "lilac", "berry")

@Composable
private fun ModelTile(m: ShowroomModel, i: Int, shared: Shared, onOpen: () -> Unit) {
    val w = shared.words.showroom
    Column(Modifier.clickable(role = Role.Button, onClick = onOpen).semantics(mergeDescendants = true) {}.testTag("showroom-model-${m.slug}"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(1.5f).clip(RoundedCornerShape(20.dp)).background(if (m.pictureUrl != null) C.panel else backdrop(MODEL_COLOURS[i % MODEL_COLOURS.size])).clearAndSetSemantics {},
            contentAlignment = Alignment.BottomCenter,
        ) {
            if (m.pictureUrl != null) AsyncImage(m.pictureUrl, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else CarArt(shared.words.sell.kindArt[m.kind] ?: "car", Modifier.fillMaxWidth(0.8f).aspectRatio(ART).padding(bottom = 4.dp))
        }
        Column(Modifier.padding(horizontal = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(m.model, style = T.title)
            Text(w.here(m.new, m.demo), style = T.small)
            w.from(m.hereFrom, m.from, m.state)?.let { Text(it, style = T.label) }
        }
    }
}

/** One model in the showroom. */
@Composable
fun ShowroomModelScreen(route: Route.ShowroomModel, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = route.key) { LoadModel { api.showroomModel(route.make, route.slug) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    ShowroomLoad(state, shared, nav, model::reload) { ShowroomModelContent(it, shared, nav) }
}

/** A model as it's drawn: every one for sale here, cheapest first, then its versions and prices when a data company has
 *  them. */
@Composable
fun ShowroomModelContent(d: ShowroomModelPage, shared: Shared, nav: Nav) {
    val w = shared.words.showroom
    ShowroomPage(d.name, nav) {
        ShowroomHead(w.fill("modelTitle", "name" to d.name), w.fill("modelLede", "name" to d.name), w.here(d.new, d.demo))
        if (d.items.isNotEmpty()) ShowroomLots(w["forSale"], d.items, shared, nav)
        else Empty(w["none"], w["noneLine"]) {
            PillButton(w["save"], { nav.go(Route.Results("cat=cars&make=${TyrebiterApi.enc(d.make)}&model=${TyrebiterApi.enc(d.model)}&cond=new", d.name)) })
        }
        d.versions?.let { VersionsTable(it, shared) }
        ShowroomBeside(d.make, d.makeSlug, d.model, d.dealers, d.articles, d.used, shared, nav)
    }
}

/**
 * A model's versions side by side: what each costs to drive away, then what a data company says about it. In a table where
 * it fits; on a phone each fact's name is over its line, and the lines go on past the edge together.
 */
@Composable
private fun VersionsTable(v: NewCarVersions, shared: Shared) {
    val w = shared.words.showroom
    val rows = w.rows(v)
    if (rows.isEmpty()) return
    Column(Modifier.testTag("showroom-versions"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("${w["versions"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
        val names = v.rows.map { (it["name"] as? kotlinx.serialization.json.JsonPrimitive)?.content.orEmpty() }
        val round = RoundedCornerShape(20.dp)
        val scroll = rememberScrollState()
        val least = 150.dp * wordsReach
        BoxWithConstraints(Modifier.fillMaxWidth().clip(round).border(1.dp, C.line, round)) {
            val beside = maxWidth >= least + least * names.size
            val one = if (beside) ((maxWidth - least) / names.size).coerceAtMost(300.dp) else least
            val cell = Modifier.width(one).padding(horizontal = 14.dp)
            Column {
                Row(Modifier.fillMaxWidth().background(C.panel).then(if (beside) Modifier else Modifier.horizontalScroll(scroll)).padding(vertical = 14.dp)) {
                    if (beside) Text(w["version"], style = T.label, modifier = Modifier.width(least).padding(horizontal = 14.dp))
                    names.forEach { Text(it, style = T.strong, modifier = cell) }
                }
                rows.forEach { r ->
                    val price = r.key == "price"
                    val style = if (price) T.title else T.body.copy(fontSize = 15.sp, lineHeight = 21.sp)
                    HorizontalDivider(color = C.line)
                    if (!beside) Text(r.label, style = T.small.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp))
                    Row(Modifier.fillMaxWidth().then(if (beside) Modifier else Modifier.horizontalScroll(scroll)).padding(top = if (beside) 11.dp else 3.dp, bottom = 11.dp)) {
                        if (beside) Text(r.label, style = T.label.copy(color = C.ink2), modifier = Modifier.width(least).padding(horizontal = 14.dp))
                        r.cells.forEach { Text(it ?: "–", style = style, modifier = cell) }
                    }
                }
            }
        }
        Text(w.note(v, v.state?.let { shared.words.search.stateNames[it] }), style = T.small)
    }
}

/** Beside a make's or model's new cars: who our team has checked is authorised to sell it, what there is to read about it,
 *  and used ones. */
@Composable
private fun ShowroomBeside(
    make: String, slug: String, model: String?, dealers: ShowroomDealers, articles: List<ArticleCard>, used: Int, shared: Shared, nav: Nav,
) {
    val w = shared.words.showroom
    if (dealers.items.isNotEmpty()) Column(Modifier.testTag("showroom-dealers"), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${w.fill("dealers", "make" to make)}.", style = T.d3, modifier = Modifier.semantics { heading() })
        Text(w.fill("dealersNote", "make" to make), style = T.muted)
        CardGrid(min = 280.dp, gap = 12.dp) { dealers.items.forEach { DealerRow(it) { nav.go(Route.Store(it.slug)) } } }
        // every one of them is in the website's dealer directory
        if (dealers.total > dealers.items.size) TextLink("${w.fill("dealersAll", "make" to make)} ›", { nav.web("/dealers/make/$slug") })
    }
    if (articles.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        val about = shared.words.reading.about
        SectionHead("${about["title"]}.", "${about["all"]} ›") { nav.go(Route.ReadingList("reviews", make = slug)) }
        CardGrid(min = 330.dp, gap = 28.dp, rows = 18.dp) { articles.forEach { ReadingRow(it, shared, nav) } }
    }
    if (used > 0) {
        val name = listOfNotNull(make, model).joinToString(" ")
        val query = "cat=cars&make=${TyrebiterApi.enc(make)}" + (model?.let { "&model=${TyrebiterApi.enc(it)}" } ?: "") + "&cond=used"
        TextLink("${w.fill("used", "name" to name)} (${Words.count(used)}) ›", { nav.go(Route.Results(query, name)) }, Modifier.testTag("showroom-used"))
    }
}

@Composable
private fun DealerRow(d: ShowroomDealer, onOpen: () -> Unit) {
    val round = RoundedCornerShape(14.dp)
    Filled(C.panel, Modifier.fillMaxWidth().clip(RoundedCornerShape(Shape.soft)).clickable(role = Role.Button, onClick = onOpen).semantics(mergeDescendants = true) {}, round = Shape.soft, pad = PaddingValues(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            if (!d.logoUrl.isNullOrEmpty()) AsyncImage(d.logoUrl, null, Modifier.size(48.dp).clip(round).background(Color.White), contentScale = ContentScale.Fit)
            else Box(Modifier.size(48.dp).clip(round).background(storeFill(d.colour)).nightEdge(round).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                Text(d.name.take(1).uppercase(), style = T.h.copy(color = storeInk(d.colour)))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(d.name, style = T.strong)
                d.place?.let { Text(it, style = T.small) }
            }
        }
    }
}

/** Listings under a heading, as they are in any search. */
@Composable
private fun ShowroomLots(title: String, lots: List<CardLot>, shared: Shared, nav: Nav, most: Int = Int.MAX_VALUE) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("$title.", style = T.d3, modifier = Modifier.semantics { heading() })
        CardGrid(rows = 26.dp) { lots.take(most).forEach { LotCard(it, shared, { id -> nav.go(Route.Listing(id)) }) } }
    }
}

@Composable
private fun ShowroomHead(title: String, lede: String, here: String) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ScreenHead("$title.", lede)
        Text(here, style = T.title, modifier = Modifier.testTag("showroom-count"))
    }
}

/** A showroom page: its title bar, then its parts down the page. */
@Composable
private fun ShowroomPage(title: String, nav: Nav, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(title, nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(34.dp),
        ) { content() }
    }
}

/** A make or model on its way, or one there's nothing of. */
@Composable
private fun <T> ShowroomLoad(state: Load<T>, shared: Shared, nav: Nav, retry: () -> Unit, content: @Composable (T) -> Unit) {
    val w = shared.words.showroom
    val pad = Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)
    if (state is Load.Ready) return content(state.value)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["title"], nav)
        when (state) {
            Load.Missing -> Empty(w["missing"], "", pad) { PillButton(w["missingBack"], { nav.go(Route.Showroom) }) }
            Load.Failed -> CantReach(retry, pad)
            else -> Loading()
        }
    }
}
