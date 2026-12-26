package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.window.Dialog
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BidAnswer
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Watchlists, the Trade Me way: the watchlist (what they watch and everything they've bid on, with each listing's state,
 * its reminder and a private note), their saved searches and their favourite sellers.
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
        placed = { item, answer, max ->
            // a bid from the watchlist went in: its price, close and who leads, straight away; then the list and counts again
            val me = member.me?.user?.id
            update(item.id) { x ->
                x.copy(
                    lot = x.lot.copy(currentBid = answer.currentBid, endsAt = answer.endsAt ?: x.lot.endsAt, bidCount = x.lot.bidCount + 1),
                    side = x.side.copy(myMax = max, leaderId = if (answer.leading) me else if (x.side.leaderId == me) null else x.side.leaderId),
                )
            }
            say(BuyLines.quickBidResult(item.lot.title, answer.leading, answer.currentBid, max, shared.words.buy.bid["extended"].takeIf { answer.extended }))
            scope.launch {
                member.load()
                delay(1_000)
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

    LaunchedEffect(Unit) { load() }
    Box(Modifier.fillMaxSize()) {
        Refreshable(::load) {
            WatchlistsContent(data, failed, member.me?.user?.id, shared, nav, actions) { scope.launch { load() } }
        }
        toast?.let { text ->
            Row(
                Modifier.align(Alignment.BottomCenter).padding(horizontal = Shape.gutter, vertical = 12.dp).fillMaxWidth()
                    .background(C.ink, RoundedCornerShape(18.dp)).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(text, style = T.label.copy(color = Color.White), maxLines = 2, modifier = Modifier.weight(1f))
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
    /** A bid from the watchlist went in: what it came to, and the maximum. */
    val placed: (WatchItem, BidAnswer, Double) -> Unit = { _, _, _ -> },
)

@Composable
fun WatchlistsContent(data: Watchlist?, failed: Boolean, userId: String?, shared: Shared, nav: Nav, actions: WatchActions, retry: () -> Unit) {
    var part by rememberSaveable { mutableIntStateOf(0) }
    Column(
        Modifier.fillMaxSize().background(C.bg).verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("Watchlists.", style = T.d2, modifier = Modifier.semantics { heading() })
        SecondaryTabRow(selectedTabIndex = part, containerColor = C.bg, contentColor = C.ink, divider = { HorizontalDivider(color = C.line) }) {
            listOf("Watchlist", "Searches", "Sellers").forEachIndexed { i, label ->
                Tab(part == i, { part = i }, text = { Text(label, style = T.label.copy(color = if (part == i) C.ink else C.muted)) })
            }
        }
        when {
            data != null -> when (part) {
                1 -> Searches(data.searches, shared, nav, actions)
                2 -> Sellers(data.sellers, shared, nav, actions)
                else -> WatchlistPart(data, userId, shared, nav, actions)
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
        Box(Modifier.heightIn(min = 60.dp))
    }
}

@Composable
private fun WatchlistPart(data: Watchlist, userId: String?, shared: Shared, nav: Nav, actions: WatchActions) {
    val words = shared.words.watch
    val now = LocalNow.current
    val board = WatchBoard(data.items, userId, now())
    val counts = board.counts
    var tab by rememberSaveable { mutableStateOf("all") }
    var sort by rememberSaveable { mutableStateOf("ending") }
    var sorting by remember { mutableStateOf(false) }
    var noting by remember { mutableStateOf<WatchItem?>(null) }
    var bidding by remember { mutableStateOf<WatchItem?>(null) }

    Text(board.summary, style = T.muted)
    if (tab == "all" && board.outbid.isNotEmpty()) {
        Column(Modifier.fillMaxWidth().background(C.berry, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(MemberWords.outbidOn(board.outbid.size), style = T.title.copy(color = Color.White))
            board.outbid.take(3).forEach { i ->
                Column(Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Listing(i.id)) }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(i.lot.title, style = T.strong.copy(color = Color.White), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("Now ${Words.money(i.lot.currentBid)} · your max ${Words.money(i.side.myMax)} · ${rememberCountdown(i.lot.endsAt)}", style = T.small.copy(color = Color.White.copy(alpha = 0.9f)))
                }
            }
        }
    }
    ChipRow(words.tabs.map { it.id to "${it.label} ${counts[it.id] ?: 0}" }, tab) { tab = it }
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
    shown.forEach { i -> WatchCard(i, board, shared, nav, actions, bid = { bidding = i }) { noting = i } }
    // the watchlist spot (migration 121), under the listings they're following, as the website has it
    LoadAds()
    AdSpot("watch", shared, nav)
    noting?.let { item -> NoteDialog(item, shared, { noting = null }) { text -> actions.noted(item, text) } }
    bidding?.let { item ->
        QuickBidDialog(item, shared, nav, close = { bidding = null }, terms = {
            // the current Terms need accepting first: the listing asks for that
            bidding = null
            nav.go(Route.Listing(item.id))
        }) { answer, max ->
            bidding = null
            actions.placed(item, answer, max)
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
    Column(
        Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(Shape.soft)).border(1.dp, C.line, RoundedCornerShape(Shape.soft)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.go(Route.Listing(item.id)) },
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Stage(lot, shared, Modifier.size(112.dp, 84.dp).clip(RoundedCornerShape(16.dp)), artWidth = 0.85f)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Tag(state.t, Tone.of(state.tone), Modifier.then(if (state.tone == "#FFFFFF") Modifier.border(1.dp, C.line, RoundedCornerShape(50)) else Modifier), ink = Tone.on(state.tone))
                Text(lot.title, style = T.strong, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (live && lot.isAsking) {
                    // an asking price (migration 64): its price, and how long it's listed
                    val w = shared.words.buy.asking
                    Text(Words.money(lot.shownPrice), style = T.price)
                    Text(if (lot.nearOffer) "${w["label"]}, ${w["nearOffer"]}" else w["label"], style = T.small)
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
                        item.side.myMax?.let { Text("your max ${Words.money(it)}", style = T.small) }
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
                state.k == "winning" -> PillButton("Raise max", bid, kind = ButtonKind.White, height = 44.dp, modifier = Modifier.border(1.dp, C.line, RoundedCornerShape(50)))
                else -> PillButton("Bid ${Words.money(BuyLines.nextBid(lot.currentBid ?: 0.0, lot.bidCount, lot.startPrice ?: 0.0))}", bid, height = 44.dp)
            }
        } else if (state.k == "won") {
            PillButton(shared.words.buy.seePurchase, { nav.go(item.side.invoiceId?.let { Route.Purchase(it) } ?: Route.Purchases) }, height = 42.dp)
        } else if (state.k == "offers") {
            PillButton("Make an offer", { nav.go(Route.Listing(item.id)) }, height = 42.dp)
        }
        if (item.side.watched && live && !lot.isAsking) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                ChipRow(shared.words.remind.short.map { (it.hours ?: 0) to it.label }, item.reminder ?: 0, colour = C.sky, onColour = C.ink) { h ->
                    actions.remind(item, if (h == 0) null else h, false)
                }
                TextLink(shared.words.remind.always, { actions.remind(item, item.reminder, true) })
            }
        }
        if (item.side.watched) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.clickable(role = Role.Button, onClick = note).padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Glyph(Ico.Doc, size = 16.dp, color = C.blue)
                    Text(if (item.side.note == null) shared.words.watch.noteAdd else "Edit note", style = T.label.copy(color = C.blue))
                }
                Box(Modifier.weight(1f))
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
                Text(text, style = T.small.copy(color = C.ink2), modifier = Modifier.fillMaxWidth().background(C.sun.copy(alpha = 0.18f), RoundedCornerShape(12.dp)).padding(10.dp))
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
    Dialog(onDismissRequest = close) {
        Column(
            Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(Shape.soft)).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(item.lot.title, style = T.title)
            TextField(
                value = text, onValueChange = { text = it.take(max) }, minLines = 4,
                placeholder = { Text(words.watch.notePlaceholder, style = T.body.copy(color = C.muted)) },
                textStyle = T.body, shape = RoundedCornerShape(Shape.field),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = C.panel, unfocusedContainerColor = C.panel,
                    focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
                ),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Your note" },
            )
            Text(words.watch.noteHint["idle"].orEmpty(), style = T.small)
            error?.let { Notice(it) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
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
private fun Searches(list: List<SavedSearch>, shared: Shared, nav: Nav, actions: WatchActions) {
    if (list.isEmpty()) Empty("No saved searches.", shared.words.watch.searchesEmpty)
    list.forEach { s ->
        Column {
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(
                    Modifier.weight(1f).clickable(role = Role.Button) { nav.go(Route.Results(s.queryString, s.label)) },
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(s.label, style = T.strong)
                    Text("Saved ${MemberWords.day(s.createdAt)}", style = T.small)
                }
                Box(
                    Modifier.size(44.dp).clickable(role = Role.Button) { actions.deleteSearch(s) }
                        .semantics { contentDescription = "Delete the saved search ${s.label}" },
                    contentAlignment = Alignment.Center,
                ) { Glyph(Ico.Close, size = 18.dp, color = C.muted) }
            }
            HorizontalDivider(color = C.line)
        }
    }
}

@Composable
private fun Sellers(list: List<FavouriteSeller>, shared: Shared, nav: Nav, actions: WatchActions) {
    Text(shared.words.remind.favouriteHint, style = T.small)
    if (list.isEmpty()) Empty("No favourite sellers.", shared.words.watch.sellersEmpty)
    list.forEach { s ->
        Column {
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(
                    Modifier.weight(1f).clickable(role = Role.Button) { nav.go(Route.Member(s.name)) },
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
 * Bidding from the watchlist without leaving it: a maximum (a step above their own when they're winning), then the same
 * confirm step as the listing's. The listing's own rules (place_bid) decide.
 */
@Composable
fun QuickBidDialog(item: WatchItem, shared: Shared, nav: Nav, close: () -> Unit, terms: () -> Unit, done: (BidAnswer, Double) -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val lot = item.lot
    val minNext = BuyLines.nextBid(lot.currentBid ?: 0.0, lot.bidCount, lot.startPrice ?: 0.0)
    // raising: they already have a maximum at or above the next bid
    val raising = (item.side.myMax ?: -1.0) >= minNext
    val floor = if (raising) maxOf(minNext, (item.side.myMax ?: 0.0) + 1) else minNext
    var amount by remember(item.id) { mutableStateOf(MemberWords.plain(floor)) }
    var confirming by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val typed = BidModel.digits(amount)

    if (confirming) {
        ConfirmBidDialog(lot.title, item.side.sellerType, typed, minNext, shared.words.buy, nav, busy = busy, place = {
            busy = true
            scope.launch {
                try {
                    done(member.api.bid(item.id, typed), typed)
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    if (x is ApiFailure && x.status == 409) {
                        terms()
                    } else {
                        error = member.words(x)
                        confirming = false
                    }
                } finally {
                    busy = false
                }
            }
        }, close = { confirming = false })
        return
    }
    SheetDialog(if (raising) "Raise your maximum" else "Your maximum bid", close) {
        Text(
            "Current bid ${Words.money(lot.currentBid ?: 0.0)}${if (raising) ", your max ${Words.money(item.side.myMax)}" else ""}. ${rememberCountdown(lot.endsAt)} left.",
            style = T.muted,
        )
        Text(lot.title, style = T.strong)
        MoneyField("Your maximum", amount, { amount = it }, hint = BuyLines.quickBidHint(floor, if (typed > 0) typed else minNext))
        error?.let { Notice(it) }
        PillButton(shared.words.buy.bid["placeBid"], {
            if (typed < floor) {
                error = BuyLines.bidMinimum(floor)
            } else {
                error = null
                confirming = true
            }
        }, Modifier.fillMaxWidth())
        PillButton("Cancel", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}
