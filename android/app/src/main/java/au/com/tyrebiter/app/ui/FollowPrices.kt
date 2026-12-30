package au.com.tyrebiter.app.ui

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.CardNews
import au.com.tyrebiter.app.data.CardPrices
import au.com.tyrebiter.app.data.Followed
import au.com.tyrebiter.app.data.LivePrices
import au.com.tyrebiter.app.data.LiveState
import au.com.tyrebiter.app.data.now

/** Prices as they change, for what's on the screen (build 25); none in the screenshots. */
val LocalPrices = staticCompositionLocalOf<LivePrices?> { null }

/** The same for the cards in lists, for what's closing within the hour. */
val LocalCardPrices = staticCompositionLocalOf<CardPrices?> { null }

/**
 * The prices on a screen of the member's own (their watchlist, their listings), as they change while it's looked at. [lots] is read
 * each time it's asked, so it's what's on the screen then; started again when what there is to follow changes.
 */
@Composable
fun FollowPrices(bids: Boolean = false, lots: () -> List<Followed>, news: (List<LiveState>) -> Unit) {
    val prices = LocalPrices.current ?: return
    val seen = LocalLifecycleOwner.current
    val shown by rememberUpdatedState(lots)
    val heard by rememberUpdatedState(news)
    val which = prices.following(lots(), own = true)
    LaunchedEffect(prices, seen, bids, which) {
        if (which.isNotEmpty()) seen.repeatOnLifecycle(Lifecycle.State.STARTED) {
            prices.follow(own = true, bids = bids, lots = { shown() }, news = { heard(it) })
        }
    }
}

/** A card's listing as it is now: an auction that's closing within the hour changes on it as people bid ([CardPrices]). */
@Composable
fun asItIsNow(lot: CardLot): CardLot {
    val cards = LocalCardPrices.current ?: return lot
    var news by remember(lot.id) { mutableStateOf<CardNews?>(null) }
    DisposableEffect(cards, lot) {
        news = cards.show(lot)
        onDispose { cards.hide(lot.id) }
    }
    val live = news?.live?.collectAsState()
    return lot.now(live?.value)
}

/** A price that's just moved is lit up for a moment, each time [moves] goes up (never when the device's animations are off). */
@Composable
fun LitUp(moves: Int, content: @Composable BoxScope.() -> Unit) {
    val context = LocalContext.current
    val sun = C.sun
    val light = remember { Animatable(0f) }
    var lit by remember { mutableIntStateOf(moves) }
    LaunchedEffect(moves) {
        if (moves == lit) return@LaunchedEffect
        lit = moves
        if (Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f) return@LaunchedEffect
        light.animateTo(0.45f, tween(120))
        light.animateTo(0f, tween(1_400))
    }
    Box(
        Modifier.drawBehind {
            if (light.value > 0f) {
                val by = 8.dp.toPx()
                drawRoundRect(sun, Offset(-by, 0f), Size(size.width + by * 2, size.height), CornerRadius(10.dp.toPx()), alpha = light.value)
            }
        },
        content = content,
    )
}
