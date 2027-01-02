package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.BuyLines
import au.com.tyrebiter.app.data.Reach
import au.com.tyrebiter.app.data.ReachLines
import au.com.tyrebiter.app.data.ReachTop
import au.com.tyrebiter.app.data.Steady
import au.com.tyrebiter.app.data.SharedWords
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import java.time.Instant

/** Goes up each time Tyrebiter can be reached again, so what couldn't be loaded loads itself. */
val LocalBacks = compositionLocalOf { 0 }

/** How many times Tyrebiter has come back while the app's been open ([LocalBacks]). */
@Composable
fun rememberBacks(reach: Reach?): Int {
    var backs by remember { mutableIntStateOf(0) }
    LaunchedEffect(reach) {
        var was: Reach.State = Reach.State.Fine
        reach?.state?.collect { now ->
            if (now == Reach.State.Fine && was != Reach.State.Fine) backs++
            was = now
        }
    }
    return backs
}

/** Does it again once Tyrebiter can be reached (not as the screen's first drawn). */
@Composable
fun OnBack(again: () -> Unit) {
    val backs = LocalBacks.current
    val first = remember { backs }
    val now by rememberUpdatedState(again)
    LaunchedEffect(backs) { if (backs != first) now() }
}

/**
 * What's across the top of every screen now (docs/legal-basis.md sections 59 and 129): whether Tyrebiter can be reached, as the
 * app finds out from its own calls, and how old what's on the screen is. Null: nothing to say.
 */
@Composable
fun rememberTop(reach: Reach?, steady: Steady?, words: SharedWords): ReachTop? {
    if (reach == null) return null
    // a moment without it isn't worth saying (a lift, or from one network to another)
    val state by produceState<Reach.State>(Reach.State.Fine, reach) {
        reach.state.collectLatest { next ->
            if (value == Reach.State.Fine && next != Reach.State.Fine) delay(2_000)
            value = next
        }
    }
    val oldest = steady?.oldest?.collectAsState()?.value
    // while it can't be reached, nothing on the screen is newer than the last we heard
    val heard = if (state == Reach.State.Fine) null else reach.heardAt
    val from = listOfNotNull(oldest, heard).minOrNull()
    // "from 9:41 pm" turns up when it's due
    val now by produceState(System.currentTimeMillis(), state, from) {
        value = System.currentTimeMillis()
        while (from != null) {
            delay(15_000)
            value = System.currentTimeMillis()
        }
    }
    val zone = LocalZone.current
    return ReachLines.top(state, from, now, words.steady.old, words.status) { at ->
        BuyLines.whenOn(Instant.ofEpochMilli(at).toString(), zone, Instant.ofEpochMilli(now))
    }
}

/**
 * Across the top of every screen: while Tyrebiter can't be reached, what its status page says, on a problem's colours, and
 * the way to that page (in the device's browser: it's kept apart from the site); that they're offline, while they are; and,
 * with either or on its own, when what's on the screen is from, with a way to load it again once it can be. It goes by itself.
 * TalkBack reads it out when it comes up. The iPhone app's OutageBanner.
 */
@Composable
fun OutageBanner(top: ReachTop, press: String?, onPress: () -> Unit) {
    // it's us, not them: a problem's colours. Anything else is said quietly, on the dark box the app has in both its looks
    val ours = top.press == ReachTop.Press.Status
    val ink = if (ours) C.badInk else C.on(C.night)
    Column(
        // with big words on a small screen it has up to about half of the window, and the rest of it's scrolled to
        Modifier.fillMaxWidth().background(if (ours) C.badBg else C.night).statusBarsPadding().heightIn(max = LocalAppWindow.current.height * 0.45f)
            .verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp).testTag("trouble"),
    ) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.spoken(listOfNotNull(top.title, top.line, top.old).joinToString(" "), title = top.title != null), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                top.title?.let { Text(it, style = T.strong.copy(color = ink)) }
                top.line?.let { Text(it, style = T.small.copy(color = ink)) }
                top.old?.let { Text(it, style = T.small.copy(color = ink)) }
            }
            if (!press.isNullOrEmpty()) {
                Text(
                    press, style = T.label.copy(color = ink, textDecoration = TextDecoration.Underline),
                    modifier = Modifier.clickable(role = Role.Button, onClick = onPress).padding(vertical = 4.dp),
                )
            }
        }
    }
}
