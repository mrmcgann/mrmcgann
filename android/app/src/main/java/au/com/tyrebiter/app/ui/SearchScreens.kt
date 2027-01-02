package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.AdLines
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.Facets
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.Place
import au.com.tyrebiter.app.data.SavedSearch
import au.com.tyrebiter.app.data.SavedSeen
import au.com.tyrebiter.app.data.SearchPage
import au.com.tyrebiter.app.data.SearchQuery
import au.com.tyrebiter.app.data.SearchWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.Suggestion
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.places
import au.com.tyrebiter.app.data.saveSearch
import au.com.tyrebiter.app.data.savedSearchSeen
import au.com.tyrebiter.app.data.suggest
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Search: type what you're after and pick from the suggestions as you go (the website's search bar: a search, a make or
 * model, a category, a state or a store, with what's live in each), or start from one of the tries.
 */
@Composable
fun SearchScreen(api: TyrebiterApi, shared: Shared, nav: Nav) {
    var text by rememberSaveable { mutableStateOf("") }
    var suggestions by remember { mutableStateOf<List<Suggestion>>(emptyList()) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    // a moment's pause while they type, then what matches (the edge keeps each answer 30 seconds)
    LaunchedEffect(text) {
        val typed = text.trim()
        if (typed.length < 2) { suggestions = emptyList(); return@LaunchedEffect }
        delay(200)
        suggestions = try { api.suggest(typed.take(80)) } catch (e: Exception) { if (e is CancellationException) throw e; suggestions }
    }
    val submit = { if (text.isNotBlank()) nav.go(Route.Results("q=${TyrebiterApi.enc(text.trim())}", text.trim())) }
    // search with a photo, while the API says it's set up (register section 82)
    var photo by rememberSaveable { mutableStateOf(false) }
    val photoOn = LocalAppConfig.current?.photoSearch == true
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("Search", nav)
        TextField(
            value = text, onValueChange = { text = it.take(80) }, singleLine = true,
            placeholder = { Text(shared.words.search["placeholder"], style = T.body.copy(color = C.muted)) },
            leadingIcon = { Glyph(Ico.Search, color = C.muted) },
            trailingIcon = if (photoOn) ({ PhotoButton(shared.words.photo["button"]) { photo = true } }) else null,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { submit() }),
            textStyle = T.body, shape = RoundedCornerShape(28.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = C.card, unfocusedContainerColor = C.card,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
            ),
            modifier = Modifier.padding(horizontal = Shape.gutter).fillMaxWidth().fieldEdge(shape = RoundedCornerShape(28.dp)).called(shared.words.search["placeholder"]).focusRequester(focus),
        )
        if (suggestions.isNotEmpty()) {
            LazyColumn(contentPadding = PaddingValues(vertical = 8.dp)) {
                items(suggestions, key = { it.kind + "\u0000" + it.label + "\u0000" + it.href }) { s ->
                    SuggestionRow(s) { nav.open(s.href) }
                    HorizontalDivider(color = C.line, modifier = Modifier.padding(horizontal = Shape.gutter))
                }
            }
        } else {
            Text("Try", style = T.eyebrow, modifier = Modifier.padding(start = Shape.gutter, top = 24.dp, bottom = 8.dp))
            TRY.forEach { (label, query) ->
                Text(label, style = T.strong.copy(color = C.blue), modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Results(query, label)) }
                    .padding(horizontal = Shape.gutter, vertical = 12.dp))
            }
        }
    }
    if (photo) PhotoSearchDialog(api, shared, nav) { photo = false }
}

/** The camera beside a search bar (search by photo, register section 82). */
@Composable
fun PhotoButton(label: String, size: androidx.compose.ui.unit.Dp = 22.dp, onClick: () -> Unit) {
    Box(
        Modifier.size(48.dp).clickable(role = Role.Button, onClickLabel = label, onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Glyph(Ico.Camera, size = size, color = C.ink) }
}

/** A suggestion: what it is, its kind ("Make", "Store"), and what's live. */
@Composable
fun SuggestionRow(s: Suggestion, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = Shape.gutter, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Glyph(if (s.kind == "store") Ico.Tag else Ico.Search, size = 18.dp, color = C.muted)
        Column(Modifier.weight(1f)) {
            Text(s.label, style = T.strong)
            s.sub?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
        }
        s.n?.let { Text(Words.count(it), style = T.small) }
    }
}

/**
 * Search results, a page at a time (48 a page, like the website), with the search the way the website shows it: its
 * heading, the categories with what's in each, the filters chosen as chips, the order, the filters, and saving it.
 */
class ResultsModel(private val api: TyrebiterApi, start: Map<String, String>, private val keys: List<String>) : ViewModel() {
    val lots = mutableStateListOf<CardLot>()
    var state by mutableStateOf<Load<Unit>>(Load.Loading)
        private set
    var hasMore by mutableStateOf(false)
        private set
    /** The search: the filters as the API read them (cleaned), the counts beside every filter, the heading and chips. */
    var filters by mutableStateOf(start)
        private set
    var facets by mutableStateOf<Facets?>(null)
        private set
    var heading by mutableStateOf<String?>(null)
        private set
    var chips by mutableStateOf<List<FilterOption>>(emptyList())
        private set
    /** Saving it: busy, saved (this search), or what went wrong. */
    var saving by mutableStateOf(false)
        private set
    var savedFor by mutableStateOf<Map<String, String>?>(null)
        private set
    var saveError by mutableStateOf<String?>(null)
        private set
    private var page = 0
    private var loadingMore = false
    private var asked = 0
    /** One of the member's saved searches, opened (migration 153): when they looked before, how many are new since, and what
     *  it searches for. In another order it's the same search; changed, it isn't any more. */
    private var seen by mutableStateOf<SavedSeen?>(null)
    private var seenOf: Map<String, String> = emptyMap()
    private var looking = false
    val savedSeen: SavedSeen? get() = seen?.takeIf { seenOf == unordered(filters) }

    private fun unordered(f: Map<String, String>) = f - "sort"

    init { search(start) }

    /** Its results are here, so they've looked at it: once, however often this screen comes back. */
    fun look(id: String) {
        if (seen != null || looking || state !is Load.Ready) return
        looking = true
        val of = unordered(filters)
        viewModelScope.launch {
            try {
                val look = api.savedSearchSeen(id)
                seenOf = of
                seen = look
            } catch (e: Exception) {
                // one deleted since, or that couldn't be reached: the results are the same without it
                if (e is CancellationException) throw e
            } finally {
                looking = false
            }
        }
    }

    /** A new search from its first page (a filter changed, or the order). */
    fun search(f: Map<String, String>) {
        val mine = ++asked
        filters = f
        if (lots.isEmpty()) state = Load.Loading
        viewModelScope.launch {
            try {
                val next = api.search(SearchQuery.write(f, keys), 1)
                if (mine == asked) take(next, replacing = true)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                if (mine == asked && lots.isEmpty()) state = Load.Failed
            }
        }
    }

    fun more() {
        if (loadingMore || !hasMore) return
        loadingMore = true
        val mine = asked
        viewModelScope.launch {
            try {
                val next = api.search(SearchQuery.write(filters, keys), page + 1)
                if (mine == asked) take(next, replacing = false)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
            } finally {
                loadingMore = false
            }
        }
    }

    private fun take(next: SearchPage, replacing: Boolean) {
        if (replacing) lots.clear()
        lots.addAll(next.lots.filter { n -> lots.none { it.id == n.id } })
        page = next.page
        hasMore = next.hasMore
        filters = next.filters
        facets = next.facets ?: facets
        heading = next.heading
        chips = next.chips
        state = Load.Ready(Unit)
    }

    /** Saved for an alert when something new matches. */
    fun save(label: String) {
        saving = true
        saveError = null
        viewModelScope.launch {
            try {
                api.saveSearch(filters, label)
                savedFor = filters
            } catch (e: ApiFailure) {
                saveError = e.message
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                saveError = ApiFailure.FALLBACK
            } finally {
                saving = false
            }
        }
    }
}

/** What the results screen shows: the listings so far, the search as the API read it, and saving it. */
data class ResultsView(
    val state: Load<Unit>,
    val lots: List<CardLot>,
    val hasMore: Boolean,
    val filters: Map<String, String>,
    val facets: Facets?,
    val heading: String?,
    val chips: List<FilterOption>,
    val saving: Boolean = false,
    val saved: Boolean = false,
    val saveError: String? = null,
    /** One of their saved searches (migration 153): when they looked before, and how many are new since. */
    val seen: SavedSeen? = null,
)

/** What the results screen does: a new search (the filters changed), the next page, and saving it. */
class ResultsActions(
    val change: (Map<String, String>) -> Unit, val more: () -> Unit, val save: () -> Unit, val filter: () -> Unit,
    /** Searching with another photo (the results of a photo search). */
    val photo: (() -> Unit)? = null,
    /** What the filters ask for, where they're beside the results (a wide window): suburbs as they type, and where the phone is. */
    val places: (suspend (String) -> List<Place>)? = null, val nearMe: NearMe? = null,
)

@Composable
fun ResultsScreen(route: Route.Results, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val words = shared.words.search
    val model = viewModel(key = route.key) { ResultsModel(api, SearchQuery.read(route.query, words.keys), words.keys) }
    val member = LocalMember.current
    var filtering by rememberSaveable { mutableStateOf(false) }
    // the photo search these results came from, while they're still its search (a change in Refine and it's gone)
    var photo by rememberSaveable { mutableStateOf(false) }
    val notes = LocalPhotoNotes.current
    // Pick-up near me (migration 125): its permission asked through this screen's activity
    val nearMe = rememberNearMe(api)
    val f = model.filters
    val title = model.heading ?: route.title
    val change = { patch: Map<String, String> ->
        val next = f.toMutableMap()
        for ((k, v) in patch) if (v.isEmpty()) next.remove(k) else next[k] = v
        model.search(next)
    }
    OnRefresh { model.search(model.filters) }
    // one of their saved searches (migration 153): once its results are here, they've looked at it
    val ready = model.state is Load.Ready
    LaunchedEffect(member.signedIn, ready) {
        if (member.signedIn && ready) SavedSearch.idIn(route.query)?.let(model::look)
    }
    val seen = model.savedSeen
    val view = ResultsView(model.state, model.lots, model.hasMore, f, model.facets, model.heading, model.chips, model.saving, model.savedFor == f || seen != null, model.saveError, seen)
    val note = notes?.note?.takeIf { it.query == route.query && it.found.f == f }
    ResultsContent(view, route.title, shared, nav, ResultsActions(
        change = change,
        more = model::more,
        save = { if (!member.signedIn) nav.signIn(Route.Results(SearchQuery.write(f, words.keys), title)) else model.save(title) },
        filter = { filtering = true },
        photo = { photo = true },
        places = { q -> api.places(q) }, nearMe = nearMe,
    ), note)
    if (photo) PhotoSearchDialog(api, shared, nav) { photo = false }
    // over the screen, unless there's room for them beside the results (the tablet turned while they were open)
    if (filtering && !LocalAppWindow.current.two) {
        FilterDialog(words, shared, f, model.facets, close = { filtering = false }, places = { q -> api.places(q) }, nearMe = nearMe, change = change)
    }
}

/**
 * The results as they're drawn (the screenshots draw them from the API's own answer): the categories with what's in each,
 * the count, the order and the filters, the chips and saving, then the listings a page at a time.
 */
@Composable
fun ResultsContent(view: ResultsView, title: String, shared: Shared, nav: Nav, act: ResultsActions, note: PhotoNote? = null) {
    val words = shared.words.search
    val open = { id: Long -> nav.go(Route.Listing(id)) }
    val f = view.filters
    val canSave = f.keys.any { it != "sort" && it != "view" }
    // "New listing" on what went live since they last looked at this saved search
    val mark = { lot: CardLot -> shared.words.saved["tag"].takeIf { it.isNotEmpty() && view.seen != null && SavedSearch.isNew(lot.publishedAt, view.seen.since) } }
    LoadAds()
    // with room for two columns the filters stay down the left, and each change shows in the results beside them
    val beside = LocalAppWindow.current.two
    // a phone's one card across, or as many as fit
    val card = if (LocalAppWindow.current.side) Layouts.card else 300.dp
    val gutter = Shape.gutter
    val column = if (beside) Layouts.between / 2 else gutter
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(view.heading ?: title, nav)
        Row(Modifier.fillMaxWidth().weight(1f)) {
            if (beside) FilterColumn(words, shared, f, view.facets, act, Modifier.padding(start = gutter))
            BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
                // the ads among the results where the website puts them (AdLines.feedSlots: the search spot's banner after the 4th
                // and the 10th, a native ad after the 7th; on whole rows on a tablet), each only when there's one to show
                val cols = across(maxWidth - column - gutter, card)
                val ctx = AdLines.searchContext(view.filters)
                val spots = LocalAds.current
                val ads = spots?.data
                val now = LocalNow.current
                val roll = rememberSaveable { kotlin.random.Random.nextInt(1000) }
                val feed = if (ads == null || view.state !is Load.Ready) emptyList() else AdLines.feedSlots(view.lots.size, cols).mapNotNull { slot ->
                    AdLines.pick(slot.spot, ads, shared.words.ads, now(), slot.n + roll, ctx, spots?.mine)?.let { slot to it }
                }
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = card),
                    contentPadding = PaddingValues(start = column, end = gutter, bottom = 32.dp),
                    horizontalArrangement = Arrangement.spacedBy(18.dp), verticalArrangement = Arrangement.spacedBy(if (cols > 1) 26.dp else 16.dp),
                ) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            // every category with what's in it ("All" first), the way the website's results start
                            if (!beside) Row(Modifier.past(gutter).horizontalScroll(rememberScrollState()).padding(horizontal = gutter), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                CategoryPill(words["all"], view.facets?.cats?.values?.sum(), f["cat"].isNullOrEmpty()) { act.change(words.categoryClears.associateWith { "" } + ("cat" to "")) }
                                shared.categories.forEach { c ->
                                    CategoryPill(c.short.ifEmpty { c.label }, view.facets?.let { it.cats[c.key] ?: 0 }, f["cat"] == c.key) {
                                        act.change(words.categoryClears.associateWith { "" } + ("cat" to c.key))
                                    }
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                if (beside) Text(view.facets?.total?.let { words.count(it) } ?: words["searching"], style = T.strong, modifier = Modifier.weight(1f))
                                else Row(
                                    Modifier.heightIn(min = 40.dp).background(C.ink, RoundedCornerShape(50)).clickable(role = Role.Button, onClick = act.filter).padding(horizontal = 16.dp),
                                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Glyph(Ico.Filter, size = 18.dp, color = C.onInk)
                                    Text(words["title"] + if (view.chips.isEmpty()) "" else " (${view.chips.size})", style = T.label.copy(color = C.onInk), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
                                }
                                SortMenu(words, f["cat"], f["near"] != null, f["sort"] ?: "featured") { v -> act.change(mapOf("sort" to if (v == "featured") "" else v)) }
                            }
                            if (view.chips.isNotEmpty() || canSave) {
                                Row(Modifier.past(column).horizontalScroll(rememberScrollState()).padding(horizontal = column), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    view.chips.forEach { chip ->
                                        Row(
                                            Modifier.heightIn(min = 36.dp).background(C.panel2, RoundedCornerShape(50))
                                                .clickable(role = Role.Button) { act.change(words.takes(chip.value).associateWith { "" }) }
                                                .semantics { contentDescription = "${words["remove"]} ${chip.label}" }
                                                .padding(horizontal = 14.dp),
                                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            Text(chip.label, style = T.label)
                                            Glyph(Ico.Close, size = 14.dp, color = C.ink)
                                        }
                                    }
                                    if (canSave) {
                                        val save = words.save
                                        Box(
                                            Modifier.heightIn(min = 36.dp).background(if (view.saved) C.panel2 else C.blueFill, RoundedCornerShape(50))
                                                .clickable(enabled = !view.saved && !view.saving, role = Role.Button, onClick = act.save)
                                                .padding(horizontal = 16.dp),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Text(if (view.saved) save["saved"] ?: "" else if (view.saving) save["saving"] ?: "" else words.saveLabel(view.filters), style = T.label.copy(color = if (view.saved) C.muted else Color.White))
                                        }
                                    }
                                }
                            }
                            if (!beside) Text(view.facets?.total?.let { words.count(it) } ?: words["searching"], style = T.strong)
                            // what goes with the category (migration 155): a motorbike's parts and gear, a boat's parts, a car's parts
                            // and stereos
                            val also = words.alsoSee(f)
                            if (also.isNotEmpty()) {
                                Row(
                                    Modifier.past(column).horizontalScroll(rememberScrollState()).padding(horizontal = column),
                                    horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(words.also, style = T.label.copy(color = C.muted))
                                    also.forEach { (label, to) ->
                                        Text(
                                            label, style = T.label.copy(color = C.blue),
                                            modifier = Modifier.clickable(role = Role.Button) { nav.go(Route.Results(SearchQuery.write(to, words.keys), label)) }.padding(vertical = 8.dp),
                                        )
                                    }
                                }
                            }
                            view.saveError?.let { Notice(it) }
                            // the results of a photo search say so, with another try
                            note?.let { PhotoNoteBox(it, shared.words.photo, act.photo ?: {}) }
                            view.seen?.let { SavedNoteBox(it, shared.words.saved, nav) }
                            // the default order is the only one sellers can pay to be higher in, so its results say so, with how
                            // they're ordered in Help (register section 119)
                            if (words.paidOrder(f) && view.lots.isNotEmpty()) {
                                val link = SpanStyle(color = C.blue)
                                Text(
                                    buildAnnotatedString {
                                        append(words["paid"] + " ")
                                        withStyle(link) { append(words["paidHow"] + " ›") }
                                    },
                                    style = T.small.copy(color = C.muted),
                                    modifier = Modifier.clickable(role = Role.Button) { nav.go(Route.Help("h-buying")) },
                                )
                            }
                        }
                    }
                    when (view.state) {
                        Load.Loading -> item(span = { GridItemSpan(maxLineSpan) }) { Loading() }
                        Load.Failed, Load.Missing -> item(span = { GridItemSpan(maxLineSpan) }) { CantReach({ act.change(emptyMap()) }) }
                        is Load.Ready -> if (view.lots.isEmpty()) {
                            item(span = { GridItemSpan(maxLineSpan) }) { Empty(words["none"], words["noneLine"]) }
                        } else {
                            var from = 0
                            feed.forEach { (slot, banner) ->
                                items(view.lots.subList(from, slot.after), key = { it.id }) { LotCard(it, shared, open, mark = mark(it)) }
                                item(key = "ad-${slot.spot}-${slot.n}", span = { GridItemSpan(maxLineSpan) }) { FeedAd(slot, banner, ctx, shared, nav) }
                                from = slot.after
                            }
                            items(view.lots.subList(from, view.lots.size), key = { it.id }) { LotCard(it, shared, open, mark = mark(it)) }
                            if (view.hasMore) item(span = { GridItemSpan(maxLineSpan) }) {
                                LaunchedEffect(view.lots.size) { act.more() }
                                Loading()
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The filters beside the results: the panel's own groups, scrolled on their own, with nothing to open or close. */
@Composable
private fun FilterColumn(words: SearchWords, shared: Shared, f: Map<String, String>, facets: Facets?, act: ResultsActions, modifier: Modifier = Modifier) {
    Column(
        modifier.width(Layouts.filters).fillMaxHeight().verticalScroll(rememberScrollState()).padding(end = Layouts.between / 2, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        Box(Modifier.fillMaxWidth().heightIn(min = 40.dp), contentAlignment = Alignment.CenterStart) {
            Ends(align = Alignment.CenterVertically, first = { Text(words["title"], style = T.h, modifier = Modifier.semantics { heading() }) }) {
                if (f.keys.any { it != "sort" }) TextLink(words["clear"], { act.change(f.keys.filter { it != "sort" }.associateWith { "" }) })
            }
        }
        CompositionLocalProvider(LocalGutter provides 0.dp) {
            InColumn(Layouts.filters - Layouts.between / 2) { Column(verticalArrangement = Arrangement.spacedBy(22.dp)) { words.groups(f["cat"]).forEach { FilterGroup(it, words, shared, f, facets, act.places, act.nearMe, act.change) } } }
        }
    }
}

/** A category with what's in it. */
@Composable
private fun CategoryPill(label: String, count: Int?, on: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.heightIn(min = 38.dp).background(if (on) C.ink else C.soft, RoundedCornerShape(50)).clickable(role = Role.Button, onClick = onClick)
            .semantics { selected = on }.padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(label, style = T.label.copy(color = if (on) C.onInk else C.ink))
        count?.let { Text(Words.count(it), style = T.small.copy(color = if (on) C.onInk.copy(alpha = 0.75f) else C.muted)) }
    }
}

/** The order, from the website's list. */
@Composable
private fun SortMenu(words: SearchWords, cat: String?, near: Boolean, current: String, pick: (String) -> Unit) {
    // "Nearest first" only while the search is near a place (migration 123)
    val sorts = words.sorts(cat, near)
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.heightIn(min = 40.dp).background(C.soft, RoundedCornerShape(50)).clickable(role = Role.DropdownList) { open = true }
                .semantics { contentDescription = words["sort"] }.padding(horizontal = 14.dp),
            contentAlignment = Alignment.Center,
        ) { Text("${words["sort"]}: ${sorts.firstOrNull { it.id == current }?.label ?: ""}", style = T.label, maxLines = lines(1), overflow = TextOverflow.Ellipsis) }
        DropdownMenu(open, { open = false }) {
            sorts.forEach { s -> DropdownMenuItem({ Text(s.label, style = T.body) }, { open = false; pick(s.id) }) }
        }
    }
}

/**
 * The filters, the website's panel over the screen: what the category shows (filterGroups()), each change searched
 * straight away (the counts follow), then "Show 1,234 listings".
 */
@Composable
fun FilterDialog(
    words: SearchWords, shared: Shared, f: Map<String, String>, facets: Facets?, close: () -> Unit,
    places: (suspend (String) -> List<Place>)? = null, nearMe: NearMe? = null, change: (Map<String, String>) -> Unit,
) {
    ScreenDialog(close) { FilterPanel(words, shared, f, facets, close, places = places, nearMe = nearMe, change = change) }
}

/** The filters as they're drawn, over the whole screen (the screenshots draw them on their own). */
@Composable
fun FilterPanel(
    words: SearchWords, shared: Shared, f: Map<String, String>, facets: Facets?, close: () -> Unit,
    places: (suspend (String) -> List<Place>)? = null, nearMe: NearMe? = null, change: (Map<String, String>) -> Unit,
) {
    Column(Modifier.fillMaxSize().background(C.bg)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = "Close", onClick = close).semantics { contentDescription = "Close" },
                contentAlignment = Alignment.Center,
            ) { Glyph(Ico.Close, size = 18.dp, color = C.muted) }
            Ends(Modifier.weight(1f).padding(start = 4.dp, end = 12.dp), align = Alignment.CenterVertically, first = {
                Text(words["title"], style = T.title, modifier = Modifier.semantics { heading() })
            }) {
                if (f.keys.any { it != "sort" }) TextLink(words["clear"], { change(f.keys.filter { it != "sort" }.associateWith { "" }) })
            }
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
        ) {
            words.groups(f["cat"]).forEach { FilterGroup(it, words, shared, f, facets, places, nearMe, change) }
        }
        PillButton(words.show(facets?.total), close, Modifier.fillMaxWidth().padding(horizontal = Shape.gutter, vertical = 10.dp))
    }
}

/** One group of filters, as the website's panel draws it. */
@Composable
private fun FilterGroup(
    g: String, words: SearchWords, shared: Shared, f: Map<String, String>, facets: Facets?, places: (suspend (String) -> List<Place>)?,
    nearMe: NearMe?, change: (Map<String, String>) -> Unit,
) {
    val n = { v: Int? -> SearchWords.count(v) }
    when (g) {
        "category" -> FilterSection(words["category"]) {
            SelectBox(words["category"], listOf(FilterOption("", words["everything"] + n(facets?.total))) + shared.categories.map { c -> FilterOption(c.key, c.label + n(facets?.cats?.get(c.key))) }, f["cat"] ?: "") { v ->
                change(words.categoryClears.associateWith { "" } + ("cat" to v))
            }
        }
        "type" -> {
            val cat = f["cat"]
            val rule = cat?.takeIf { it != "cheap" }?.let { words.categories[it] }
            if (cat != null && rule != null) FilterSection(words.typeTitle(cat)) {
                SelectBox(words.typeTitle(cat), listOf(FilterOption("", words.anyType(rule.one))) + shared.words.sell.kinds[cat].orEmpty().map { k -> FilterOption(k.id, k.label + n(facets?.types?.get(k.id))) }, f["type"] ?: "") {
                    change(mapOf("type" to it))
                }
            }
        }
        "how" -> FilterSection(words["listingType"]) { FilterChips(f, change, words["any"], words.listingTypes, "how", null) }
        // a make, what a part suits, or a helmet's or an outboard's own brand (which has no list of models: migration 155)
        "make" -> FilterSection(words.makeTitle(f["cat"])) {
            SelectBox(words.makeTitle(f["cat"]), listOf(FilterOption("", words.anyMake(f["cat"]))) + words.makes(f, facets).map { m -> FilterOption(m, m + n(facets?.let { it.makes[m] ?: 0 })) }, f["make"] ?: "") {
                change(mapOf("make" to it, "model" to ""))
            }
            val make = f["make"]
            if (!make.isNullOrEmpty() && words.models(f, facets).isNotEmpty()) {
                SelectBox("Model", listOf(FilterOption("", words["anyModel"])) + words.models(f, facets).map { m -> FilterOption(m, m + n(facets?.models?.get("$make|$m"))) }, f["model"] ?: "") {
                    change(mapOf("model" to it))
                }
            }
        }
        "price" -> FilterSection(words["price"]) { FilterPair(f, change, "Minimum price", words["noMin"], words.prices, "min", "Maximum price", words["noMax"], words.prices, "max") }
        "year" -> FilterSection(words["year"]) {
            val years = words.years(LocalDate.now().year).map { FilterOption(it, it) }
            FilterPair(f, change, "Year from", words["from"], years, "ymin", "Year to", words["to"], years, "ymax")
        }
        "kms" -> FilterSection(words["kms"]) { FilterOne(f, change, "Maximum kilometres", words["anyKms"], words.kms(f["cat"]), "km") }
        "hours" -> FilterSection(words["hours"]) { FilterOne(f, change, "Maximum engine hours", words["anyHours"], words.hours, "hrs") }
        "cc" -> FilterSection(words["engineSize"]) {
            FilterPair(f, change, "Engine size from", words["from"], words.ccs, "ccmin", "Engine size to", words["to"], words.ccs, "ccmax")
            FilterTick(f, change, words["lams"], "lams")
        }
        "lic" -> FilterSection(words["licence"]) {
            FilterOne(f, change, "Licence", words["anyLicence"], words.licences, "lic")
            Text(words["licenceHint"], style = T.small)
        }
        "berths" -> FilterSection(words["sleeps"]) { FilterOne(f, change, "Sleeps at least", words["any"], words.berths, "berths") }
        "length" -> FilterSection(words["length"]) { FilterPair(f, change, "Length from", words["from"], words.lengths, "lenmin", "Length to", words["to"], words.lengths, "lenmax") }
        "trans" -> FilterSection(words["trans"]) { FilterChips(f, change, words["any"], words.trans, "trans", facets?.trans) }
        "fuel" -> FilterSection(words["fuel"]) { FilterChips(f, change, words["any"], words.fuels, "fuel", facets?.fuels) }
        "drive" -> FilterSection(words["drive"]) { FilterChips(f, change, words["any"], words.drives, "drive", facets?.drives) }
        // a state (then one of its districts: migration 127), or within a distance of a suburb or postcode (migration 123):
        // choosing one leaves the other
        "state" -> FilterSection(words["location"]) {
            SelectBox("State", listOf(FilterOption("", words["allAustralia"])) + words.states.map { s -> FilterOption(s, words.stateName(s) + n(facets?.let { it.states[s] ?: 0 })) }, f["state"] ?: "") {
                change(if (it.isEmpty()) mapOf("state" to "", "district" to "") else mapOf("state" to it, "district" to "", "near" to "", "within" to ""))
            }
            val districts = words.districts(f)
            if (districts.isNotEmpty()) {
                SelectBox(words["district"], listOf(FilterOption("", words["allDistricts"])) + districts.map { d -> FilterOption(d, d + n(facets?.let { it.districts[d] ?: 0 })) }, f["district"] ?: "") {
                    change(mapOf("district" to it))
                }
            }
            NearField(words.near, f["near"], f["within"], places, nearMe = nearMe, change = change)
            // only what can be picked up (migration 125: the reference site's; Pick-up near me turns it on)
            FilterTick(f, change, words["pickup"], "pickup")
        }
        // a car's safety stars (migration 158): cars in the Used Car Safety Ratings only
        "safety" -> FilterSection(words["safety"]) {
            FilterChips(f, change, words["any"], words.safetyRatings, "safety", null)
            Text(words["safetyHint"], style = T.small)
        }
        // new, demonstrators or used (migration 168)
        "cond" -> FilterSection(words["condition"]) { FilterChips(f, change, words["any"], words.conditions, "cond", null) }
        "seller" -> FilterSection(words["seller"]) { FilterChips(f, change, words["any"], words.sellers, "seller", null) }
        "rego" -> FilterSection(words["rego"]) { FilterChips(f, change, words["any"], words.regos, "rego", null) }
        "wo" -> FilterSection(words["writeOff"]) { FilterChips(f, change, words["any"], words.writeOffs, "wo", null) }
        // the reference site's Free shipping filter (migration 93), and where you're delivering to (migration 94: the reference site's shipping
        // location), kept on this phone: not a filter, so the results are the same
        "shipping" -> FilterSection(words["shipping"]) {
            FilterTick(f, change, words["free"], "free")
            val deliverTo = LocalDeliverTo.current
            if (deliverTo != null) {
                val to = shared.words.buy.deliverTo
                SelectBox(to["label"], listOf(FilterOption("", to["choose"])) + words.states.map { FilterOption(it, words.stateName(it)) },
                    deliverTo.state(LocalMember.current) ?: "") { deliverTo.set(it.ifEmpty { null }) }
                Text(to["lead"], style = T.small)
            }
        }
        "auction" -> FilterSection(words["auction"]) {
            FilterTick(f, change, words["nores"], "nores")
            FilterTick(f, change, words["buynow"], "buynow")
            FilterOne(f, change, "Closing", words["anyClose"], words.endings, "ending")
        }
    }
}

@Composable
private fun FilterSection(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = T.title, modifier = Modifier.semantics { heading() })
        content()
    }
}

/** One choice from a list, "any" first. */
@Composable
private fun FilterOne(
    f: Map<String, String>, change: (Map<String, String>) -> Unit, label: String, anyLabel: String, options: List<FilterOption>, key: String,
    modifier: Modifier = Modifier,
) {
    SelectBox(label, listOf(FilterOption("", anyLabel)) + options, f[key] ?: "", modifier) { change(mapOf(key to it)) }
}

/** From and to, side by side. */
@Composable
private fun FilterPair(
    f: Map<String, String>, change: (Map<String, String>) -> Unit,
    l1: String, any1: String, o1: List<FilterOption>, k1: String, l2: String, any2: String, o2: List<FilterOption>, k2: String,
) {
    Beside {
        FilterOne(f, change, l1, any1, o1, k1, Modifier.share())
        FilterOne(f, change, l2, any2, o2, k2, Modifier.share())
    }
}

/** Chips, "Any" first, with what's in each (tapping the one chosen takes it off). */
@Composable
private fun FilterChips(f: Map<String, String>, change: (Map<String, String>) -> Unit, anyLabel: String, options: List<FilterOption>, key: String, counts: Map<String, Int>?) {
    val choices = listOf("" to anyLabel) + options.map { o -> o.value to (o.label + (counts?.let { " " + Words.count(it[o.value] ?: 0) } ?: "")) }
    val current = f[key]
    ChipRow(choices, current ?: "", edges = true) { v -> change(mapOf(key to if (v == current) "" else v)) }
}

/** A yes for "1", the website's tick box. */
@Composable
private fun FilterTick(f: Map<String, String>, change: (Map<String, String>) -> Unit, label: String, key: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = T.body, modifier = Modifier.weight(1f))
        Switch(f[key] == "1", { change(mapOf(key to if (it) "1" else "")) }, colors = switchColours())
    }
}

/** A labelled choice in a soft grey box (the website's select): tap for the list. */
@Composable
fun SelectBox(label: String, options: List<FilterOption>, selected: String, modifier: Modifier = Modifier, pick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.value == selected }?.label ?: selected
    Box(modifier) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).background(C.soft, RoundedCornerShape(Shape.field)).fieldEdge(options.isNotEmpty())
                // nothing to choose from (a model before its make): nothing to open
                .clickable(enabled = options.isNotEmpty(), role = Role.DropdownList) { open = true }
                .semantics { contentDescription = "$label, $current" }
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(current, style = T.body, maxLines = lines(1), overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Spacer(Modifier.width(4.dp))
            Glyph(Ico.Chevron, Modifier.rotate(90f), size = 14.dp, color = C.muted)
        }
        DropdownMenu(open, { open = false }) {
            options.forEach { o -> DropdownMenuItem({ Text(o.label, style = if (o.value == selected) T.strong else T.body) }, { open = false; pick(o.value) }) }
        }
    }
}
