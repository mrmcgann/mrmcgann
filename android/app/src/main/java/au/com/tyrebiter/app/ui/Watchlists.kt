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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.SecondaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BidAnswer
import au.com.tyrebiter.app.data.BidDraft
import au.com.tyrebiter.app.data.Bidding
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.FavouriteSeller
import au.com.tyrebiter.app.data.FixedOffers
import au.com.tyrebiter.app.data.MakeOffer
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.SavedSearch
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.WatchBoard
import au.com.tyrebiter.app.data.WatchItem
import au.com.tyrebiter.app.data.Watchlist
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.askingView
import au.com.tyrebiter.app.data.followed
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Watchlists, the reference site's way: the watchlist (what they watch and everything they've bid on, with each listing's state,
 * its reminder and a private note), their saved searches (how many listings are new on each) and their favourite sellers.
 */
@Composable
fun WatchlistsScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val api = member.api
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<Watchlist?>(null) }
    var failed by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var undo by remember { mutableStateOf<WatchItem?>(null) }

    suspend fun load() {
        try {
            data = api.watchlist()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (data == null) failed = true
            member.words(x)
        }
    }

    fun say(text: String) {
        toast = text
        scope.launch {
            delay(5_000)
            if (toast == text) {
                toast = null
                undo = null
            }
        }
    }

    fun update(id: Long, change: (WatchItem) -> WatchItem) {
        data = data?.let { d -> d.copy(items = d.items.map { if (it.id == id) change(it) else it }) }
    }

    fun putBack(item: WatchItem) {
        data = data?.let { d -> if (d.items.any { it.id == item.id }) d.copy(items = d.items.map { if (it.id == item.id) item else it }) else d.copy(items = listOf(item) + d.items) }
    }

    val actions = WatchActions(
        remove = { item ->
            // off the list on screen straight away (still there, not watched, when they've bid on it or have an offer on it
            // that's still going: migration 150), back if the API says no
            data = data?.let { d ->
                d.copy(items = if (item.side.myMax == null && item.side.priceOffer == null) d.items.filter { it.id != item.id } else d.items.map { if (it.id == item.id) it.copy(side = it.side.copy(watched = false)) else it })
            }
            member.unwatched(item.id)
            scope.launch {
                try {
                    api.watch(item.id, false)
                    undo = item
                    say(MemberWords.removed(item.lot.title))
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    putBack(item)
                    say(shared.words.watch.failed.ifEmpty { member.words(x) })
                }
            }
        },
        remind = { item, hours, always ->
            update(item.id) { it.copy(side = it.side.copy(remind = hours != null, remindHours = hours ?: it.side.remindHours)) }
            scope.launch {
                try {
                    api.remind(item.id, hours, always)
                    if (always) say(shared.words.remind.alwaysSaved)
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    putBack(item)
                    say(shared.words.remind.failed.ifEmpty { member.words(x) })
                }
            }
        },
        noted = { item, text -> update(item.id) { it.copy(side = it.side.copy(note = text.ifEmpty { null })) } },
        deleteSearch = { s ->
            scope.launch {
                try {
                    api.deleteSearch(s.id)
                    data = data?.let { d -> d.copy(searches = d.searches.filter { it.id != s.id }) }
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    say(member.words(x))
                }
            }
        },
        placed = { item, answer, max, auto ->
            // a bid from the watchlist went in: the listing as it left it, straight away; then the list and counts again
            update(item.id) { x ->
                val theirs = x.copy(side = x.side.copy(myMax = max, myAuto = auto, mask = answer.mask ?: x.side.mask))
                answer.live?.let { theirs.now(it) } ?: theirs
            }
            say("${item.lot.title}: ${Bidding(shared.words.buy.bidding).done(answer, max, auto).second}")
            scope.launch {
                member.load()
                load()
            }
        },
        found = { item ->
            // it was never answered, and it's in after all
            say("${item.lot.title}: ${shared.words.steady.bidIn}")
            scope.launch {
                member.load()
                load()
            }
        },
        unfavourite = { s ->
            scope.launch {
                try {
                    api.favourite(s.name, false)
                    data = data?.let { d -> d.copy(sellers = d.sellers.filter { it.name != s.name }) }
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    say(member.words(x))
                }
            }
        },
    )

    // each time it's shown, and back in the app: what's new on their saved searches has moved on, and what's closed
    LifecycleResumeEffect(Unit) {
        val job = scope.launch { load() }
        onPauseOrDispose { job.cancel() }
    }
    // each price as it changes; once one they've bid on closes, what they've bought or can do next is read with the rest
    FollowPrices(lots = { data?.items.orEmpty().map { it.lot.followed } }) { docs ->
        val closed = docs.any { d -> data?.items.orEmpty().any { it.closes(d) } }
        docs.forEach { d -> update(d.id) { it.now(d) } }
        if (closed) scope.launch { load() }
    }
    Box(Modifier.fillMaxSize()) {
        Refreshable(::load) {
            WatchlistsContent(data, failed, shared, nav, actions) { scope.launch { load() } }
        }
        toast?.let { text ->
            Row(
                Modifier.align(Alignment.BottomCenter).padding(horizontal = Shape.gutter, vertical = 12.dp).fillMaxWidth()
                    .background(C.night, RoundedCornerShape(18.dp)).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(text, style = T.label.copy(color = Color.White), maxLines = lines(2), modifier = Modifier.weight(1f))
                undo?.let { item ->
                    TextLink("Undo", {
                        undo = null
                        putBack(item)
                        scope.launch { if (member.toggleWatch(item.id) == null) say(shared.words.watch.back) }
                    }, colour = C.sun)
                }
            }
        }
    }
}

/** What the watchlist's rows can do. */
class WatchActions(
    val remove: (WatchItem) -> Unit = {},
    /** The reminder (1, 12 or 24 hours, or none), and whether it's the choice for every new watch. */
    val remind: (WatchItem, Int?, Boolean) -> Unit = { _, _, _ -> },
    val noted: (WatchItem, String) -> Unit = { _, _ -> },
    val deleteSearch: (SavedSearch) -> Unit = {},
    val unfavourite: (FavouriteSeller) -> Unit = {},
    /** A bid from the watchlist went in: what it came to, the amount, and whether it was an auto-bid. */
    val placed: (WatchItem, BidAnswer, Double, Boolean) -> Unit = { _, _, _, _ -> },
    /** Nobody answered when it was placed, and it's in after all. */
    val found: (WatchItem) -> Unit = {},
)

@Composable
fun WatchlistsContent(data: Watchlist?, failed: Boolean, shared: Shared, nav: Nav, actions: WatchActions, retry: () -> Unit) {
    var part by rememberSaveable { mutableIntStateOf(0) }
    Column(
        Modifier.fillMaxSize().background(C.bg).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("Watchlists.", style = T.d2, modifier = Modifier.semantics { heading() })
        val parts = listOf("Watchlist", "Searches", "Sellers")
        if (bigWords) {
            ChipWrap(parts.mapIndexed { i, label -> i to label }, part) { part = it }
        } else {
            SecondaryTabRow(selectedTabIndex = part, modifier = Modifier.widthIn(max = Spread.Form.max), containerColor = C.bg, contentColor = C.ink, divider = { HorizontalDivider(color = C.line) }) {
                parts.forEachIndexed { i, label -> Tab(part == i, { part = i }, text = { Text(label, style = T.label.copy(color = if (part == i) C.ink else C.muted)) }) }
            }
        }
        when {
            data != null -> when (part) {
                1 -> SavedSearchList(data.searches, shared, nav, actions.deleteSearch)
                2 -> Sellers(data.sellers, shared, nav, actions)
                else -> WatchlistPart(data, shared, nav, actions)
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
        Box(Modifier.heightIn(min = 60.dp))
    }
}

@Composable
private fun WatchlistPart(data: Watchlist, shared: Shared, nav: Nav, actions: WatchActions) {
    val words = shared.words.watch
    val now = LocalNow.current
    val board = WatchBoard(data.items, now())
    val counts = board.counts
    var tab by rememberSaveable { mutableStateOf("all") }
    var sort by rememberSaveable { mutableStateOf("ending") }
    var sorting by remember { mutableStateOf(false) }
    var noting by remember { mutableStateOf<WatchItem?>(null) }
    var bidding by remember { mutableStateOf<WatchItem?>(null) }

    Text(board.summary, style = T.muted)
    if (tab == "all" && board.outbid.isNotEmpty()) {
        Filled(C.berry, Modifier.fillMaxWidth()) {
            Text(MemberWords.outbidOn(board.outbid.size), style = T.title)
            board.outbid.take(3).forEach { i ->
                Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Listing(i.id)) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(i.lot.title, style = T.strong, maxLines = lines(1), overflow = TextOverflow.Ellipsis)
                    Text("Now ${Words.money(i.lot.currentBid)} · ${Bidding(shared.words.buy.bidding).yours(i.side.myMax ?: 0.0, i.side.myAuto)} · ${rememberCountdown(i.lot.endsAt)}", style = T.small.copy(color = C.ink))
                }
            }
        }
    }
    ChipRow(words.tabs.map { it.id to "${it.label} ${counts[it.id] ?: 0}" }, tab, edges = true) { tab = it }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Box {
            Row(
                Modifier.clickable(role = Role.DropdownList) { sorting = true }.padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text("Sort: ${words.sorts.firstOrNull { it.id == sort }?.label.orEmpty()}", style = T.label.copy(color = C.blue))
                Glyph(Ico.Filter, size = 16.dp, color = C.blue)
            }
            DropdownMenu(sorting, { sorting = false }) {
                words.sorts.forEach { s -> DropdownMenuItem({ Text(s.label, style = T.body) }, { sort = s.id; sorting = false }) }
            }
        }
    }
    val shown = board.live(tab, sort) + board.finished(tab, sort)
    if (shown.isEmpty()) {
        if (tab == "all") {
            Empty(words.empty.getOrElse(0) { "" }, words.empty.getOrElse(1) { "" }) { PillButton("Browse listings", { nav.home(Tab.Discover) }) }
        } else {
            Empty("Nothing here right now.", "Try another tab.")
        }
    }
    CardGrid(min = 320.dp) { shown.forEach { i -> key(i.id) { WatchCard(i, board, shared, nav, actions, bid = { bidding = i }) { noting = i } } } }
    // the watchlist spot (migration 121), under the listings they're following, as the website has it
    LoadAds()
    AdSpot("watch", shared, nav)
    noting?.let { item -> NoteDialog(item, shared, { noting = null }) { text -> actions.noted(item, text) } }
    // (as it is now: its price moves while they're choosing)
    bidding?.let { picked -> data.items.firstOrNull { it.id == picked.id } ?: picked }?.let { item ->
        QuickBidDialog(item, shared, nav, close = { bidding = null }, terms = {
            // the current Terms need accepting first: the listing asks for that
            bidding = null
            nav.go(Route.Listing(item.id))
        }, found = {
            if (bidding?.id == item.id) bidding = null
            actions.found(item)
        }) { answer, max, auto ->
            bidding = null
            actions.placed(item, answer, max, auto)
        }
    }
}

/**
 * A listing on the watchlist: its picture, where it stands for this member, the price and time left (or its result),
 * its reminder, their private note, and taking it off the list.
 */
@Composable
fun WatchCard(item: WatchItem, board: WatchBoard, shared: Shared, nav: Nav, actions: WatchActions, bid: () -> Unit = {}, note: () -> Unit) {
    val member = LocalMember.current
    val state = board.state(item)
    val live = board.isLive(item)
    val lot = item.lot
    val now = LocalNow.current
    // bidding without leaving the watchlist: signed in, set up, the current Terms accepted, and not their own listing
    val me = member.me
    val canBid = me?.user != null && me.missing.isEmpty() && me.profile?.termsCurrent != false && !item.side.isSeller
    Filled(C.bg, Modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.soft)), pad = PaddingValues(14.dp)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Listing(item.id)) },
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Stage(lot, shared, Modifier.size(112.dp, 84.dp).clip(RoundedCornerShape(16.dp)), artWidth = 0.85f)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Tag(state.t, Tone.of(state.tone), Modifier.then(if (state.tone == "#FFFFFF") Modifier.border(1.dp, C.line, RoundedCornerShape(50)) else Modifier), ink = Tone.on(state.tone))
                Text(lot.title, style = T.strong, maxLines = lines(2), overflow = TextOverflow.Ellipsis)
                if (live && lot.isAsking) {
                    // an asking price (migration 64): its price, and how long it's listed
                    val w = shared.words.buy.asking
                    val ask = lot.askingView(shared.words.buy)
                    Text(ask.price, style = T.price)
                    // plus GST, the full price is under it, drawn the same (migration 164)
                    ask.full?.let {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(it, style = T.price, modifier = Modifier.alignByBaseline())
                            Text(shared.words.buy.priceWays["includingLabel"], style = T.small, modifier = Modifier.alignByBaseline())
                        }
                    }
                    if (!ask.onApplication) Text(if (lot.nearOffer) "${w["label"]}, ${w["nearOffer"]}" else w["label"], style = T.small)
                    Text("Listed until ${MemberWords.dateTime(lot.endsAt)}", style = T.small)
                } else if (live && lot.isBuyOnly) {
                    // Buy Now only (migration 89): its price each, how many are left, and when it closes
                    Text(Words.money(lot.shownPrice), style = T.price)
                    Text(lot.priceLabel, style = T.small)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Glyph(Ico.Clock, size = 14.dp, color = C.muted)
                        Text(rememberCountdown(lot.endsAt), style = T.small)
                    }
                } else if (live) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(Words.money(lot.shownPrice), style = T.price)
                        item.side.myMax?.let { Text(Bidding(shared.words.buy.bidding).yours(it, item.side.myAuto), style = T.small) }
                    }
                    val soon = Words.instant(lot.endsAt)?.let { it.toEpochMilli() - now().toEpochMilli() < 3_600_000 } ?: false
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Glyph(Ico.Clock, size = 14.dp, color = if (soon) C.urgent else C.muted)
                        Text(rememberCountdown(lot.endsAt), style = T.small.copy(color = if (soon) C.urgent else C.muted))
                    }
                } else {
                    Text(board.result(item), style = T.small)
                    // a seller's Fixed Price Offer still open to them (migration 131)
                    FixedOffers.watchLine(item.side.fixedOffer, shared.zone(item.side.fixedOffer?.state ?: lot.state), shared.words.buy.fixedOffer)?.let {
                        Text(it, style = T.label.copy(color = C.blue), modifier = Modifier.testTag("watch-fixed-offer"))
                    }
                }
            }
        }
        // their offer waiting on its seller, or a counter-offer waiting on them (migration 150)
        MakeOffer.watchLine(item.side.priceOffer, shared.zone(lot.state), shared.words.buy.makeOffer)?.let {
            Text(
                it, style = T.label.copy(color = C.blue),
                modifier = Modifier.clickable(role = Role.Button) { nav.go(Route.Listing(item.id)) }.padding(vertical = 4.dp).testTag("watch-price-offer"),
            )
        }
        if (live && lot.isAsking) {
            if (item.side.isSeller) Text("Your listing", style = T.small)
            else PillButton(shared.words.buy.asking["contact"], { nav.go(Route.Listing(item.id)) }, height = 44.dp)
        } else if (live && lot.isBuyOnly) {
            // bought on the listing, as many as they want (migration 89)
            if (item.side.isSeller) Text("Your listing", style = T.small)
            else if (lot.left > 0) PillButton(shared.words.buy.buyOnly["buy"], { nav.go(Route.Listing(item.id)) }, height = 44.dp)
        } else if (live) {
            val (label, tone) = MemberWords.reserveTag(lot.hasReserve, lot.reserveMet)
            Tag(label, Tone.of(tone))
            when {
                item.side.isSeller -> Text("Your listing", style = T.small)
                !canBid -> PillButton("Place bid", { nav.go(Route.Listing(item.id)) }, height = 44.dp)
                state.k == "winning" -> PillButton(Bidding(shared.words.buy.bidding).button(item.bidSide(), true), bid, kind = ButtonKind.White, height = 44.dp, modifier = Modifier.border(1.dp, C.line, RoundedCornerShape(50)))
                else -> PillButton("Bid ${Words.money(BuyLines.nextBid(lot.currentBid ?: 0.0, lot.bidCount, lot.startPrice ?: 0.0))}", bid, height = 44.dp)
            }
        } else if (state.k == "won") {
            PillButton(shared.words.buy.seePurchase, { nav.go(item.side.invoiceId?.let { Route.Purchase(it) } ?: Route.Purchases) }, height = 42.dp)
        } else if (state.k == "offers") {
            PillButton("Make an offer", { nav.go(Route.Listing(item.id)) }, height = 42.dp)
        }
        if (item.side.watched && live && !lot.isAsking) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(shared.words.remind.label, style = T.small)
                ChipRow(shared.words.remind.short.map { (it.hours ?: 0) to it.label }, item.reminder ?: 0, colour = C.sky) { h ->
                    actions.remind(item, if (h == 0) null else h, false)
                }
                TextLink(shared.words.remind.always, { actions.remind(item, item.reminder, true) })
            }
        }
        if (item.side.watched) {
            Ends(align = Alignment.CenterVertically, first = {
                Row(
                    Modifier.clickable(role = Role.Button, onClick = note).padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Glyph(Ico.Doc, size = 16.dp, color = C.blue)
                    Text(if (item.side.note == null) shared.words.watch.noteAdd else "Edit note", style = T.label.copy(color = C.blue))
                }
            }) {
                Row(
                    Modifier.clickable(role = Role.Button) { actions.remove(item) }.padding(vertical = 6.dp)
                        .semantics(mergeDescendants = true) { contentDescription = "Remove ${lot.title} from your watchlist" },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Glyph(Ico.HeartOn, size = 16.dp)
                    Text("Remove", style = T.label.copy(color = C.muted))
                }
            }
            item.side.note?.let { text ->
                Text(text, style = T.small.copy(color = C.ink2), modifier = Modifier.fillMaxWidth().background(C.sunFaint, RoundedCornerShape(12.dp)).padding(10.dp))
            }
        }
    }
}

/** A private note on a watched listing: only they see it. */
@Composable
fun NoteDialog(item: WatchItem, shared: Shared, close: () -> Unit, saved: (String) -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val words = shared.words
    val max = words.remind.noteMax
    var text by rememberSaveable { mutableStateOf(item.side.note.orEmpty()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    RaisedDialog(close) {
        Filled(C.bg, Modifier.fillMaxWidth(), pad = PaddingValues(20.dp), gap = 12.dp) {
            Text(item.lot.title, style = T.title)
            TextField(
                value = text, onValueChange = { text = it.take(max) }, minLines = 4,
                placeholder = { Text(words.watch.notePlaceholder, style = T.body.copy(color = C.muted)) },
                textStyle = T.body, shape = RoundedCornerShape(Shape.field),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = C.soft, unfocusedContainerColor = C.soft,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
                ),
                modifier = Modifier.fillMaxWidth().fieldEdge().called("Your note"),
            )
            Text(words.watch.noteHint["idle"].orEmpty(), style = T.small)
            error?.let { Notice(it) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(if (busy) words.watch.noteHint["saving"] ?: "Saving…" else "Save note", {
                    busy = true
                    scope.launch {
                        try {
                            member.api.note(item.id, text)
                            saved(text.trim())
                            close()
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            error = words.watch.noteHint["error"] ?: member.words(x)
                        } finally {
                            busy = false
                        }
                    }
                }, Modifier.weight(1f), enabled = !busy)
                PillButton("Close", close, kind = ButtonKind.Soft)
            }
        }
    }
}

@Composable
private fun Sellers(list: List<FavouriteSeller>, shared: Shared, nav: Nav, actions: WatchActions) {
    Text(shared.words.remind.favouriteHint, style = T.small)
    if (list.isEmpty()) Empty("No favourite sellers.", shared.words.watch.sellersEmpty)
    list.forEach { s ->
        Column {
            Beside(Modifier.fillMaxWidth().padding(vertical = 8.dp), gap = 12.dp, under = 6.dp) {
                Column(
                    Modifier.share().clickable(role = Role.Button) { nav.go(Route.Member(s.name)) },
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(s.name, style = T.strong)
                    Text(Words.feedbackLine(s.summary), style = T.small)
                    Text("${Words.count(s.live)} listed now", style = T.small)
                }
                TextLink("Remove", { actions.unfavourite(s) })
            }
            HorizontalDivider(color = C.line)
        }
    }
}

/**
 * Bidding from the watchlist without leaving it: a bid or an auto-bid (migration 154), then the same confirm step as the
 * listing's. The listing's own rules (place_bid) decide.
 */
@Composable
fun QuickBidDialog(
    item: WatchItem, shared: Shared, nav: Nav, close: () -> Unit, terms: () -> Unit,
    /** Nobody answered when it was placed, and it's in after all. */
    found: () -> Unit = {},
    done: (BidAnswer, Double, Boolean) -> Unit,
) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val buy = shared.words.buy
    val words = remember(buy) { Bidding(buy.bidding) }
    val lot = item.lot
    val side = item.bidSide()
    var draft by remember(item.id) { mutableStateOf(BidDraft()) }
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val auto = draft.auto(side)

    fun unconfirm() {
        confirming = false
        draft = draft.back(side)
    }

    // an amount bidding's passed gives way to the next one (never while they're confirming it)
    LaunchedEffect(side) { draft = draft.keep(side) }

    if (confirming) {
        ConfirmBidDialog(lot.title, item.side.sellerType, side, draft.typed(side), auto, buy, nav, busy = busy, place = {
            val max = draft.typed(side)
            busy = true
            scope.launch {
                try {
                    done(member.api.bid(item.id, max, auto), max, auto)
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    if (x is ApiFailure && x.terms) {
                        terms()
                    } else {
                        val said = member.words(x)
                        error = said
                        unconfirm()
                        // never answered: their side of it says whether it's in, once it comes (unless they've gone on to something else since)
                        if (x is ApiFailure && x.unanswered) {
                            busy = false
                            val mine = member.api.sideWhenItComes(item.id)
                            if (mine != null && error == said && !confirming) {
                                if (mine.myMax == max) found() else error = shared.words.steady.bidOut
                            }
                        }
                    }
                } finally {
                    busy = false
                }
            }
        }, makeAuto = { draft = draft.pick(true) }, close = ::unconfirm)
        return
    }
    val button = words.button(side, auto)
    SheetDialog(button, close) {
        val price = if (side.bids > 0) "${buy.bid["current"]} ${Words.money(side.bid)}" else "${buy.bid["start"]} ${Words.money(side.start)}"
        Text("$price${side.max?.let { ", ${words.yours(it, side.auto)}" }.orEmpty()}. ${rememberCountdown(lot.endsAt)} left.", style = T.muted)
        Text(lot.title, style = T.strong)
        BidAmount(draft, side, words) { draft = it }
        error?.let { Notice(it) }
        PillButton(button, {
            error = words.problem(side, draft.typed(side), auto)
            if (error == null) {
                draft = draft.hold(side)
                confirming = true
            }
        }, Modifier.fillMaxWidth())
        PillButton("Cancel", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}
