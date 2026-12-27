package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.DescribeGroup
import au.com.tyrebiter.app.data.DescribeWords
import au.com.tyrebiter.app.data.GuideLines
import au.com.tyrebiter.app.data.GuideUse
import au.com.tyrebiter.app.data.GuideView
import au.com.tyrebiter.app.data.GuideWords
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.PriceGuide
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.describe
import au.com.tyrebiter.app.data.priceGuide
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * "Write it for me" under List an item's description (register section 92), the way the reference site's AI description tool
 * works: shown only while it's set up (LocalAppConfig's describe); it opens [DescribePanel] in place, and once a
 * description's used it says to check it. Claude writes it from what's picked and the listing's details (POST
 * /api/listings/describe); nothing is kept.
 */
@Composable
fun DescribeBox(form: ListingForm, shared: Shared, nav: Nav, onUse: (String) -> Unit) {
    if (LocalAppConfig.current?.describe != true) return
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.listHelp.describe
    val sold = shared.categories.map { it.key }
    var open by remember { mutableStateOf(false) }
    var used by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf(emptySet<String>()) }
    var notes by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun close() { open = false; draft = null; problem = null }
    fun write() {
        val p = w.problem(form, picked, notes, sold)
        if (p != null) { problem = p; return }
        busy = true
        problem = null
        scope.launch {
            try {
                draft = member.api.describe(form, w.keys(picked, form.category, sold), notes)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }
    if (!open) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            PillButton(w["open"], { used = false; open = true }, kind = ButtonKind.Soft, height = 44.dp)
            if (used) Text(w["used"], style = T.small)
        }
        return
    }
    DescribePanel(
        w, w.groups(form.category, sold), picked, notes, form.text("description").isNotBlank(), busy, draft, problem,
        DescribeActions(
            pick = { g, key -> picked = w.pick(key, g, picked); problem = null },
            notes = { notes = it },
            write = { write() },
            use = { onUse(it); close(); used = true },
            close = { close() },
            privacy = { nav.web("/privacy") },
        ),
    )
}

/** What the panel does: pick one, type notes, write it, use it, close, and Privacy on the website. */
class DescribeActions(
    val pick: (DescribeGroup, String) -> Unit,
    val notes: (String) -> Unit,
    val write: () -> Unit,
    val use: (String) -> Unit,
    val close: () -> Unit,
    val privacy: () -> Unit,
)

/**
 * Writing a listing's description, as it's drawn: what's true about it (its category's own picks, its condition one at
 * most, 8 in all), anything else buyers should know, then the draft to check and use (in place of what's written, said
 * first) or write again. Only draws (the screenshot "List an item, write my description" shows it).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun DescribePanel(
    w: DescribeWords, groups: List<DescribeGroup>, picked: Set<String>, notes: String, written: Boolean, busy: Boolean, draft: String?, problem: String?,
    actions: DescribeActions,
) {
    Column(
        Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(20.dp)).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(w["title"], style = T.strong, modifier = Modifier.semantics { heading() })
            Text(w["lede"], style = T.muted)
        }
        if (draft != null) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(w["draft"], style = T.label)
                Text(draft, style = T.body, modifier = Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(14.dp)).padding(14.dp))
                Text(w["check"], style = T.body)
                if (written) Text(w["replaceNote"], style = T.small)
                PillButton(if (written) w["replace"] else w["use"], { actions.use(draft) }, Modifier.fillMaxWidth())
                PillButton(if (busy) w["writing"] else w["again"], actions.write, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
            }
        } else {
            groups.forEach { g ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${g.label} (${if (g.one) w["pickOne"] else w["pickAny"]})", style = T.label, modifier = Modifier.semantics { heading() })
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        g.tags.forEach { t ->
                            val on = t.key in picked
                            val can = on || picked.size < w.limits.tags || (g.one && g.tags.any { it.key in picked })
                            Box(
                                Modifier.heightIn(min = 40.dp).alpha(if (can && !busy) 1f else 0.5f)
                                    .background(if (on) C.ink else Color.White, RoundedCornerShape(50))
                                    .clickable(enabled = can && !busy, role = Role.Button) { actions.pick(g, t.key) }
                                    .semantics { selected = on }
                                    .padding(horizontal = 16.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(t.label, style = T.label.copy(color = if (on) Color.White else C.ink))
                            }
                        }
                    }
                }
            }
            LongField(w["notes"], notes, actions.notes, hint = "${w["notesHint"]} ${notes.length}/${w.limits.notes}", fill = Color.White)
            if (written) Text(w["usesYours"], style = T.small)
            PillButton(if (busy) w["writing"] else w["write"], actions.write, Modifier.fillMaxWidth(), enabled = !busy)
        }
        if (problem != null) Notice(problem)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(w["privacy"], style = T.small)
            TextLink(w["privacyLink"], actions.privacy)
        }
        TextLink(w["close"], actions.close)
    }
}

/**
 * The price guide in List an item's price step (register section 92), the way the reference site's price suggestions and Motors price
 * guide work: asked when the details it goes on change (POST /api/listings/price-guide), shown once it answers, worded for
 * the way it's being sold ([GuideLines.view]), with a button to use the price it suggests and the website's searches to
 * look at similar listings.
 */
@Composable
fun PriceGuideBox(form: ListingForm, id: Long?, sale: String, shared: Shared, nav: Nav, onUse: (GuideUse) -> Unit) {
    val member = LocalMember.current
    val w = shared.words.listHelp.guide
    var guide by remember { mutableStateOf<PriceGuide?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    val key = listOf(id?.toString().orEmpty(), form.category, form.text("kind"), form.text("make").lowercase(), form.text("model").lowercase(), form.text("year"),
        form.text("odometer"), form.text("title").lowercase()).joinToString("|")
    LaunchedEffect(key) {
        // a moment's pause, so typing doesn't ask for each letter; a newer ask cancels this one
        delay(350)
        try {
            guide = member.api.priceGuide(form, id)
            failed = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            guide = null
            failed = if ((e as? ApiFailure)?.status == 429) w["many"] else w["failed"]
        }
    }
    val view = GuideLines.view(guide, sale, w)
    if (failed == null && view.lines.isEmpty()) return
    PriceGuidePanel(w, view, guide, failed, onUse) { nav.web(it) }
}

/** The price guide as it's drawn: its lines (the note quieter), the price it suggests, and the searches. Only draws (the screenshot "List an item, price guide" shows it). */
@Composable
fun PriceGuidePanel(w: GuideWords, view: GuideView, guide: PriceGuide?, failed: String?, onUse: (GuideUse) -> Unit, onLink: (String) -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(20.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(w["title"], style = T.title, modifier = Modifier.semantics { heading() })
        if (failed != null) {
            Text(failed, style = T.muted)
            return@Column
        }
        view.lines.forEach { line -> Text(line, style = if (line == w["note"]) T.small else T.body) }
        view.use?.let { u -> PillButton(u.label, { onUse(u) }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 44.dp) }
        if (guide?.hasSimilar == true) {
            guide.search?.let { s -> TextLink(w["forSaleLink"], { onLink(s) }) }
            guide.closed?.let { c -> TextLink(w["closedLink"], { onLink(c) }) }
        }
    }
}
