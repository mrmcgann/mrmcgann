package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.BuildConfig
import au.com.tyrebiter.app.data.AdLines
import au.com.tyrebiter.app.data.AlertPress
import au.com.tyrebiter.app.data.AlertStep
import au.com.tyrebiter.app.data.BackgroundWords
import au.com.tyrebiter.app.data.Bidding
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.FavouriteState
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.LotMe
import au.com.tyrebiter.app.data.PriceWays
import au.com.tyrebiter.app.data.SellerCard
import au.com.tyrebiter.app.data.SellerStore
import au.com.tyrebiter.app.data.ServiceTile
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

/**
 * A listing: photos, what it is, bidding (the price and time left, kept current), the details, getting it and paying for
 * it, the seller, questions, and similar listings.
 */
/** The listings looked at since the app opened: each counted once (the website counts one a visitor a day). */
private object ViewedListings {
    private val ids = mutableSetOf<Long>()
    fun first(id: Long): Boolean = synchronized(ids) { ids.add(id) }
}

@Composable
fun ListingScreen(
    id: Long, api: TyrebiterApi, shared: Shared, nav: Nav,
    /** What an alert's button asked for (migration 174): its next bid ready to check, or an offer's answer asked. */
    step: AlertStep? = null,
) {
    val model = viewModel(key = "lot:$id") { LoadModel { api.lot(id) } }
    LaunchedEffect(id) { if (ViewedListings.first(id)) api.countView(id) }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    val context = LocalContext.current
    val share = {
        val link = "${BuildConfig.SITE_URL}/lot/$id"
        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link), null))
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("", nav) {
            Box(Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = "Share", onClick = share).semantics { contentDescription = "Share" }, contentAlignment = Alignment.Center) {
                Glyph(Ico.Share)
            }
        }
        when (val s = state) {
            Load.Loading -> Loading()
            Load.Missing -> Empty("This listing isn't here.", "It may have been taken down. Have a look at what's live now.", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) {
                PillButton("Back to Discover", nav.back)
            }
            Load.Failed -> CantReach(model::reload, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            is Load.Ready<Listing> -> LiveListing(s.value, api, shared, nav, step, model::reload)
        }
    }
}

/** The listing as it is now, while it's looked at: each bid as it's made, the member's own side of it, and the page read again when it closes or changes. */
@Composable
private fun LiveListing(listing: Listing, api: TyrebiterApi, shared: Shared, nav: Nav, step: AlertStep?, reload: () -> Unit) {
    val member = LocalMember.current
    val now = LocalNow.current
    val prices = LocalPrices.current
    val seen = LocalLifecycleOwner.current
    // asked once: not again when they're back on this listing, or in the app
    var asked by rememberSaveable { mutableStateOf(false) }
    val bid = remember(listing.bundle.lot.id) { BidModel(api, listing, step?.press.takeUnless { asked }, now) }
    LaunchedEffect(listing) { bid.seed(listing) }
    // each bid as it's made, while it's looked at (nobody bids on an asking price: migration 64)
    LaunchedEffect(bid, seen) {
        if (listing.bundle.lot.isAsking) return@LaunchedEffect
        val buy = shared.words.buy
        val words = Bidding(buy.bidding)
        seen.repeatOnLifecycle(Lifecycle.State.STARTED) {
            bid.run(prices) { bid.box.live.let { BuyLines.bidSaid(buy.bid["current"], it.currentBid, it.bidCount, words.tag(bid.side)) } }
        }
    }
    LaunchedEffect(bid, member.state) {
        bid.loadMe(member.signedIn)
        if (member.state != MemberSession.State.Unknown) {
            asked = true
            bid.ask()
        }
    }
    // it closed, sold or changed state: the listing read again, and their side of it (what they've bought)
    var status by remember(bid) { mutableStateOf(bid.box.live.status) }
    LaunchedEffect(bid.box.live.status) {
        if (bid.box.live.status != status) {
            status = bid.box.live.status
            reload()
            bid.loadMe(member.signedIn)
        }
    }
    ListingBody(listing, bid, shared, nav, reload = reload)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ListingBody(
    listing: Listing, bid: BidModel, shared: Shared, nav: Nav, scroll: ScrollState = rememberScrollState(), enquiry: String = "general",
    /** It's sold, or something about it changed: the listing read again. */
    reload: () -> Unit = {},
) {
    val member = LocalMember.current
    val lot = listing.bundle.lot
    val facts = listing.facts
    val buy = shared.words.buy
    val photos = listing.bundle.photos.mapNotNull { it.url }
    val open = lot.status in listOf("live", "scheduled", "referred", "offers")
    // its background check (migration 157). Recorded as stolen while it's still for sale: nobody bids on it, buys it or
    // reaches its seller
    val check = listing.bundle.background
    val stolen = open && check?.isStolen == true
    // where the check is down the page, for the short line of it by the price
    val checkAt = remember(lot.id) { FloatArray(1) }
    val down = rememberCoroutineScope()
    val air = with(LocalDensity.current) { 12.dp.toPx() }
    // an offer's answer, asked for from its alert (migration 174): down to where it's asked (a seller's Fixed Price Offer once
    // it's closed, a counter-offer while it's open), unless it's beside the photos already
    val offerAt = remember(lot.id) { FloatArray(1) }
    val beside = LocalAppWindow.current.paired
    LaunchedEffect(bid.asked) {
        val step = bid.asked
        if (step != null && step != AlertPress.Bid && !beside) down.launch { scroll.animateScrollTo((offerAt[0] - air).toInt().coerceAtLeast(0)) }
    }
    // a business's service tile asking about it (migration 107), for the asking box: on an asking price that's live, to a
    // member who isn't its seller (its trade-in form for trade-ins, when it takes them); nothing to press anywhere else
    var ask by remember(lot.id) { mutableStateOf<AskRequest?>(null) }
    val canAsk = lot.isAsking && lot.status == "live" && !stolen && bid.me?.isSeller != true
    // its business's special offer and finance offer (migration 163), which can be asked about the same way
    val offers = listing.bundle.offers?.takeIf { open && !stolen }
    val askService: ((ServiceTile) -> Unit)? = if (canAsk) {
        { t -> ask = AskRequest(if (t.key == "trade_ins") "trade_in" else if (t.key == "finance" && offers?.finance != null) "finance" else "general", shared.words.stores.services.askText(t.about)) }
    } else {
        null
    }

    // the parts, in a phone's order: in a wide window the second is down the right (TwoColumns)
    val pictures = @Composable {
        val pad = Modifier.padding(horizontal = Shape.gutter)
        val window = LocalAppWindow.current
        // photos, or the silhouette on its colour: the shape of a photo, but never so tall that it's all there is to see
        Box(
            pad.fillMaxWidth().photoBox(window.height * 0.72f).background(backdrop(lot.backdrop), RoundedCornerShape(Shape.card)),
            contentAlignment = Alignment.BottomCenter,
        ) {
            // its 360° spin second, pushing the second photo to third, as the reference site places it (migration 88), and its YouTube
            // video after it (migration 124)
            val spin = listing.bundle.spin
            val video = listing.video
            val extras = listOfNotNull(spin?.let { "spin" }, video?.let { "video" })
            val pages = photos.size + extras.size
            if (pages == 0) {
                CarArt(lot.vehicleType ?: shared.category(lot.category)?.silhouette, (if (window.side) Modifier.fillMaxWidth(0.56f).aspectRatio(ART) else Modifier.fillMaxWidth(0.8f)).padding(bottom = 24.dp))
            } else {
                val pager = rememberPagerState { pages }
                // a photo opened over everything, by its number (its spin and its video open their own way)
                var full by rememberSaveable(lot.id) { mutableStateOf<Int?>(null) }
                HorizontalPager(pager, Modifier.fillMaxSize().clipCard()) { page ->
                    val first = if (photos.isEmpty()) 0 else 1
                    val extra = extras.getOrNull(page - first)?.takeIf { page >= first }
                    when {
                        extra == "spin" && spin != null -> SpinPage(spin, lot.title, shared)
                        extra == "video" && video != null -> VideoPage(video, lot.title, shared)
                        else -> {
                            val n = if (page > first) page - extras.size else page
                            AsyncImage(
                                photos[n], contentDescription = "Photo ${n + 1} of ${photos.size}", contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize().clickable(role = Role.Button, onClickLabel = "See it full screen") { full = n },
                            )
                        }
                    }
                }
                if (pages > 1) Tag("${pager.currentPage + 1} / $pages", C.card, modifier = Modifier.align(Alignment.BottomEnd).padding(12.dp))
                val turn = rememberCoroutineScope()
                // a mouse can't swipe
                if (window.side && pager.currentPage > 0) {
                    ArrowButton("Previous photo", back = true, Modifier.align(Alignment.CenterStart).padding(start = 12.dp)) { turn.launch { pager.animateScrollToPage(pager.currentPage - 1) } }
                }
                if (window.side && pager.currentPage < pages - 1) {
                    ArrowButton("Next photo", back = false, Modifier.align(Alignment.CenterEnd).padding(end = 12.dp)) { turn.launch { pager.animateScrollToPage(pager.currentPage + 1) } }
                }
                // back from full screen, the listing's on the photo they were looking at
                full?.let { n ->
                    PhotoViewer(photos, n, close = { full = null }) { to -> turn.launch { pager.scrollToPage(if (to == 0) 0 else to + extras.size) } }
                }
            }
        }
    }

    // what it is, what it costs, and what to do about it
    val price = @Composable {
        val pad = Modifier.padding(horizontal = Shape.gutter)
        Column(pad, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            // the reference site's line above a listing: "Seller located in Dandenong, VIC · 40 views"
            Text(BuyLines.locatedLine(lot.place, facts.views, buy.lot), style = T.small)
            BuyLines.watchedLine(listing.bundle.watchers, lot.id in member.watched, buy.lot).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
            Text(lot.title, style = T.d3, modifier = Modifier.semantics { heading() })
            if (!lot.subtitle.isNullOrBlank()) Text(lot.subtitle, style = T.body.copy(color = C.ink2))
            // ticked to compare (parts aren't compared)
            if (shared.category(lot.category)?.parts != true) CompareTick(lot.id, lot.title, shared, Modifier.padding(top = 6.dp))
        }

        // a seller's Fixed Price Offer for the member, or asking for one, once it's closed (migration 131)
        val here = pad.onPlaced { offerAt[0] = it.positionInParent().y }
        if (!lot.isAsking) FixedOfferBox(listing, bid, shared, nav, if (open) pad else here)
        // what its background check says, where they're about to bid or buy (the check itself is further down)
        if (open && !stolen && check?.state == "done") BackgroundLine(check, shared, pad) { down.launch { scroll.animateScrollTo((checkAt[0] - air).toInt().coerceAtLeast(0)) } }
        if (stolen) {
            StolenBox(shared.words.background["stolenHelp"], shared, pad)
        } else if (lot.isAsking) {
            // an asking price (migration 64): contacted, not bid on
            AskingBox(listing, bid.me, shared, nav, pad, enquiry, ask)
        } else if (lot.isBuyOnly) {
            // Buy Now only (migration 89): bought at its price, as many as are left
            BuyBox(listing, bid, shared, nav, pad)
        } else {
            BidPanel(listing, bid, shared, nav, pad)
        }
        // something extra from its business for whoever buys it while it's on (migration 163), under its price
        offers?.special?.let { SpecialOfferBox(it, pad, if (canAsk) { said -> ask = AskRequest("general", said) } else null) }
        // making an offer on a private seller's listing that takes them, and where theirs is up to (migration 150)
        if (!stolen && bid.me?.isSeller != true) OfferBox(listing, bid, shared, nav, if (open) here else pad, reload)
        if (!lot.isAsking && !lot.isBuyOnly) BidHistory(bid.history, shared, pad)
        // live chat with the business on its live listing (migration 137), while it has it on
        if (lot.status == "live" && !stolen) ChatCard(listing, shared, nav, pad)
        // finance and insurance while it's for sale (parts aren't financed)
        if (open && !stolen && shared.category(lot.category)?.parts != true) FinanceBox(listing, shared.words.finance, nav, pad, if (canAsk) { { ask = AskRequest("finance", "") } } else null)
    }

    val about = @Composable {
        val pad = Modifier.padding(horizontal = Shape.gutter)
        // its background check, above its details, as the reference site shows one (migration 157)
        if (check != null) Section(shared.words.background["title"], pad.onPlaced { checkAt[0] = it.positionInParent().y }.testTag("background")) {
            // recorded as stolen: what that means is said where they'd bid or buy
            BackgroundCheck(check, shared, nav, notes = if (stolen) mapOf("stolen" to "") else emptyMap())
            // then booking an inspection and buying its history report (migration 160), as the reference site has them
            if (open && !stolen) BeforeYouBuyRows(listing, shared, nav, Modifier.padding(top = 6.dp))
        } else if (open && (listing.bundle.inspect || listing.bundle.report != null)) {
            Section(shared.words.beforeYouBuy.rows["title"], pad) { BeforeYouBuyRows(listing, shared, nav) }
        }
        // the details
        // parts and gear by their condition and type, then what they suit, or their own brand, model and size (migration 155)
        val rows = shared.category(lot.category)?.takeIf { it.parts }?.let { Words.partFacts(lot, facts.variant, it) } ?: listOfNotNull(
            lot.year?.let { "Year" to it.toString() },
            lot.make?.let { "Make" to it },
            lot.model?.let { "Model" to it },
            // new, a demonstrator or used (migration 168), once its seller has said
            shared.words.condition.word(lot.condition)?.let { shared.words.condition.label to it },
            Words.km(lot.odometer)?.let { "Kilometres" to it },
            facts.body?.let { "Body" to it },
            facts.engine?.let { "Engine" to it },
            lot.transmission?.let { "Transmission" to it },
            lot.fuel?.let { "Fuel" to it },
            shared.kindLabel(lot.category, lot.kind)?.let { "Kind" to it },
            facts.colour?.let { "Colour" to it },
            BackgroundWords.registrationLine(lot.registration, facts.regoState, facts.regoExpiry)?.let { "Registration" to it },
            facts.regoPlate?.takeIf { it.isNotEmpty() && lot.registration == "registered" }?.let { "Number plate" to it },
            facts.vin?.takeIf { it.isNotEmpty() }?.let { "VIN" to it },
        )
        if (rows.isNotEmpty()) Section(buy.lot["details"], pad) {
            // one under the other, or in columns where they'd be too far from their names
            CardGrid(min = 260.dp, gap = 40.dp, rows = 8.dp) { rows.forEach { (k, v) -> FactRow(k, v) } }
        }
        // a car's safety stars and what it uses (migration 158)
        shared.words.carRatings.view(listing.bundle.ratings)?.let { Section(it.title, pad.testTag("ratings")) { CarRatingsBox(it, shared, nav) } }
        if (!facts.take.isNullOrBlank()) Section(buy.lot["description"], pad.widthIn(max = Spread.Page.max)) {
            Text(facts.take, style = T.body)
            // its business's standard text at the end of every listing's description (migration 86)
            listing.bundle.seller?.store?.standardText?.takeIf { it.isNotBlank() }?.let {
                HorizontalDivider(Modifier.padding(vertical = 4.dp), color = C.line)
                Text(it, style = T.body)
            }
        }

        // how it gets to the buyer (and, unregistered, that it can't be driven home)
        Section(buy.lot["shipping"], pad) {
            Bullets(
                BuyLines.deliveryLines(
                    listing.trade.pickup, listing.trade.shipping, listing.trade.shipArrange, lot.suburb, lot.state,
                    listing.trade.shipFree, listing.trade.shipPer, lot.method, lot.quantity.toDouble(), listing.trade.shipCombine,
                        listing.trade.shipHandling, listing.trade.shipCutoff, listing.trade.shipTimes.orEmpty(), shared.zone(lot.state).name,
                ),
            )
            if (shared.category(lot.category)?.parts != true && lot.registration == "unregistered") Text(buy.lot["unregistered"], style = T.small)
        }
        // how the buyer pays the seller, no buyer fees, and their rights for this kind of seller
        Section(buy.lot["payment"], pad) {
            Text(buy.lot["accepts"], style = T.strong)
            Bullets(BuyLines.paymentLines(listing.trade.payMethods, listing.trade.payNote, shared.words.pay))
            val fees = buy.lot[if (lot.isAsking) "noFeesAsking" else if (lot.isBuyOnly) "noFeesBuy" else "noFees"]
            Text("$fees ${PriceWays.gst(listing.trade.gstStatus, lot.priceType, buy)}".trim(), style = T.muted)
            Text(linked(listOf(buy.rightsFor(listing.trade.sellerType) + " ", "Your rights ›")) { nav.open("/terms#m-rights") }, style = T.small)
        }

        listing.bundle.seller?.let { seller -> SellerBox(seller, lot, bid.me, shared, nav, pad, askService) }

        Section(buy.lot["questions"], pad) {
            if (listing.bundle.questions.isEmpty()) Text(buy.question[if (lot.isAsking) "noneAsking" else "none"], style = T.muted)
            listing.bundle.questions.forEach { q ->
                Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(q.question, style = T.strong)
                    Text(q.answer.orEmpty(), style = T.body.copy(color = C.ink2))
                }
                HorizontalDivider(color = C.line)
            }
            QuestionBox(lot.id, open, bid.me?.questions.orEmpty(), shared, nav) {
                bid.loadMe(member.signedIn)
            }
        }

        // the listing spot (migration 121), under the questions and well away from bidding, as the website has it; never on
        // a dealer's branded listing, which shows the dealer's own
        if (listing.bundle.seller?.store?.branded != true) {
            LoadAds()
            AdSpot("lot", shared, nav, pad, AdLines.listingContext(lot.category, lot.state, lot.currentBid, lot.startPrice))
        }

        if (lot.isAsking && !stolen) {
            AskingSafe(lot.id, shared, nav, pad)
        } else {
            Filled(C.panel, pad.fillMaxWidth(), gap = 6.dp) {
                if (!stolen) Text(buy.safe, style = T.small)
                TextLink(buy.lot["safe"], { nav.go(Route.Help("h-scams")) })
                ReportButton(lot.id, shared, nav)
            }
        }

        // more of a business's listings (migration 85), as the reference site's dealer's other listings
        val store = listing.bundle.seller?.store
        if (store != null && listing.bundle.more.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(BuyLines.moreFromLine(store.name, buy.lot), style = T.h, modifier = pad.semantics { heading() })
                Shelf(listing.bundle.more, { it.id }) { MiniCard(it, shared, { id -> nav.go(Route.Listing(id)) }) }
                TextLink(if (store.listings > 0) BuyLines.seeAllLine(store.listings.toDouble(), buy.lot) else buy.lot["sellerOther"], { nav.go(Route.Store(store.slug)) }, pad)
            }
        }
        if (listing.bundle.similar.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(buy.lot["similar"], style = T.h, modifier = pad)
                Shelf(listing.bundle.similar, { it.id }) { MiniCard(it, shared, { id -> nav.go(Route.Listing(id)) }) }
            }
        }
    }

    TwoColumns(scroll, pictures, price, about)
}

/** About the seller: their store (its page), or their member name (their page), feedback and favourite; a dealer's
 *  branded listing (migration 85) has the reference site's "about the dealer" section instead of the store's band; and where
 *  the business is on our own map (migration 166), once it's put its pin there. */
@Composable
private fun SellerBox(seller: SellerCard, lot: CardLot, me: LotMe?, shared: Shared, nav: Nav, modifier: Modifier, onAsk: ((ServiceTile) -> Unit)?) {
    val buy = shared.words.buy
    Section(buy.lot[if (seller.store?.branded == true) "dealer" else "seller"], modifier) {
        val store = seller.store
        if (store != null && store.branded) {
            DealerBox(store, Words.feedbackLine(seller.summary), shared, nav, onAsk)
        } else if (store != null) {
            val ink = storeInk(store.colour)
            Filled(
                storeFill(store.colour),
                Modifier.fillMaxWidth().nightEdge(RoundedCornerShape(22.dp)).clip(RoundedCornerShape(22.dp))
                    .clickable(role = Role.Button) { nav.go(Route.Store(store.slug)) },
                round = 22.dp, gap = 4.dp,
            ) {
                Text("Sold by ${store.name}", style = T.strong.copy(color = ink))
                Text(Words.feedbackLine(seller.summary), style = T.muted.copy(color = ink))
                store.licence?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small.copy(color = ink)) }
                Text(buy.lot["sellerOther"], style = T.strong.copy(color = ink))
            }
        } else {
            val name = seller.name
            if (name != null) {
                Text(
                    buildAnnotatedString {
                        append("Sold by ")
                        withLink(LinkAnnotation.Clickable("member", TextLinkStyles(SpanStyle(color = C.blue, fontWeight = FontWeight.ExtraBold))) { nav.go(Route.Member(name)) }) { append(name) }
                        withStyle(SpanStyle(color = C.muted)) { append(" (${if (seller.business) "business" else "private seller"})") }
                    },
                    style = T.strong,
                )
            } else {
                Text("Sold by ${if (seller.business) "a business seller" else "a private seller"}", style = T.strong)
            }
            Text(Words.feedbackLine(seller.summary), style = T.muted)
            if (seller.idVerified) Text("ID verified", style = T.small)
            Words.sinceLine(seller.since).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
            name?.let { TextLink(buy.lot["sellerOther"], { nav.go(Route.Member(it)) }) }
        }
        // where the business is on our own map (migration 166), with directions; and that this one's kept somewhere else, when it is
        if (store != null) store.map?.let { map ->
            StoreMapBox(map, store.name, store.pin?.address.orEmpty(), shared.words.map, elsewhere = shared.words.map.elsewhere(lot.suburb, lot.state, store.pin))
        }
        seller.name?.let { name ->
            // the member's own side of the listing says whether they've saved this seller, and whether it's them
            FavouriteSellerButton(name, me?.let { FavouriteState(it.favouriteSeller, it.isSeller) }, shared, nav, hint = true)
        }
    }
}

/**
 * the reference site's "about the dealer" section on a dealer's listing (migration 85): with an Enhanced, Premium or Ultimate dealer
 * package, its store's banner, logo, name and tagline, its words, where it is, its hours today on its own clock, its
 * licence and feedback, its dealer services (migration 107; "Ask about …" fills in the asking box's email where there's
 * one), and links to its store and its own website. Its phone stays in the asking box (calls counted).
 */
@Composable
private fun DealerBox(store: SellerStore, summary: String, shared: Shared, nav: Nav, onAsk: ((ServiceTile) -> Unit)?) {
    val lot = shared.words.buy.lot
    val context = LocalContext.current
    val fill = storeFill(store.colour)
    val ink = storeInk(store.colour)
    val today = BuyLines.todayLine(store.hours, shared.zone(store.state), LocalNow.current(), lot)
    val shape = RoundedCornerShape(22.dp)
    Column(Modifier.fillMaxWidth().clip(shape).border(1.dp, C.line, shape).background(C.bg)) {
        store.bannerUrl?.let { AsyncImage(it, null, Modifier.fillMaxWidth().height(64.dp).background(fill), contentScale = ContentScale.Crop) }
        Row(Modifier.fillMaxWidth().background(fill).padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            store.logoUrl?.let { AsyncImage(it, "${store.name} logo", Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)).background(Color.White), contentScale = ContentScale.Crop) }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(store.name, style = T.strong.copy(color = ink))
                store.tagline?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small.copy(color = ink)) }
            }
        }
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            store.about?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.body) }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOfNotNull(store.place.takeIf { it.isNotEmpty() }, today.takeIf { it.isNotEmpty() }, store.licence?.takeIf { it.isNotEmpty() }, summary)
                    .forEach { Text(it, style = T.muted.copy(color = C.ink2)) }
            }
            // its dealer services (migration 107): the reference site's Dealer Services
            val services = shared.words.stores.services
            val tiles = services.tiles(store.services)
            if (tiles.isNotEmpty()) Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(services.title, style = T.strong)
                DealerServices(tiles, services, onAsk = onAsk)
            }
            TextLink(lot["dealerOther"], { nav.go(Route.Store(store.slug)) })
            store.website?.takeIf { it.startsWith("https://") }?.let { site -> TextLink(lot["website"], { Browser.open(context, site) }) }
        }
    }
}

@Composable
private fun Section(title: String, modifier: Modifier, content: @Composable () -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = T.h, modifier = Modifier.semantics { heading() })
        content()
    }
}

@Composable
private fun FactRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = T.muted, modifier = Modifier.padding(end = 12.dp))
        Text(value, style = T.strong.copy(fontSize = 15.sp, textAlign = TextAlign.End))
    }
}

private fun Modifier.clipCard(): Modifier = this.then(Modifier.clip(RoundedCornerShape(Shape.card)))

/** The shape of a photo (4 by 3) as wide as it's given, but no taller than [most]. */
private fun Modifier.photoBox(most: Dp): Modifier = layout { box, room ->
    val tall = minOf(room.maxWidth * 3 / 4, most.roundToPx())
    val drawn = box.measure(Constraints.fixed(room.maxWidth, tall))
    layout(drawn.width, drawn.height) { drawn.place(0, 0) }
}
