package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.ListingSpot
import au.com.tyrebiter.app.data.SpotWords
import au.com.tyrebiter.app.data.VideoWords
import coil3.compose.AsyncImage

/** A hotspot's colour by its kind (migration 144; the reference site's are set by their type): blue for a feature, urgent for wear or
 *  damage, as on the website. */
@Composable
@ReadOnlyComposable
fun spotColour(s: ListingSpot): Color = if (s.isDamage) C.urgent else C.blue

/** One dot where it is: the hotspot, its number in the list, and its share across and down the view. */
data class SpotPlaced(val spot: ListingSpot, val number: Int, val x: Double, val y: Double)

/**
 * The dots on the spin or the inside, each at its place, numbered as the list is. TalkBack reaches hotspots through the
 * list (SpotBar), so the dots are for eyes and fingers alone. Without [onOpen] (one's being placed) a tap goes through them.
 */
@Composable
fun SpotDots(dots: List<SpotPlaced>, open: Int?, onOpen: ((ListingSpot) -> Unit)?, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.fillMaxSize().clearAndSetSemantics {}) {
        dots.forEach { d ->
            Box(
                Modifier.offset(x = maxWidth * d.x.toFloat() - 22.dp, y = maxHeight * d.y.toFloat() - 22.dp).size(44.dp)
                    .then(if (onOpen != null) Modifier.clickable(onClick = { onOpen(d.spot) }) else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.scale(if (d.spot.id == open) 1.18f else 1f).shadow(4.dp, CircleShape).size(30.dp).background(spotColour(d.spot), CircleShape)
                        .border(3.dp, Color.White, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    NoBigger(1.25f) { Text(d.number.toString(), style = T.strong.copy(fontSize = 13.sp, lineHeight = 16.sp, color = Color.White)) }
                }
            }
        }
    }
}

/** What a hotspot shows: its kind (in its colour), what it is, more about it and its photo, with Close. */
@Composable
fun SpotCard(spot: ListingSpot, words: SpotWords, close: () -> Unit, modifier: Modifier = Modifier, video: VideoWords = VideoWords()) {
    val context = LocalContext.current
    Column(
        modifier.widthIn(max = 340.dp).shadow(12.dp, RoundedCornerShape(14.dp)).background(Color.White, RoundedCornerShape(14.dp)).padding(14.dp)
            .semantics(mergeDescendants = false) { contentDescription = words.dot(spot) },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            Tag(words.name(spot.kind), spotColour(spot), ink = Color.White)
            Box(Modifier.weight(1f))
            Box(
                Modifier.size(34.dp).background(C.panel2, CircleShape).clickable(role = Role.Button, onClickLabel = words.word("close"), onClick = close)
                    .semantics { contentDescription = words.word("close") },
                contentAlignment = Alignment.Center,
            ) {
                NoBigger(1.25f) { Text("✕", style = T.strong.copy(fontSize = 15.sp)) }
            }
        }
        Text(spot.label, style = T.strong)
        spot.note?.let { Text(it, style = T.body.copy(fontSize = 14.sp, lineHeight = 20.sp, color = C.ink2)) }
        spot.photo?.let { url ->
            AsyncImage(url, contentDescription = words.word("photo", mapOf("label" to spot.label)), contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxWidth().heightIn(max = 160.dp).clip(RoundedCornerShape(10.dp)))
        }
        // its video, opened in YouTube (the app, else the browser) as a listing's is
        spot.youtube?.let { id ->
            Row(
                Modifier.heightIn(min = 38.dp).background(C.ink, RoundedCornerShape(50))
                    .clickable(role = Role.Button, onClickLabel = video["app"]) { openVideo(context, id) }
                    .semantics { contentDescription = words.video(spot) }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("▶", style = T.strong.copy(color = Color.White, fontSize = 13.sp))
                Text(video["watch"], style = T.strong.copy(color = Color.White, fontSize = 14.sp))
            }
        }
    }
}

/**
 * The list of a viewer's hotspots, numbered as their dots are: how TalkBack reaches them (each opens its card, and the
 * viewer turns to it), with Hide hotspots for the dots.
 */
@Composable
fun SpotBar(spots: List<ListingSpot>, words: SpotWords, label: String, open: Int?, shown: Boolean, onShown: (Boolean) -> Unit, pick: (ListingSpot) -> Unit,
            modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp).semantics { contentDescription = label },
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        spots.forEachIndexed { n, s ->
            Row(
                Modifier.heightIn(min = 36.dp).background(Color.White, RoundedCornerShape(50))
                    .border(2.dp, if (s.id == open) C.ink else Color.Transparent, RoundedCornerShape(50))
                    .selectable(selected = s.id == open, role = Role.Button, onClick = { pick(s) })
                    .semantics { contentDescription = words.dot(s) }
                    .padding(start = 5.dp, end = 12.dp, top = 5.dp, bottom = 5.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(24.dp).background(spotColour(s), CircleShape), contentAlignment = Alignment.Center) {
                    Text((n + 1).toString(), style = T.strong.copy(fontSize = 12.sp, color = Color.White))
                }
                Text(s.label, style = T.strong.copy(fontSize = 13.sp), maxLines = lines(1), overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 220.dp))
            }
        }
        Box(
            Modifier.heightIn(min = 36.dp).clickable(role = Role.Button, onClick = { onShown(!shown) }).padding(horizontal = 8.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(if (shown) words.word("hide") else words.word("show"), style = T.strong.copy(fontSize = 13.sp, color = Color.White, textDecoration = TextDecoration.Underline))
        }
    }
}
