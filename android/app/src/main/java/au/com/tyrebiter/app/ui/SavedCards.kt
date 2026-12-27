package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import au.com.tyrebiter.app.data.CardsWords
import au.com.tyrebiter.app.data.SavedCard
import au.com.tyrebiter.app.data.SavedCards
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.addCardSheet
import au.com.tyrebiter.app.data.cardAdded
import au.com.tyrebiter.app.data.removeCard
import au.com.tyrebiter.app.data.savedCards
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Saved cards (migration 132), the way the reference site's app keeps a member's Payment methods: each card by its brand, last four
 * digits and expiry (Stripe keeps the card itself), adding one in Stripe's own card sheet, and removing one, asked on the
 * screen. Paying with one is the balance's top-up, the phone's fingerprint, face or lock asked first.
 */
@Composable
fun SavedCardsScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val cards = LocalCardPayer.current
    val scope = rememberCoroutineScope()
    val w = shared.words.cards
    var mine by remember { mutableStateOf<SavedCards?>(null) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var said by remember { mutableStateOf<String?>(null) }
    var asking by remember { mutableStateOf<Long?>(null) }

    suspend fun load() {
        try {
            mine = member.api.savedCards()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (mine == null) failed = true
            member.words(x)
        }
    }

    fun act(call: suspend () -> String?) {
        if (busy) return
        scope.launch {
            busy = true
            error = null
            said = null
            try {
                said = call()
                load()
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
        TopBar(w.word("menu"), nav)
        Refreshable(::load) {
            SavedCardsContent(
                mine, failed, busy, error, said, asking, w,
                retry = { scope.launch { load() } },
                ask = { asking = it },
                add = {
                    act {
                        // Stripe's own card sheet saves it (or, in test mode without Stripe, a test card's saved at once), then it's kept
                        val setup = member.api.addCardSheet()
                        val secret = setup.clientSecret
                        val intent = setup.setupIntent
                        val key = member.me?.config?.stripeKey
                        when {
                            setup.added -> setup.card?.let { w.word("added", mapOf("card" to it.name)) }
                            secret == null || intent == null || key.isNullOrEmpty() -> { error = w.word("off"); null }
                            else -> when (val outcome = cards.save(key, secret)) {
                                CardOutcome.Paid -> member.api.cardAdded(intent)?.let { w.word("added", mapOf("card" to it.name)) }
                                CardOutcome.Cancelled -> null
                                is CardOutcome.Failed -> { error = outcome.message; null }
                            }
                        }
                    }
                },
                remove = { c ->
                    act {
                        member.api.removeCard(c.id)
                        asking = null
                        w.word("removed", mapOf("card" to c.name))
                    }
                },
            )
        }
    }
}

/** Saved cards as they're drawn (the screenshots draw them from the API's saved answer). */
@Composable
fun SavedCardsContent(
    mine: SavedCards?, failed: Boolean, busy: Boolean, error: String?, said: String?, asking: Long?, w: CardsWords,
    retry: () -> Unit, ask: (Long?) -> Unit, add: () -> Unit, remove: (SavedCard) -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        ScreenHead(w.word("title"), w.word("lede"))
        said?.let { Notice(it, ok = true) }
        error?.let { Notice(it) }
        when {
            mine != null -> {
                if (mine.cards.isEmpty()) Text(w.word("none"), style = T.muted)
                mine.cards.forEach { c -> SavedCardRow(c, w, busy, asking == c.id, mine.autobiller == c.id, { ask(c.id) }, { remove(c) }) { ask(null) } }
                when {
                    !mine.adding -> Notice(w.word("off"))
                    mine.full -> Text(w.word("full", mapOf("max" to "${mine.max}")), style = T.muted)
                    else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        PillButton(if (busy) w.word("adding") else w.word("add"), add, Modifier.fillMaxWidth(), icon = Ico.Plus, enabled = !busy, height = 54.dp)
                        Text(w.word("addApp"), style = T.small)
                    }
                }
                Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("keep", "own", "reminder", "wallets").forEach { Text(w.word(it), style = T.small) }
                }
            }
            failed -> CantReach(retry)
            else -> Loading()
        }
    }
}

/** One saved card: its face, name, expiry and what it is, and removing it, asked on the screen first. */
@Composable
private fun SavedCardRow(
    c: SavedCard, w: CardsWords, busy: Boolean, asking: Boolean,
    // the card Autobiller charges (migration 133): removing it turns Autobiller off
    autobiller: Boolean,
    ask: () -> Unit, remove: () -> Unit, keep: () -> Unit,
) {
    Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            CardFace(c.brand, c.last4, c.expired)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(c.name, style = T.strong)
                val funding = w.funding(c)
                Text(
                    w.line(c) + if (funding.isEmpty()) "" else " · $funding",
                    style = T.small.copy(color = if (c.expired) C.badInk else if (c.state == "expiring") C.urgent else C.muted),
                )
                if (autobiller) Text(w.word("autobiller"), style = T.small)
                if (!asking) TextLink(w.word("remove"), ask)
            }
        }
        if (asking) {
            Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(w.word("removeAsk", mapOf("card" to c.name)), style = T.strong)
                Text((if (autobiller) w.word("removeAutobiller") + " " else "") + w.word("removeLead"), style = T.small)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton(if (busy) w.word("removing") else w.word("removeYes"), remove, kind = ButtonKind.Dark, enabled = !busy, height = 44.dp)
                    PillButton(w.word("keepIt"), keep, kind = ButtonKind.Soft, height = 44.dp)
                }
            }
        }
    }
}

/** A card's face: its last four digits on a little card in its brand's colours (never its number). */
@Composable
fun CardFace(brand: String, last4: String, gone: Boolean = false) {
    val colours = when {
        gone -> listOf(C.line, C.line)
        brand == "mastercard" -> listOf(C.tangerine, C.coral)
        brand == "amex" -> listOf(C.sky, C.blue)
        else -> listOf(C.blueberry, C.blue)
    }
    Box(
        Modifier.size(64.dp, 42.dp).background(Brush.linearGradient(colours), RoundedCornerShape(8.dp)).padding(6.dp).clearAndSetSemantics {},
        contentAlignment = Alignment.BottomEnd,
    ) {
        Text(last4, style = T.small.copy(fontWeight = FontWeight.ExtraBold, fontSize = 12.sp, color = if (gone) C.muted else Color.White))
    }
}

/** A way to pay by card in the top-up: a saved card (its name and expiry) or a new card, chosen like a radio button. */
@Composable
fun CardChoice(title: String, sub: String?, on: Boolean, pick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(16.dp)).border(1.5.dp, if (on) C.ink else C.line, RoundedCornerShape(16.dp))
            .selectable(selected = on, role = Role.RadioButton, onClick = pick).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(22.dp).border(if (on) 7.dp else 2.dp, if (on) C.ink else C.line, CircleShape))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = T.strong)
            if (!sub.isNullOrEmpty()) Text(sub, style = T.small)
        }
    }
}
