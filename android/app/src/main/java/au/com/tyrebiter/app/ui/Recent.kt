package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.RecentlyViewed
import au.com.tyrebiter.app.data.RecentWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.SuggestWords
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.clearRecentlyViewed
import au.com.tyrebiter.app.data.recentlyViewed
import au.com.tyrebiter.app.data.rememberViewed
import au.com.tyrebiter.app.data.AdWords
import au.com.tyrebiter.app.data.adsPersonal
import au.com.tyrebiter.app.data.suggestEmails
import au.com.tyrebiter.app.data.suggestListings
import au.com.tyrebiter.app.data.suggestions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** What's asked on the screen first: turning the switch off, or clearing them all. */
enum class RecentAsk { Off, Clear }

/**
 * Recently viewed (migration 122), the way Trade Me's app has it in My Trade Me: the listings the member looked at while
 * logged in (on the website or in an app), newest first, with Trade Me's switch, "Remember my recent listings", and
 * clearing them all. Turning it off forgets them, so both are asked on the screen first. Below it, the switch for
 * Listings you might like (migration 134), which changes at once: nothing's kept for them either way; and (migration 149)
 * the switch for ads based on what they look at.
 */
@Composable
fun RecentlyViewedScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val ads = LocalAds.current
    val scope = rememberCoroutineScope()
    var kept by remember { mutableStateOf<RecentlyViewed?>(null) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var asking by remember { mutableStateOf<RecentAsk?>(null) }

    suspend fun load() {
        try {
            kept = member.api.recentlyViewed()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (kept == null) failed = true
            member.words(x)
        }
    }

    fun change(call: suspend () -> RecentlyViewed) {
        if (busy) return
        scope.launch {
            busy = true
            error = null
            try {
                kept = call()
                asking = null
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(shared.words.recent.word("title"), nav)
        Refreshable(::load) {
            RecentlyViewedContent(
                kept, failed, busy, error, asking, shared, nav,
                retry = { scope.launch { load() } },
                setRemember = { on ->
                    when {
                        on -> change { member.api.rememberViewed(true) }
                        kept?.items.isNullOrEmpty() -> change { member.api.rememberViewed(false) }
                        else -> asking = RecentAsk.Off
                    }
                },
                ask = { asking = it },
                turnOff = { change { member.api.rememberViewed(false) } },
                clear = { change { member.api.clearRecentlyViewed() } },
                setSuggest = { on -> change { member.api.suggestListings(on) } },
                setSuggestEmail = { on -> change { member.api.suggestEmails(on) } },
                setAds = { on ->
                    change {
                        member.api.adsPersonal(on).also { ads?.loadMine(member.signedIn, again = true) }
                    }
                },
            )
        }
    }
}

/** Recently viewed as it's drawn (the screenshots draw it from the API's saved answer). */
@Composable
fun RecentlyViewedContent(
    kept: RecentlyViewed?, failed: Boolean, busy: Boolean, error: String?, asking: RecentAsk?, shared: Shared, nav: Nav,
    retry: () -> Unit, setRemember: (Boolean) -> Unit, ask: (RecentAsk?) -> Unit, turnOff: () -> Unit, clear: () -> Unit,
    setSuggest: (Boolean) -> Unit = {}, setSuggestEmail: (Boolean) -> Unit = {}, setAds: (Boolean) -> Unit = {},
) {
    val w = shared.words.recent
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        ScreenHead(w.word("title") + ".", w.word("lede"))
        when {
            kept != null -> {
                RememberBox(kept, w, busy, setRemember)
                if (asking == RecentAsk.Off) AskBox(w.word("offAsk"), w.word("offYes"), w.word("offNo"), busy, turnOff) { ask(null) }
                SuggestBox(kept, shared.words.suggest, busy, setSuggest, setSuggestEmail)
                AdsBox(kept, shared.words.ads, busy, setAds)
                if (error != null) Notice(error)
                if (kept.remember) {
                    if (kept.items.isEmpty()) {
                        Empty("Nothing yet.", w.word("empty")) {
                            Text("${w.word("browse")} ›", style = T.strong.copy(color = C.blue),
                                modifier = Modifier.clickableNoRipple { nav.go(Route.Results("", "All listings")) })
                        }
                    } else {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(w.countLine(kept.items.size), style = T.muted, modifier = Modifier.weight(1f))
                            Text(w.word("clear"), style = T.strong.copy(color = C.blue), modifier = Modifier.clickableNoRipple { ask(RecentAsk.Clear) })
                        }
                        if (asking == RecentAsk.Clear) AskBox(w.word("clearAsk"), w.word("clearYes"), w.word("clearNo"), busy, clear) { ask(null) }
                        kept.items.forEach { lot: CardLot -> LotCard(lot, shared, { nav.go(Route.Listing(it)) }) }
                    }
                }
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
    }
}

/** Trade Me's switch, with what it keeps (or that it's keeping nothing). */
@Composable
private fun RememberBox(kept: RecentlyViewed, w: RecentWords, busy: Boolean, setRemember: (Boolean) -> Unit) {
    Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().toggleable(value = kept.remember, enabled = !busy, role = Role.Switch, onValueChange = setRemember),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(w.word("remember"), style = T.strong, modifier = Modifier.weight(1f))
            Switch(checked = kept.remember, onCheckedChange = null, enabled = !busy, colors = SwitchDefaults.colors(checkedTrackColor = C.blue, checkedThumbColor = Color.White))
        }
        Text(if (kept.remember) w.keepLine(kept.max, kept.days) + " " + w.word("rememberHint") else w.word("off"), style = T.small.copy(color = C.muted))
    }
}

/**
 * Listings you might like's switch (migration 134): either way at once. While it's on, getting them by email each week
 * (migration 135): off until they turn it on (the Spam Act's express consent), the same as the alert settings' row.
 */
@Composable
private fun SuggestBox(kept: RecentlyViewed, w: SuggestWords, busy: Boolean, setSuggest: (Boolean) -> Unit, setSuggestEmail: (Boolean) -> Unit) {
    Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().toggleable(value = kept.suggest, enabled = !busy, role = Role.Switch, onValueChange = setSuggest),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(w.toggle["title"].orEmpty(), style = T.strong, modifier = Modifier.weight(1f))
            Switch(checked = kept.suggest, onCheckedChange = null, enabled = !busy, colors = SwitchDefaults.colors(checkedTrackColor = C.blue, checkedThumbColor = Color.White))
        }
        Text((if (kept.suggest) w.toggle["hint"] else w.toggle["off"]).orEmpty(), style = T.small.copy(color = C.muted))
        if (kept.suggest) {
            HorizontalDivider(Modifier.padding(vertical = 6.dp), color = C.line)
            Row(
                Modifier.fillMaxWidth().toggleable(value = kept.suggestEmail, enabled = !busy, role = Role.Switch, onValueChange = setSuggestEmail),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(w.toggle["email"].orEmpty(), style = T.body, modifier = Modifier.weight(1f))
                Switch(checked = kept.suggestEmail, onCheckedChange = null, enabled = !busy, colors = SwitchDefaults.colors(checkedTrackColor = C.blue, checkedThumbColor = Color.White))
            }
            Text(w.toggle["emailHint"].orEmpty(), style = T.small.copy(color = C.muted))
        }
    }
}

/**
 * "Show me ads based on what I look at" (migration 149): on until they turn it off, either way at once; off, no business's
 * Deal Booster is shown to them for where they live or what they looked at.
 */
@Composable
private fun AdsBox(kept: RecentlyViewed, w: AdWords, busy: Boolean, setAds: (Boolean) -> Unit) {
    Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth().toggleable(value = kept.ads, enabled = !busy, role = Role.Switch, onValueChange = setAds),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(w.switch["title"].orEmpty(), style = T.strong, modifier = Modifier.weight(1f))
            Switch(checked = kept.ads, onCheckedChange = null, enabled = !busy, colors = SwitchDefaults.colors(checkedTrackColor = C.blue, checkedThumbColor = Color.White))
        }
        Text((if (kept.ads) w.switch["hint"] else w.switch["off"]).orEmpty(), style = T.small.copy(color = C.muted))
    }
}

/** Asked on the screen, never in a pop-up: what happens, then yes or keep things as they are. */
@Composable
private fun AskBox(question: String, yes: String, no: String, busy: Boolean, go: () -> Unit, keep: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(question, style = T.strong)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton(yes, go, kind = ButtonKind.Dark, enabled = !busy, height = 44.dp)
            PillButton(no, keep, kind = ButtonKind.Soft, height = 44.dp)
        }
    }
}

/**
 * Discover's Look again (migration 122), as Trade Me's home page has it: the latest a member's looked at that are still
 * for sale, asked each time Discover's shown (they may have looked at more since); nothing for someone not logged in.
 */
@Composable
fun rememberLookAgain(api: TyrebiterApi, signedIn: Boolean, limit: Int): List<CardLot> {
    var lots by remember { mutableStateOf<List<CardLot>>(emptyList()) }
    LaunchedEffect(signedIn) {
        lots = if (!signedIn) emptyList() else try {
            api.recentlyViewed(open = true, limit = limit).let { if (it.remember) it.items.take(limit) else emptyList() }
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            lots
        }
    }
    return lots
}

/**
 * Discover's Listings you might like (migration 134), as Trade Me's home page has "Recommended for You": the API works
 * them out for the member alone, asked each time Discover's shown; nothing for someone not logged in, or with them off.
 */
@Composable
fun rememberSuggestions(api: TyrebiterApi, signedIn: Boolean, limit: Int): List<CardLot> {
    var lots by remember { mutableStateOf<List<CardLot>>(emptyList()) }
    LaunchedEffect(signedIn) {
        lots = if (!signedIn) emptyList() else try {
            api.suggestions(limit).let { if (it.on) it.items.take(limit) else emptyList() }
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            lots
        }
    }
    return lots
}
