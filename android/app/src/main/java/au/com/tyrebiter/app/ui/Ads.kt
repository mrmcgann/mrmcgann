package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.AdAudience
import au.com.tyrebiter.app.data.AdBanner
import au.com.tyrebiter.app.data.AdContext
import au.com.tyrebiter.app.data.AdLines
import au.com.tyrebiter.app.data.AdWords
import au.com.tyrebiter.app.data.AdsData
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.FeedAdSlot
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.adClick
import au.com.tyrebiter.app.data.adSeen
import au.com.tyrebiter.app.data.ads
import au.com.tyrebiter.app.data.adsMine
import au.com.tyrebiter.app.data.reportAd
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.net.URI
import java.time.Duration
import java.time.Instant
import kotlin.random.Random

// Ads in the app (migration 121; register section 69): the website's ad spots where they fit on a phone, as the reference site runs
// ads in its own app (its media kit: a 300x250 in search, listings, the watchlist and the home screen, and its native ads
// in search results). What a spot shows is the website's pick (AdLines.pick = adFor()), aimed at what the page is about,
// and a business's Dealer Ads (migration 149) only at its own audience. Each ad says it's an ad and carries its options
// ("About this ad": why it's there, the way to turn off ads based on what you look at, and reporting it). A view is
// counted once half of it has been on screen for a second, and a tap is counted on its way: our own pages open in the
// app, anything else in the phone's browser.

/**
 * What the ad spots pick from (GET /api/ads): loaded when a screen with a spot shows, at most once a minute (the edge keeps
 * it a minute too); and the Dealer Ads the member's in the audience of (GET /api/ads/mine, migration 149), asked once they're signed in
 * and a running ad has an audience, kept only in memory. Without an API (the screenshots) it only shows what it was
 * given, and asks for nothing.
 */
class AdSpots(private val api: TyrebiterApi?, private val siteUrl: String, data: AdsData? = null, mine: AdAudience? = null) {
    var data by mutableStateOf(data)
        private set
    var mine by mutableStateOf(mine)
        private set
    private var at: Instant? = null
    private var mineAsked = false

    suspend fun load(now: Instant) {
        val api = api ?: return
        at?.let { if (Duration.between(it, now).seconds < 60) return }
        at = now
        try {
            data = api.ads()
        } catch (e: Exception) {
            if (e is CancellationException) throw e
        }
    }

    /** The member's own audience, asked again (`again`) after they change "Show me ads based on what I look at"; none once they're signed out. */
    suspend fun loadMine(signedIn: Boolean, again: Boolean = false) {
        val api = api ?: return
        if (!signedIn) {
            mine = null
            mineAsked = false
            return
        }
        if (data?.banners?.any { it.aim?.who == true } != true) return
        if (mineAsked && !again) return
        mineAsked = true
        try {
            mine = api.adsMine()
        } catch (e: Exception) {
            if (e is CancellationException) throw e
        }
    }

    /** A view counted: what the page is about, never who's looking. */
    suspend fun seen(body: JsonObject) {
        api?.adSeen(body)
    }

    /** A tap counted, and where it goes (only an https address), or none for an ad that isn't running any more. */
    suspend fun target(body: JsonObject): String? = api?.adClick(body)?.takeIf { it.startsWith("https://") }

    /** Someone reporting an ad (as the member when they're logged in): the API's refusal in its words. */
    suspend fun report(banner: AdBanner, spot: String, reason: String, note: String?) {
        val api = api ?: throw ApiFailure(0, ApiFailure.OFFLINE)
        api.reportAd(banner.id, spot, reason, note)
    }

    /** One of our own pages: its path and query, for the app to open (or the website when the app hasn't got it). */
    fun ours(url: String): String? = ours(url, siteUrl)

    companion object {
        fun ours(url: String, siteUrl: String): String? {
            val u = runCatching { URI(url) }.getOrNull() ?: return null
            val site = runCatching { URI(siteUrl) }.getOrNull() ?: return null
            if (u.scheme != "https" || u.host == null || !u.host.equals(site.host, ignoreCase = true)) return null
            val path = u.rawPath?.takeIf { it.isNotEmpty() } ?: "/"
            return path + (u.rawQuery?.let { "?$it" } ?: "")
        }
    }
}

/** The ad spots (none in the screenshots unless one gives its own). */
val LocalAds = staticCompositionLocalOf<AdSpots?> { null }

/** Loads what the spots pick from when a screen with one shows, and the member's own audience once there's an ad for one. */
@Composable
fun LoadAds() {
    val ads = LocalAds.current ?: return
    val now = LocalNow.current
    val signedIn = LocalMember.current.signedIn
    LaunchedEffect(ads, ads.data, signedIn) {
        ads.load(now())
        ads.loadMine(signedIn)
    }
}

/** The banner a spot shows, or none (each screen's own roll, so it doesn't always show the same one). */
@Composable
fun rememberAdPick(spot: String, shared: Shared, ctx: AdContext = AdContext.NONE, n: Int = 0): AdBanner? {
    val ads = LocalAds.current ?: return null
    val data = ads.data ?: return null
    val now = LocalNow.current
    val roll = rememberSaveable { Random.nextInt(1000) }
    return AdLines.pick(spot, data, shared.words.ads, now(), n + roll, ctx, ads.mine)
}

/** One of the spots on its own (the home screen's, a listing's, the watchlist's): the banner it picks, or nothing at all. */
@Composable
fun AdSpot(spot: String, shared: Shared, nav: Nav, modifier: Modifier = Modifier, ctx: AdContext = AdContext.NONE) {
    val banner = rememberAdPick(spot, shared, ctx) ?: return
    BannerAd(banner, spot, ctx, shared.words.ads, nav, modifier)
}

/** An ad among search results: a native ad laid out like a listing, or the search spot's banner, across the row. */
@Composable
fun FeedAd(slot: FeedAdSlot, banner: AdBanner, ctx: AdContext, shared: Shared, nav: Nav) {
    val words = shared.words.ads
    Box(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        if (slot.spot == "native") NativeAd(banner, ctx, words, nav) else BannerAd(banner, slot.spot, ctx, words, nav)
    }
}

/** Follows a tap on an ad: counted on its way, then our own pages in the app, and anything else in the phone's browser. */
@Composable
private fun rememberAdTap(banner: AdBanner, spot: String, size: String?, ctx: AdContext, nav: Nav): () -> Unit {
    val ads = LocalAds.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    return {
        if (ads != null) {
            scope.launch {
                val go = ads.target(AdLines.seenBody(banner.id, spot, size, ctx, "android")) ?: return@launch
                val path = ads.ours(go)
                if (path != null) nav.open(path) else Browser.open(context, go)
            }
        }
    }
}

/** Counts a view of what it holds once: when at least half of it has been on screen for a second (the website's rule). */
@Composable
private fun SeenOnce(banner: AdBanner, spot: String, size: String?, ctx: AdContext, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val ads = LocalAds.current
    val scope = rememberCoroutineScope()
    var showing by remember { mutableStateOf(false) }
    var counted by remember(banner.id, spot) { mutableStateOf(false) }
    LaunchedEffect(showing) {
        if (ads == null || !showing || counted) return@LaunchedEffect
        delay(1000)
        counted = true
        // sent on its own, so scrolling away straight after never loses it
        scope.launch { ads.seen(AdLines.seenBody(banner.id, spot, size, ctx, "android")) }
    }
    Box(
        modifier.onGloballyPositioned { c ->
            val whole = c.size.width.toFloat() * c.size.height
            val shown = c.boundsInWindow().let { it.width * it.height }
            showing = whole > 0f && shown >= whole * 0.5f
        },
    ) { content() }
}

/** The round button on each ad that opens "About this ad". */
@Composable
private fun AdOptionsButton(words: AdWords, open: () -> Unit) {
    Box(
        Modifier.size(44.dp).clickable(role = Role.Button, onClickLabel = words["button"], onClick = open).semantics { contentDescription = words["button"] },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier.size(32.dp).background(C.card, CircleShape).border(1.dp, C.line, CircleShape),
            horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically,
        ) {
            repeat(3) { Box(Modifier.size(4.dp).background(C.ink, CircleShape)) }
        }
    }
}

/**
 * A banner: "Advertisement" (or "From Tyrebiter") and its options above it, then its picture at the biggest of the spot's
 * sizes that fits (a phone's is the 300x250), tapped to go where it goes.
 */
@Composable
fun BannerAd(banner: AdBanner, spot: String, ctx: AdContext, words: AdWords, nav: Nav, modifier: Modifier = Modifier) {
    var options by remember { mutableStateOf(false) }
    val label = words.label[banner.kind] ?: words.label["paid"].orEmpty()
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val size = AdLines.box(spot, maxWidth.value.toDouble(), words)
        val box = words.sizes[size] ?: AdWords.Size(300, 250)
        val tap = rememberAdTap(banner, spot, size, ctx, nav)
        Column(Modifier.align(Alignment.TopCenter).widthIn(max = box.w.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = T.eyebrow, modifier = Modifier.weight(1f))
                AdOptionsButton(words) { options = true }
            }
            SeenOnce(banner, spot, size, ctx) {
                AsyncImage(
                    model = banner.urls[size], contentDescription = "$label: ${banner.alt}", contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxWidth().aspectRatio(box.w.toFloat() / maxOf(box.h, 1)).clip(RoundedCornerShape(12.dp)).background(C.panel)
                        .clickable(role = Role.Button, onClick = tap),
                )
            }
        }
    }
    if (options) AdOptionsDialog(banner, spot, words, AdLines.chosen(banner, ctx, LocalAds.current?.mine), nav) { options = false }
}

/**
 * A native ad among the listings, laid out like a listing's card (the reference site's: "Styled messaging to match our listings"):
 * its picture where a listing's photo is, cropped from the middle, "Advertisement" on it where a listing's time left is,
 * then the advertiser's logo and name, its headline, its line and its button. No price, bids, time left, watch or
 * compare: nothing that would pass it off as a listing.
 */
@Composable
fun NativeAd(banner: AdBanner, ctx: AdContext, words: AdWords, nav: Nav, modifier: Modifier = Modifier) {
    val copy = banner.native ?: return
    var options by remember { mutableStateOf(false) }
    val label = words.label[banner.kind] ?: words.label["paid"].orEmpty()
    val picture = words.native.picture
    val tap = rememberAdTap(banner, "native", picture, ctx, nav)
    SeenOnce(banner, "native", picture, ctx, modifier.fillMaxWidth()) {
        val photo = @Composable { shape: Modifier ->
            Box(shape.clip(RoundedCornerShape(Shape.card)).background(C.panel)) {
                AsyncImage(model = banner.urls[picture], contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
                Tag(label, C.card, Modifier.align(Alignment.TopStart).padding(12.dp))
            }
        }
        val said = @Composable { room: Modifier ->
            Column(room, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AsyncImage(
                        model = banner.urls[words.native.logo], contentDescription = null, contentScale = ContentScale.Crop,
                        modifier = Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(Color.White).border(1.dp, C.line, RoundedCornerShape(8.dp)),
                    )
                    Text(copy.name, style = T.label.copy(color = C.ink2), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
                }
                Text(copy.headline, style = T.title.copy(fontSize = 19.sp, lineHeight = 23.sp), maxLines = lines(2), overflow = TextOverflow.Ellipsis)
                Text(copy.body, style = T.muted.copy(color = C.ink2), maxLines = lines(3), overflow = TextOverflow.Ellipsis)
                Box(Modifier.padding(top = 4.dp).heightIn(min = 36.dp).background(C.ink, RoundedCornerShape(50)).padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Text(copy.cta, style = T.label.copy(color = C.onInk), maxLines = lines(1), overflow = TextOverflow.Ellipsis)
                }
            }
        }
        val whole = Modifier.fillMaxWidth()
            .clickable(role = Role.Button, onClick = tap)
            .semantics(mergeDescendants = true) {
                contentDescription = listOf(label, copy.name, copy.headline, copy.body, copy.cta).joinToString(". ")
                customActions = listOf(CustomAccessibilityAction(words["button"]) { options = true; true })
            }
        // right across a wide window's results, its picture (702 by 367) goes beside its words, as the website's does
        if (LocalAppWindow.current.side) {
            Row(whole, horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
                photo(Modifier.size(340.dp, 178.dp))
                said(Modifier.weight(1f).padding(end = 48.dp))
            }
        } else {
            Column(whole, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                photo(Modifier.fillMaxWidth().height(220.dp))
                said(Modifier.padding(horizontal = 4.dp))
            }
        }
        Box(Modifier.align(Alignment.TopEnd).padding(6.dp)) { AdOptionsButton(words) { options = true } }
    }
    if (options) AdOptionsDialog(banner, "native", words, AdLines.chosen(banner, ctx, LocalAds.current?.mine), nav) { options = false }
}

/**
 * "About this ad": why it's there (what it was aimed at, and for a business's Dealer Ads why they're theirs), what
 * advertisers never learn and the way to turn off ads based on what they look at (Recently viewed), without leaving the
 * app, and reporting it, logged in or not. A report goes to our team's queue.
 */
@Composable
fun AdOptionsDialog(banner: AdBanner, spot: String, words: AdWords, chosen: String?, nav: Nav, close: () -> Unit) {
    SheetDialog(words["title"], close) {
        AdOptions(banner, spot, words, chosen) {
            close()
            nav.go(Route.RecentlyViewed)
        }
    }
}

/** What "About this ad" says and asks (the screenshots draw it on its own); `chosen` is why Dealer Ads are theirs. */
@Composable
fun AdOptions(banner: AdBanner, spot: String, words: AdWords, chosen: String? = null, switch: (() -> Unit)? = null) {
    val ads = LocalAds.current
    val scope = rememberCoroutineScope()
    var reason by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun send() {
        val r = reason
        if (r == null) {
            error = words["pick"]
            return
        }
        busy = true
        scope.launch {
            try {
                if (ads == null) throw ApiFailure(0, ApiFailure.OFFLINE)
                ads.report(banner, spot, r, note.takeIf { it.isNotBlank() })
                sent = true
                error = null
            } catch (e: ApiFailure) {
                error = if (e.offline) words["failed"] else e.message
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                error = words["failed"]
            } finally {
                busy = false
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(words["whyTitle"], style = T.title, modifier = Modifier.semantics { heading() })
        Text(AdLines.why(banner, words, chosen), style = T.body)
        Text(words["never"], style = T.muted)
        Text(words["personal"], style = T.muted)
        if (switch != null) {
            Text(
                "${words["personalLink"]} ›", style = T.label.copy(color = C.blue),
                modifier = Modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = switch).padding(vertical = 10.dp),
            )
        }
        HorizontalDivider(color = C.line, modifier = Modifier.padding(vertical = 6.dp))
        Text(words["report"], style = T.title, modifier = Modifier.semantics { heading() })
        if (sent) {
            Notice(words["sent"], ok = true)
        } else {
            Text(words["reportLede"], style = T.muted.copy(color = C.ink2))
            Text(words["reasonsTitle"], style = T.label)
            words.reasons.forEach { r -> RadioRow(r.label, reason == r.key) { reason = r.key; error = null } }
            LongField(words["note"], note, { note = it.take(words.noteMax) })
            error?.let { Notice(it) }
            PillButton(if (busy) words["sending"] else words["send"], { send() }, Modifier.fillMaxWidth(), enabled = !busy)
        }
    }
}
