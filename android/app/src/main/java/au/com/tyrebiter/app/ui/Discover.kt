package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.AdContext
import au.com.tyrebiter.app.data.ArticleCard
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.Category
import au.com.tyrebiter.app.data.Home
import au.com.tyrebiter.app.data.SavedSearch
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words

/** A few searches to start from, as on the first app's Discover. */
internal val TRY = listOf(
    "HiLux under 30k" to "q=hilux+under+30k", "LAMS bikes" to "cat=motorbikes&lams=1", "Tinnies" to "cat=boats&q=tinny",
    "Caravans that sleep 4" to "cat=caravans&berths=4", "Bull bars" to "cat=car-parts&q=bull+bar", "No reserve" to "nores=1",
    "Closing today" to "ending=today",
)

/**
 * Discover, the reference site's way: search, the categories with what's live in each, a member's saved searches with what's
 * new on each and Look again, featured listings, their Listings you might like (after what sellers paid for), closing
 * soon, just listed, and List an item.
 */
@Composable
fun DiscoverScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "home") { LoadModel { api.home() } }
    val state by model.state.collectAsState()
    val refreshing by model.refreshing.collectAsState()
    // back in the app after being away: what's for sale has moved on
    var away by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        if (away) model.again()
        away = false
        onPauseOrDispose { away = true }
    }
    // a member's own saved searches with what's new on each (migration 153), asked again when they pull the screen down
    val member = LocalMember.current
    var pulls by remember { mutableIntStateOf(0) }
    val saved = rememberSavedSearches(member.api, member.signedIn, pulls)
    // their Look again (migration 122): the latest they've looked at, still for sale
    val again = rememberLookAgain(member.api, member.signedIn, shared.words.recent.limits.home)
    // and their Listings you might like (migration 134), worked out for them alone
    val suggested = rememberSuggestions(member.api, member.signedIn, shared.words.suggest.limits.home)
    // the camera beside the search bar, as the reference site's app has it (search by photo, register section 82)
    var photo by rememberSaveable { mutableStateOf(false) }
    val photoOn = LocalAppConfig.current?.photoSearch == true
    // the newest from Reviews & advice (migration 168), while there's something to read
    val reading = rememberLatestReading(api, LocalAppConfig.current?.reading == true)
    DiscoverContent(state, refreshing, shared, nav, LocalAppConfig.current?.notice, again, suggested = suggested, saved = saved, reading = reading,
        photo = if (photoOn) ({ photo = true }) else null) {
        model.reload()
        pulls += 1
    }
    if (photo) PhotoSearchDialog(api, shared, nav) { photo = false }
}

/** Discover as it's drawn, with a notice for everyone from the site's settings (as the first app shows it). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiscoverContent(
    state: Load<Home>, refreshing: Boolean, shared: Shared, nav: Nav, notice: String? = null, lookAgain: List<CardLot> = emptyList(),
    suggested: List<CardLot> = emptyList(), saved: List<SavedSearch> = emptyList(), reading: List<ArticleCard> = emptyList(), photo: (() -> Unit)? = null,
    onRefresh: () -> Unit,
) {
    val home = (state as? Load.Ready<Home>)?.value
    val open = { id: Long -> nav.go(Route.Listing(id)) }
    val pad = Modifier.padding(horizontal = Shape.gutter)
    val side = LocalAppWindow.current.side
    val camera = photo?.let { p -> shared.words.photo["button"] to p }
    // the home spot (migration 121), under the search and the categories, as the website's home page has it
    LoadAds()
    val homeAd = rememberAdPick("home", shared)

    Column(Modifier.fillMaxSize().background(C.bg)) {
        // the logo and starting a listing, or in a wide window (they're on the side menu there) the search bar itself
        if (side) {
            Row(Modifier.fillMaxWidth().then(pad).padding(vertical = 12.dp)) { SearchPill(Modifier.widthIn(max = Spread.Page.max), shared.words.search["placeholder"], camera) { nav.go(Route.Search) } }
        } else {
            Box(Modifier.fillMaxWidth().heightIn(min = 56.dp).then(pad), contentAlignment = Alignment.CenterStart) {
                Ends(align = Alignment.CenterVertically, first = { Wordmark() }) {
                    PillButton(shared.words.header["list"].orEmpty(), { nav.go(Route.ListItem()) }, icon = Ico.Plus, height = 40.dp)
                }
            }
        }
        OnRefresh(onRefresh)
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 6.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(26.dp)) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        if (!side) SearchPill(pad, shared.words.search["placeholder"], camera) { nav.go(Route.Search) }
                        notice?.takeIf { it.isNotBlank() }?.let {
                            Text(it, style = T.strong, modifier = pad.fillMaxWidth().background(C.sunSoft, RoundedCornerShape(18.dp)).padding(16.dp))
                        }
                        if (side) {
                            FlowRow(pad, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                TRY.forEach { (label, query) -> TryChip(label) { nav.go(Route.Results(query, label)) } }
                            }
                        } else {
                            LazyRow(contentPadding = PaddingValues(horizontal = Shape.gutter), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(TRY) { (label, query) -> TryChip(label) { nav.go(Route.Results(query, label)) } }
                            }
                        }
                    }
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(pad) {
                            SectionHead("Motors.", "${shared.words.allCategories} ›") { nav.go(Route.Categories) }
                            if (home != null) Text("${Words.count(home.cats.values.sum())} listings live now", style = T.small, modifier = Modifier.padding(top = 4.dp))
                        }
                        // the reference site's six home tiles; every category is a tap away under "All categories"
                        val tile = @Composable { c: Category, fills: Boolean ->
                            CategoryTile(c.short, c.backdrop, c.silhouette, home?.cats?.get(c.key) ?: if (home == null) null else 0, wide = fills) {
                                nav.go(Route.Results("cat=${c.key}", c.label))
                            }
                        }
                        if (LocalAppWindow.current.two) {
                            // all six across the page (fewer for somebody whose words are big)
                            CardGrid(pad, min = 136.dp, gap = 12.dp, most = shared.tiles.size) { shared.tiles.forEach { c -> tile(c, true) } }
                        } else {
                            Shelf(shared.tiles, { it.key }, gap = 10.dp) { tile(it, false) }
                        }
                    }
                }
                if (homeAd != null) item(key = "ad-home") { BannerAd(homeAd, "home", AdContext.NONE, shared.words.ads, nav, pad) }
                // a member's own saved searches with what's new on each (migration 153)
                if (saved.isNotEmpty()) item(key = "saved-searches") { SavedSearchesRow(saved, shared, nav) }
                if (lookAgain.isNotEmpty()) item(key = "look-again") {
                    val w = shared.words.recent.lookAgain
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(pad) { SectionHead("${w["title"].orEmpty()}.", "${w["all"].orEmpty()} ›") { nav.go(Route.RecentlyViewed) } }
                        Shelf(lookAgain, { it.id }) { MiniCard(it, shared, open) }
                    }
                }
                when (state) {
                    Load.Loading -> item { Loading() }
                    Load.Failed, Load.Missing -> item { CantReach(onRefresh, pad) }
                    is Load.Ready -> Unit
                }
                if (home != null) {
                    if (home.promoted.isNotEmpty()) item {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Column(pad) { SectionHead("Featured.", "See all ›") { nav.go(Route.Results("sort=featured", "Featured")) } }
                            Shelf(home.promoted, { it.id }) { MiniCard(it, shared, open, featured = true) }
                        }
                    }
                    // a member's Listings you might like (migration 134), after what sellers paid for; About these goes to its switch
                    if (suggested.isNotEmpty()) item(key = "you-might-like") {
                        val w = shared.words.suggest.row
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            // the heading's long, so what they're picked from and About these go under it
                            Column(pad, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                SectionHead("${w["title"].orEmpty()}.")
                                Text(w["lede"].orEmpty(), style = T.small.copy(color = C.muted))
                                Text("${w["about"].orEmpty()} ›", style = T.strong.copy(color = C.blue),
                                    modifier = Modifier.clickableNoRipple { nav.go(Route.RecentlyViewed) })
                            }
                            Shelf(suggested, { it.id }) { MiniCard(it, shared, open) }
                        }
                    }
                    if (home.ending.isNotEmpty()) {
                        item { Column(pad) { SectionHead("Closing soon.", "See all ›") { nav.go(Route.Results("sort=ending", "Closing soon")) } } }
                        // four on a phone, or up to two lines of them
                        if (side) item { CardGrid(pad, rows = 26.dp) { home.ending.take(8).forEach { LotCard(it, shared, open) } } }
                        else items(home.ending.take(4), key = { "e${it.id}" }) { LotCard(it, shared, open, pad) }
                    } else item {
                        Empty("Nothing's live yet.", "Be the first: list something today, or save a search and we'll tell you when it's listed.", pad)
                    }
                    if (home.fresh.isNotEmpty()) item {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Column(pad) { SectionHead("Just listed.", "See all ›") { nav.go(Route.Results("sort=newest", "Just listed")) } }
                            Shelf(home.fresh, { it.id }) { MiniCard(it, shared, open) }
                        }
                    }
                }
                // Reviews & advice (migration 168): the newest of what there is to read
                if (reading.isNotEmpty()) item(key = "reading") {
                    val w = shared.words.reading.page
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(pad) { SectionHead("${w["title"]}.", "${w["everything"]} ›") { nav.go(Route.Reading) } }
                        Shelf(reading, { it.id }, gap = 16.dp) { ReadingCard(it, shared, nav, Modifier.width(280.dp)) }
                    }
                }
                item {
                    val showroom = LocalAppConfig.current?.showroom
                    CardGrid(pad, min = if (showroom != null) 300.dp else 400.dp, gap = 20.dp, rows = 26.dp, packed = true) {
                        // the New Car Showroom (migration 168): ours, or a partner's own website
                        showroom?.let { ShowroomBand(it, shared, nav) }
                        StoresBand(shared, Modifier) { nav.go(Route.Stores) }
                        SellBand(shared, Modifier, worth = { nav.go(Route.Value()) }.takeIf { LocalAppConfig.current?.value?.shown == true }) { nav.go(Route.ListItem()) }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchPill(modifier: Modifier, placeholder: String, photo: Pair<String, () -> Unit>?, onClick: () -> Unit) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 56.dp).shadow(12.dp, RoundedCornerShape(28.dp), ambientColor = Color.Black.copy(alpha = 0.08f), spotColor = Color.Black.copy(alpha = 0.08f))
            .background(C.card, RoundedCornerShape(28.dp)).border(1.dp, C.line, RoundedCornerShape(28.dp))
            .clickable(role = Role.Button, onClickLabel = "Search Tyrebiter", onClick = onClick).padding(start = 20.dp, end = if (photo != null) 6.dp else 20.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Glyph(Ico.Search, color = C.muted)
        Text(placeholder, style = T.body.copy(color = C.muted), maxLines = lines(1), overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(vertical = 8.dp))
        // the camera beside the search bar (search by photo)
        photo?.let { (label, open) -> PhotoButton(label, onClick = open) }
    }
}

@Composable
private fun TryChip(label: String, onClick: () -> Unit) {
    Text(
        label, style = T.label.copy(fontSize = 14.sp),
        modifier = Modifier.background(C.soft, RoundedCornerShape(50)).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 14.dp, vertical = 9.dp),
    )
}

/** Stores: businesses selling on Tyrebiter, each with its own page (the website's words). */
@Composable
private fun StoresBand(shared: Shared, modifier: Modifier, onOpen: () -> Unit) {
    val w = shared.words.stores
    Row(
        modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.card)).clickable(role = Role.Button, onClick = onOpen).padding(22.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(w.list["heading"] ?: "", style = T.h)
            Text(w.list["lede"] ?: "", style = T.muted)
            Text("${w["allStores"]} ›", style = T.strong.copy(color = C.blue))
        }
    }
}

/** The dark band at the foot of Discover: List an item. */
@Composable
private fun SellBand(shared: Shared, modifier: Modifier, worth: (() -> Unit)?, onList: () -> Unit) {
    Filled(C.night, modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(24.dp), gap = 12.dp) {
        Text(
            buildAnnotatedString {
                append("Got something ")
                withStyle(SpanStyle(fontFamily = Fraunces, color = C.sun)) { append("to sell?") }
            },
            style = T.d3.copy(fontSize = 30.sp, lineHeight = 33.sp, color = Color.White),
        )
        Text(
            "List it in a few minutes: photos, price, how long it runs. Buyers pay you directly, and there's nothing for buyers to pay us.",
            style = T.body.copy(color = Color.White.copy(alpha = 0.85f)),
        )
        // white in both looks, on a band that's dark in both
        OnBright { PillButton(shared.words.header["list"].orEmpty(), onList, kind = ButtonKind.White) }
        // Value my car (migration 161), once it can price enough to be any use
        worth?.let { TextLink(shared.words.value.page["yours"], it, colour = C.sun) }
    }
}
