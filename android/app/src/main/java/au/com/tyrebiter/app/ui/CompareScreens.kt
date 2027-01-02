package au.com.tyrebiter.app.ui

import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.Compare
import au.com.tyrebiter.app.data.ComparePick
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.compareCards
import coil3.compose.AsyncImage
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject

/**
 * The listings picked to compare (src/lib/compare.ts), kept on this phone only, as the website keeps them in the browser:
 * nothing is sent anywhere until the compare screen opens.
 */
class Comparing(private val prefs: SharedPreferences?, private val max: Int = 4) {
    var picks by mutableStateOf(read())
        private set

    private fun read(): List<ComparePick> = runCatching {
        Compare.cleanPicks(TyrebiterApi.json.parseToJsonElement(prefs?.getString(KEY, null) ?: "[]"), max)
    }.getOrDefault(emptyList())

    fun set(list: List<ComparePick>) {
        val next = list.distinctBy { it.id }.filter { it.id > 0 }.take(max)
        picks = next
        prefs?.edit { putString(KEY, TyrebiterApi.json.encodeToString(ListSerializer(ComparePick.serializer()), next)) }
    }

    fun has(id: Long) = picks.any { it.id == id }

    /** Ticks a listing in or out: false when four are already picked (it isn't added). */
    fun flip(id: Long, title: String): Boolean {
        if (has(id)) { set(picks.filter { it.id != id }); return true }
        if (picks.size >= max) return false
        set(picks + ComparePick(id, title))
        return true
    }

    companion object {
        /** The same key as the websites' (each keeps its own list: this one is the phone's). */
        const val KEY = "tb-compare"
    }
}

/** The phone's picks (none in the screenshots: nothing to tick there). */
val LocalComparing = staticCompositionLocalOf<Comparing?> { null }

/** "Compare" on a listing: ticks it into the phone's list (four at most). */
@Composable
fun CompareTick(id: Long, title: String, shared: Shared, modifier: Modifier = Modifier) {
    val comparing = LocalComparing.current ?: return
    val w = shared.words.compare
    var full by remember(id) { mutableStateOf(false) }
    val on = comparing.has(id)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.heightIn(min = 40.dp).background(if (on) C.ink else C.soft, RoundedCornerShape(50))
                .clickable(role = Role.Checkbox) { full = !comparing.flip(id, title) }
                .semantics { contentDescription = w.tickLabel(title); stateDescription = if (on) "Ticked" else "Not ticked" }
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (on) Glyph(Ico.Check, size = 16.dp, color = C.onInk)
            Text(w.tick, style = T.label.copy(color = if (on) C.onInk else C.ink))
        }
        if (full) Said(w.full, T.small.copy(color = C.badInk))
    }
}

/** The bar at the foot of the screen while listings are picked: how many, clear them, and compare (two or more). */
@Composable
fun CompareTray(shared: Shared, nav: Nav, modifier: Modifier = Modifier) {
    val comparing = LocalComparing.current ?: return
    val list = comparing.picks
    if (list.isEmpty()) return
    val w = shared.words.compare
    Row(
        modifier.padding(12.dp).background(C.night, RoundedCornerShape(50)).padding(start = 18.dp, end = 6.dp).heightIn(min = 52.dp)
            .semantics { contentDescription = w.trayLabel },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("${list.size} ${w.tray(list.size)}", style = T.label.copy(color = Color.White))
        TextLink(w.clear, { comparing.set(emptyList()) }, colour = Color.White.copy(alpha = 0.8f))
        if (list.size >= 2) PillButton(w.open, { nav.go(Route.Compare(list.map { it.id })) }, height = 40.dp)
    }
}

/** Compare (the website's /compare): up to four listings side by side, from the link or the phone's picks. */
@Composable
fun CompareScreen(route: Route.Compare, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val comparing = LocalComparing.current
    val ids = route.ids.ifEmpty { comparing?.picks?.map { it.id } ?: emptyList() }
    val model = viewModel(key = "compare:${ids.joinToString(",")}") { LoadModel { api.compareCards(ids) } }
    val state by model.state.collectAsState()
    OnRefresh(model::reload)
    var removed by rememberSaveable { mutableStateOf(listOf<Long>()) }
    when (val s = state) {
        Load.Loading -> Column(Modifier.fillMaxSize().background(C.bg)) { TopBar(shared.words.compare.page["title"] ?: "", nav); Loading() }
        Load.Failed, Load.Missing -> Column(Modifier.fillMaxSize().background(C.bg)) {
            TopBar(shared.words.compare.page["title"] ?: "", nav)
            CantReach(model::reload, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
        }
        is Load.Ready -> {
            val keep = s.value.first.indices.filter { s.value.first[it].id !in removed }
            CompareContent(keep.map { s.value.first[it] }, keep.map { s.value.second[it] }, shared, nav) { id ->
                removed = removed + id
                comparing?.let { c -> c.set(c.picks.filter { it.id != id }) }
            }
        }
    }
}

/** The compare screen as it's drawn (the screenshots draw it from the API's own answer): a column for each listing. */
@Composable
fun CompareContent(cards: List<CardLot>, facts: List<JsonObject>, shared: Shared, nav: Nav, remove: (Long) -> Unit) {
    val w = shared.words.compare
    val page = w.page
    // when each closes, in the reader's own time zone ("Thu, 24 Dec, 6:00 pm"), as the website's compare page shows it
    val zone = LocalZone.current
    val whenText = { iso: String -> MemberWords.dateTime(iso, zone) }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(page["title"] ?: "", nav)
        if (cards.size < 2) {
            Column(Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(page["emptyHeading"] ?: "", style = T.d2, modifier = Modifier.semantics { heading() })
                Text(page["empty"] ?: "", style = T.muted)
                PillButton(page["browse"] ?: "", { nav.go(Route.Results("", shared.words.search["everything"])) })
            }
            return@Column
        }
        val rows = Compare.rows(facts, whenText, w, shared)
        // each listing's column takes its share of what room there is; on a phone they go on past the edge. What each row is has a column of its own, or for
        // somebody whose words are big a line over the row
        val over = bigWords
        BoxWithConstraints(Modifier.weight(1f)) {
            val names = if (over) 0.dp else 120.dp * wordsReach
            val label = Modifier.width(names)
            val one = ((maxWidth - Shape.gutter * 2 - names) / cards.size - 12.dp).coerceIn(if (over) 250.dp else 190.dp, 300.dp)
            val cell = Modifier.width(one)
            Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 96.dp)) {
                Text(page["heading"] ?: "", style = T.d2, modifier = Modifier.padding(horizontal = Shape.gutter, vertical = 8.dp).semantics { heading() })
                Column(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = Shape.gutter)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (!over) Box(label)
                        cards.forEach { l ->
                            Column(cell, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Box(
                                    Modifier.fillMaxWidth().aspectRatio(4f / 3f).clip(RoundedCornerShape(16.dp)).background(backdrop(l.backdrop))
                                        .clickable(role = Role.Button, onClickLabel = l.title) { nav.go(Route.Listing(l.id)) },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (l.coverUrl != null) AsyncImage(l.coverUrl, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                                    else CarArt(l.vehicleType, Modifier.fillMaxWidth(0.8f))
                                }
                                Text(l.title, style = T.strong, maxLines = lines(3), modifier = Modifier.clickable(role = Role.Button) { nav.go(Route.Listing(l.id)) })
                                TextLink(page["remove"] ?: "", { remove(l.id) })
                            }
                        }
                    }
                    rows.forEach { r ->
                        HorizontalDivider(color = C.line, modifier = Modifier.padding(vertical = 10.dp).width(names + (one + 12.dp) * cards.size))
                        if (over) Text(r.label, style = T.label, modifier = Modifier.padding(bottom = 4.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            if (!over) Text(r.label, style = T.label, modifier = label)
                            r.cells.forEach { c ->
                                if (c.isNullOrEmpty()) Text(page["notSupplied"] ?: "", style = T.body.copy(color = C.muted), modifier = cell)
                                else Text(c, style = T.body, modifier = cell)
                            }
                        }
                    }
                }
                Text(page["note"] ?: "", style = T.small, modifier = Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            }
        }
    }
}
