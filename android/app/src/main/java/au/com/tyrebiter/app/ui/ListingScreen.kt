package au.com.tyrebiter.app.ui

import android.content.Intent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.BuildConfig
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

/** A listing: photos, what it is, the price and when it closes, the details, the seller, and similar listings. */
@Composable
fun ListingScreen(id: Long, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val model = viewModel(key = "lot:$id") { LoadModel { api.lot(id) } }
    val state by model.state.collectAsState()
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
            Load.Missing -> Empty("This listing isn't here.", "It may have been taken down. Have a look at what's live now.", Modifier.padding(Shape.gutter)) {
                PillButton("Back to Discover", nav.back)
            }
            Load.Failed -> CantReach(model::reload, Modifier.padding(Shape.gutter))
            is Load.Ready<Listing> -> ListingBody(s.value, shared, nav)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ListingBody(listing: Listing, shared: Shared, nav: Nav) {
    val lot = listing.bundle.lot
    val facts = listing.facts
    val photos = listing.bundle.photos.mapNotNull { it.url }
    val live = lot.status == "live"
    val pad = Modifier.padding(horizontal = Shape.gutter)

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        // photos, or the silhouette on its colour
        Box(pad.fillMaxWidth().aspectRatio(4f / 3f).background(backdrop(lot.backdrop), RoundedCornerShape(Shape.card)), contentAlignment = Alignment.BottomCenter) {
            if (photos.isEmpty()) {
                CarArt(lot.vehicleType ?: shared.category(lot.category)?.silhouette, Modifier.fillMaxWidth(0.8f).padding(bottom = 24.dp))
            } else {
                val pager = rememberPagerState { photos.size }
                HorizontalPager(pager, Modifier.fillMaxSize().clipCard()) { page ->
                    AsyncImage(photos[page], contentDescription = "Photo ${page + 1} of ${photos.size}", contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                }
                if (photos.size > 1) Tag("${pager.currentPage + 1} / ${photos.size}", Color.White, modifier = Modifier.align(Alignment.BottomEnd).padding(12.dp))
            }
        }

        Column(pad, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (lot.place.isNotEmpty()) Text(lot.place.uppercase(), style = T.eyebrow)
            Text(lot.title, style = T.d3, modifier = Modifier.semantics { heading() })
            if (!lot.subtitle.isNullOrBlank()) Text(lot.subtitle, style = T.body.copy(color = C.ink2))
        }

        // the price box
        Column(pad.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (live) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Glyph(Ico.Clock, size = 18.dp)
                    Text("Closes in ${rememberCountdown(lot.endsAt)}", style = T.strong)
                }
                Text(Words.closeLabel(lot.endsAt, shared.zone(lot.state)), style = T.small)
            } else {
                Text(if (lot.status == "sold") "This listing has closed: sold." else "This listing has closed.", style = T.strong)
            }
            HorizontalDivider(color = C.line)
            Text(lot.priceLabel, style = T.small)
            Text(Words.money(lot.shownPrice), style = T.d2.copy(fontSize = 34.sp))
            lot.reserveLabel?.let { Tag(it, if (it == "No reserve") C.lime else C.mint) }
            lot.buyNow?.let {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Buy Now", style = T.strong)
                    Text(Words.money(it), style = T.price)
                }
            }
            if (live) MemberButtons(lot.id, shared, nav)
        }

        // the details
        val rows = listOfNotNull(
            lot.year?.let { "Year" to it.toString() },
            lot.make?.let { "Make" to it },
            lot.model?.let { "Model" to it },
            Words.km(lot.odometer)?.let { "Kilometres" to it },
            facts.body?.let { "Body" to it },
            facts.engine?.let { "Engine" to it },
            lot.transmission?.let { "Transmission" to it },
            lot.fuel?.let { "Fuel" to it },
            shared.kindLabel(lot.category, lot.kind)?.let { "Kind" to it },
            facts.colour?.let { "Colour" to it },
        )
        if (rows.isNotEmpty()) Section("Details", pad) {
            rows.forEach { (k, v) -> FactRow(k, v) }
        }
        if (!facts.take.isNullOrBlank()) Section("Description", pad) { Text(facts.take, style = T.body) }

        val pickup = facts.pickup?.let { shared.words.pickup[it] }
        val pay = facts.payMethods.mapNotNull { shared.words.pay[it] }
        if (pickup != null || pay.isNotEmpty()) Section("Pick-up and payment", pad) {
            pickup?.let { FactRow("Pick-up", it) }
            if (pay.isNotEmpty()) FactRow("Payment", pay.joinToString(", "))
            if (!facts.payNote.isNullOrBlank()) Text(facts.payNote, style = T.small)
        }

        listing.bundle.seller?.let { seller ->
            Section("About the seller", pad) {
                Text(
                    if (seller.name != null) "Sold by ${seller.name} (${if (seller.business) "business" else "private seller"})"
                    else "Sold by ${if (seller.business) "a business seller" else "a private seller"}",
                    style = T.strong,
                )
                Text(Words.feedbackLine(seller.summary), style = T.muted)
                if (seller.idVerified) Text("ID verified", style = T.small)
                Words.sinceLine(seller.since).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
            }
        }

        if (listing.bundle.similar.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Similar listings", style = T.h, modifier = pad)
                LazyRow(contentPadding = PaddingValues(horizontal = Shape.gutter), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(listing.bundle.similar, key = { it.id }) { MiniCard(it, shared, { id -> nav.go(Route.Listing(id)) }) }
                }
            }
        }
    }
}

/**
 * Bidding (in the app with buying, next; on the website until then) and the watchlist: signing in first, then joining's
 * steps, for a member who hasn't finished them.
 */
@Composable
private fun MemberButtons(id: Long, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var watchError by remember { mutableStateOf<String?>(null) }
    val watching = id in member.watched
    val me = member.me
    if (member.signedIn && me != null) {
        val step = me.missing.firstOrNull()
        if (step != null) PillButton("Get authenticated to bid", { nav.go(Route.Join(step)) }, Modifier.fillMaxWidth())
        else PillButton("Bid on the website", { nav.web("/lot/$id") }, Modifier.fillMaxWidth())
    } else {
        PillButton("Sign in to bid", { nav.signIn(Route.Listing(id)) }, Modifier.fillMaxWidth())
    }
    PillButton(if (watching) "Watching" else "Add to Watchlist", {
        if (!member.signedIn) nav.signIn(Route.Listing(id)) else scope.launch { watchError = member.toggleWatch(id) }
    }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = if (watching) Ico.HeartOn else Ico.Heart)
    watchError?.let { Notice(it) }
    if (!member.signedIn) Text(shared.words.authFree, style = T.small)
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
        Text(value, style = T.strong.copy(fontSize = 15.sp))
    }
}

private fun Modifier.clipCard(): Modifier = this.then(Modifier.clip(RoundedCornerShape(Shape.card)))
