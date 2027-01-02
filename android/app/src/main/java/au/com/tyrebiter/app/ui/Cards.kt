package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.CardStore
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.askingView
import coil3.compose.AsyncImage

/** The listing's photo, or its silhouette on its backdrop colour while it has none. */
@Composable
fun Stage(lot: CardLot, shared: Shared, modifier: Modifier = Modifier, artWidth: Float = 0.78f) {
    Box(modifier.background(backdrop(lot.backdrop)), contentAlignment = Alignment.BottomCenter) {
        if (lot.coverUrl != null) {
            AsyncImage(model = lot.coverUrl, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            val side = LocalAppWindow.current.side
            CarArt(lot.vehicleType ?: shared.category(lot.category)?.silhouette, Modifier.fillMaxWidth(artWidth).padding(bottom = 14.dp).then(if (side) Modifier.aspectRatio(ART) else Modifier))
        }
    }
}

/**
 * A listing in a list: photo with the time left, then where, what, and the price (the website's market card), then the
 * business's logo and name while its store is on show (`brand`: not where every card is the same seller's). `mark` is one
 * in the words of the screen it's on: "New listing" in a saved search's results (migration 153).
 */
@Composable
fun LotCard(shown: CardLot, shared: Shared, onOpen: (Long) -> Unit, modifier: Modifier = Modifier, compact: Boolean = false, brand: Boolean = true, mark: String? = null) {
    // one that's closing within the hour changes as people bid on it
    val lot = asItIsNow(shown)
    val live = lot.status == "live"
    val featured = live && lot.featured
    val highlighted = live && lot.highlighted
    // an asking price in full; plus GST with the full price under it, drawn the same; or on application (migration 164)
    val ask = if (lot.isAsking) lot.askingView(shared.words.buy) else null
    // or just "Sold" for one an offer sold (migration 150)
    val price = ask?.price ?: lot.priceText(shared.words.buy)
    // "Asking price, or near offer" (migration 64), else the bidding's own label
    val asking = shared.words.buy.asking
    val label = if (lot.isAsking) (if (lot.nearOffer) "${asking["label"]}, ${asking["nearOffer"]}" else asking["label"]) else lot.priceLabel
    // a store's sale (migration 67): how much off on the photo, the price it was under the price
    val sale = lot.sale(LocalNow.current())
    // a car part or stereo (the Refine's Shipping categories): its shipping for where the buyer's delivering to
    val part = lot.category in shared.words.search.shipFilter
    val ship = if (part) ShipLines.cardShipping(lot, LocalDeliverTo.current?.state(LocalMember.current)) else null
    val store = if (brand) lot.store else null
    // where it is, and on a search near a place how far away (migration 123): "Highfields QLD · 12 km away"
    val away = shared.words.search.near.distance(lot.distance)
    val place = if (away.isEmpty()) lot.place else "${lot.place} · $away"
    Column(
        modifier
            .then(if (highlighted) Modifier.background(C.sunFaint, RoundedCornerShape(Shape.card)).padding(8.dp) else Modifier)
            .clickable(role = Role.Button) { onOpen(lot.id) }
            .semantics(mergeDescendants = true) {
                contentDescription = "${lot.title}, " + (if (ask?.onApplication == true) price.lowercase() else "${label.lowercase()}${if (lot.soldByOffer) "" else " $price"}") +
                    (ask?.full?.let { ", $it ${shared.words.buy.priceWays["includingLabel"].replaceFirstChar(Char::lowercase)}" } ?: "") + (sale?.let { ", ${it.was.lowercase()}" } ?: "") +
                    (lot.buyNow?.let { ", Buy Now ${Words.money(it)}" } ?: "") +
                    (ship?.let { ", ${it.line.lowercase()}" + (it.eta?.let { e -> ", ${e.lowercase()}" } ?: "") }
                        ?: if (lot.shipFree && !part) ", ${shared.words.buy.ship["freeTag"].lowercase()}" else "") +
                    (store?.let { ", ${it.name}" } ?: "") + (mark?.let { ", ${it.lowercase()}" } ?: "")
            },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box {
            Stage(lot, shared, Modifier.fillMaxWidth().then(if (LocalAppWindow.current.side) Modifier.aspectRatio(1.5f) else Modifier.height(if (compact) 170.dp else 220.dp)).clip(RoundedCornerShape(Shape.card)))
            if (live) TimeChip(lot, Modifier.align(Alignment.TopStart).padding(12.dp))
            mark?.let { Tag(it, C.blueFill, Modifier.align(Alignment.TopEnd).padding(12.dp)) }
            FlowRow(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (featured) Tag(shared.words.featured, C.ink)
                    // the 360° tag (migration 88)
                    if (lot.spin) Tag(shared.words.spin("tag"), C.ink)
                }
                lot.reserveLabel?.let { Tag(it, if (it == "No reserve") C.lime else C.mint) }
                sale?.let { Tag(it.off ?: shared.words.buy.onSale, C.sun) }
            }
        }
        Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            if (lot.place.isNotEmpty()) Text(place.uppercase(), style = T.eyebrow)
            Text(lot.title, style = T.title.copy(fontSize = if (compact) 17.sp else 19.sp, lineHeight = if (compact) 21.sp else 23.sp), maxLines = lines(2), overflow = TextOverflow.Ellipsis)
            if (live && lot.cardSubtitle && !lot.subtitle.isNullOrBlank()) {
                Text(lot.subtitle, style = T.body.copy(fontSize = 15.sp, color = C.ink2), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
            }
            Words.cardSpec(lot, shared)?.let { Text(it, style = T.small, maxLines = lines(1), overflow = TextOverflow.Ellipsis) }
            PriceRow(if (ask?.onApplication == true) "" else label, price)
            ask?.full?.let { PriceRow(shared.words.buy.priceWays["includingLabel"], it) }
            sale?.let { Text(it.was, style = T.small, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.End) }
            lot.buyNow?.let { PriceRow("Buy Now", Words.money(it)) }
            // a part's shipping to where the buyer is, and when it's expected (migration 94: the reference site's "$9.99 shipping
            // nationwide", "Expected delivery in 3-5 business days"); other kinds keep "Free shipping" (migration 90)
            if (part) {
                ship?.let {
                    Text(it.line, style = T.label)
                    it.eta?.let { eta -> Text(eta, style = T.small) }
                }
            } else if (lot.shipFree) {
                shared.words.buy.ship["freeTag"].takeIf { it.isNotEmpty() }?.let { Text(it, style = T.label) }
            }
            // its business's store: its logo and name under the listing, as the reference site's dealer logo appears under a
            // dealer's vehicles on its search cards
            store?.let { StoreTag(it) }
        }
    }
}

/** A business's logo and name under its listing on a card (`CardLot.store`); the card's own description names it. */
@Composable
fun StoreTag(store: CardStore) {
    Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        store.logoUrl?.let {
            AsyncImage(
                model = it, contentDescription = null, contentScale = ContentScale.Fit,
                modifier = Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(Color.White).border(1.dp, C.line, RoundedCornerShape(8.dp)),
            )
        }
        Text(store.name, style = T.label, maxLines = lines(1), overflow = TextOverflow.Ellipsis)
    }
}

/** A price at the right of its label, or under it where there isn't room for both; one with no label is where it would be. */
@Composable
private fun PriceRow(label: String, value: String) {
    if (label.isEmpty()) {
        Text(value, style = T.price)
        return
    }
    Layout({ Text(label, style = T.small); Text(value, style = T.price) }, Modifier.fillMaxWidth()) { (name, price), room ->
        val loose = room.copy(minWidth = 0, minHeight = 0)
        val a = name.measure(loose)
        val b = price.measure(loose)
        val beside = a.width + 10.dp.roundToPx() + b.width <= room.maxWidth
        val height = if (beside) maxOf(a.height, b.height) else a.height + b.height
        layout(room.maxWidth, height) {
            val middle = Alignment.CenterVertically
            a.placeRelative(0, if (beside) middle.align(a.height, height) else 0)
            b.placeRelative(room.maxWidth - b.width, if (beside) middle.align(b.height, height) else a.height)
        }
    }
}

/** The time left on a white chip, urgent orange in the last hour; an asking price (migration 64) says when it was listed. */
@Composable
fun TimeChip(lot: CardLot, modifier: Modifier = Modifier) {
    val now = LocalNow.current
    if (lot.isAsking) {
        Text(
            BuyLines.listedAgo(lot.startsAt, now()), style = T.label.copy(fontSize = 12.sp, lineHeight = 15.sp, color = C.ink),
            modifier = modifier.background(C.card, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp),
        )
        return
    }
    val left = rememberCountdown(lot.endsAt)
    val urgent = Words.instant(lot.endsAt)?.let { java.time.Duration.between(now(), it).toMinutes() < 60 } ?: false
    Row(
        modifier.background(C.card, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Glyph(Ico.Clock, size = 14.dp, color = if (urgent) C.urgent else C.ink)
        Text(left, style = T.label.copy(fontSize = 12.sp, lineHeight = 15.sp, color = if (urgent) C.urgent else C.ink))
    }
}

/** A small card for the rows on Discover (featured, just listed, similar). */
@Composable
fun MiniCard(shown: CardLot, shared: Shared, onOpen: (Long) -> Unit, featured: Boolean = false) {
    val lot = asItIsNow(shown)
    val bid = lot.bidCount > 0 && !lot.isAsking
    val buyNowOnly = lot.buyNowPrice != null && !bid && !lot.isAsking
    val askingLabel = shared.words.buy.asking["label"]
    // one figure: the full price, or that it's on application (migration 164)
    val price = if (buyNowOnly) Words.money(lot.buyNowPrice) else lot.priceText(shared.words.buy)
    val onApplication = lot.isAsking && lot.askingView(shared.words.buy).onApplication
    Column(
        Modifier.width(shelfCard(220.dp)).clickable(role = Role.Button) { onOpen(lot.id) }
            .semantics(mergeDescendants = true) {
                contentDescription = if (lot.soldByOffer) "${lot.title}, ${lot.priceLabel.lowercase()}"
                else if (onApplication) "${lot.title}, ${price.lowercase()}"
                else "${lot.title}, ${if (lot.isAsking) askingLabel.lowercase() else if (bid) "current bid" else "starting price"} ${Words.money(lot.shownPrice)}"
            },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(Modifier.padding(bottom = 6.dp)) {
            Stage(lot, shared, Modifier.fillMaxWidth().height(148.dp).clip(RoundedCornerShape(22.dp)), artWidth = 0.8f)
            if (featured) Tag(shared.words.featured, C.ink, Modifier.padding(10.dp))
            if (lot.spin) Tag(shared.words.spin("tag"), C.ink, Modifier.align(Alignment.BottomStart).padding(10.dp))
        }
        Text(lot.title, style = T.strong.copy(fontSize = 15.sp, lineHeight = 19.sp), maxLines = lines(2), overflow = TextOverflow.Ellipsis)
        Text(price, style = T.price)
        val what = if (lot.isAsking) askingLabel else if (buyNowOnly) "Buy Now" else if (lot.soldByOffer) lot.priceLabel else if (bid) "${lot.bidCount} bid${if (lot.bidCount == 1) "" else "s"}" else "Starting price"
        Text((if (onApplication) "" else "$what · ") + (lot.suburb ?: lot.state ?: ""), style = T.small, maxLines = lines(1), overflow = TextOverflow.Ellipsis)
    }
}

/**
 * A category on Discover: its colour, its silhouette, what's live in it; as [wide] as its share of the page where all of them
 * fit. [fills], in List an item's own list, it's as wide as its column, with its whole name (on two lines when it needs them)
 * and no count.
 */
@Composable
fun CategoryTile(label: String, backdropKey: String, silhouette: String, live: Int?, fills: Boolean = false, wide: Boolean = false, onOpen: () -> Unit) {
    val ink = onBackdrop(backdropKey)
    Column(
        (if (fills || wide) Modifier.fillMaxWidth() else Modifier.width(136.dp * wordsReach)).height(122.dp * wordsReach).clip(RoundedCornerShape(22.dp)).background(backdrop(backdropKey))
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = if (live == null) label else "$label, $live live" }
            .padding(horizontal = if (fills) 10.dp else 12.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.Bottom,
    ) {
        CarArt(silhouette, Modifier.fillMaxWidth().padding(horizontal = 2.dp).weight(1f))
        if (fills) {
            Text(label, style = T.label.copy(color = ink), minLines = 2, maxLines = lines(2))
        } else {
            Text(label, style = T.title.copy(fontSize = 15.sp, lineHeight = 19.sp, color = ink), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
            Text(if (live == null) " " else "${Words.count(live)} live", style = T.small.copy(fontSize = 12.sp, lineHeight = 15.sp, color = ink.copy(alpha = 0.75f)))
        }
    }
}
