package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.FavouriteState
import au.com.tyrebiter.app.data.MyQuestion
import au.com.tyrebiter.app.data.Shared
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** A short list, each line with a dot. */
@Composable
fun Bullets(lines: List<String>) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        lines.forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("•", style = T.body.copy(color = C.muted))
                Text(line, style = T.body)
            }
        }
    }
}

/** A soft grey box to write in (a question, a report, feedback). */
@Composable
fun WriteBox(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, placeholder: String = "", minLines: Int = 3, fill: Color = C.panel) {
    TextField(
        value = value, onValueChange = onChange, minLines = minLines,
        placeholder = if (placeholder.isEmpty()) null else ({ Text(placeholder, style = T.body.copy(color = C.muted)) }),
        textStyle = T.body, shape = RoundedCornerShape(Shape.field),
        colors = TextFieldDefaults.colors(
            focusedContainerColor = fill, unfocusedContainerColor = fill,
            focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue,
        ),
        modifier = modifier.fillMaxWidth().semantics { contentDescription = label },
    )
}

/** Ask the seller a question: the member's own questions and their answers, and the form. The answer shows for everyone. */
@Composable
fun QuestionBox(lotId: Long, open: Boolean, mine: List<MyQuestion>, shared: Shared, nav: Nav, asked: suspend () -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.buy.question
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<Say?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (mine.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(Shape.soft)).padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(w["mine"], style = T.strong)
                mine.forEach { q ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(q.question, style = T.body)
                        Text(q.answer ?: w["waiting"], style = T.muted)
                    }
                }
            }
        }
        if (open) {
            Text(w["label"], style = T.label)
            WriteBox(text, { text = it.take(600) }, w["label"], placeholder = w["placeholder"])
            Text(w["hint"], style = T.small)
            msg?.let { Notice(it.text, ok = it.ok) }
            PillButton(if (busy) "Sending…" else "Send question", {
                if (!member.signedIn) {
                    nav.signIn(Route.Listing(lotId))
                    return@PillButton
                }
                busy = true
                msg = null
                scope.launch {
                    try {
                        member.api.ask(lotId, text)
                        msg = Say(true, w["sent"])
                        text = ""
                        asked()
                    } catch (c: CancellationException) {
                        throw c
                    } catch (x: Exception) {
                        msg = Say(false, member.words(x))
                    } finally {
                        busy = false
                    }
                }
            }, enabled = !busy && text.trim().length >= 8, height = 48.dp)
        } else {
            Text(w["closed"], style = T.muted)
        }
    }
}

/**
 * "Add to Favourite Sellers": the member hears when this seller lists something new. Not shown on their own listings or
 * page. `state` is what's known (nothing yet: no button while it loads).
 */
@Composable
fun FavouriteSellerButton(name: String, state: FavouriteState?, shared: Shared, nav: Nav, hint: Boolean = false) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    var shown by remember(name, state) { mutableStateOf(state) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!member.signedIn) {
            HeartButton(false, shared) { nav.signIn(null) }
        } else {
            val s = shown
            if (s != null && !s.isSelf) {
                HeartButton(s.on, shared) {
                    if (busy) return@HeartButton
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            member.api.favourite(name, !s.on)
                            shown = s.copy(on = !s.on)
                        } catch (c: CancellationException) {
                            throw c
                        } catch (x: Exception) {
                            error = member.words(x)
                        } finally {
                            busy = false
                        }
                    }
                }
                when {
                    error != null -> Text(error.orEmpty(), style = T.small.copy(color = C.badInk))
                    s.on -> Text("We'll tell you when $name lists something new. Tap again to remove them.", style = T.small)
                    hint -> Text(shared.words.remind.favouriteHint, style = T.small)
                }
            }
        }
    }
}

@Composable
private fun HeartButton(on: Boolean, shared: Shared, onClick: () -> Unit) {
    Row(
        Modifier.heightIn(min = 44.dp).background(if (on) C.berry.copy(alpha = 0.18f) else C.panel, RoundedCornerShape(50))
            .clickable(role = Role.Button, onClick = onClick).semantics { selected = on }.padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(if (on) Ico.HeartOn else Ico.Heart, size = 18.dp)
        Text(shared.words.buy.lot[if (on) "favouriteOn" else "favourite"], style = T.strong)
    }
}

/** Report a concern about a listing to our team: signed-in members only. */
@Composable
fun ReportButton(lotId: Long, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val w = shared.words.buy.report
    var open by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    if (sent) {
        Text(w["sent"], style = T.small.copy(color = Tone.okInk))
    } else {
        Text(
            w["link"], style = T.label.copy(color = C.muted),
            modifier = Modifier.clickable(role = Role.Button) { if (member.signedIn) open = true else nav.signIn(Route.Listing(lotId)) }.padding(vertical = 6.dp),
        )
    }
    if (open) ReportDialog(lotId, shared, close = { open = false }) {
        open = false
        sent = true
    }
}

@Composable
private fun ReportDialog(lotId: Long, shared: Shared, close: () -> Unit, done: () -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.buy.report
    val kinds = w.list("kinds")
    var kind by remember { mutableStateOf(kinds.firstOrNull().orEmpty()) }
    var picking by remember { mutableStateOf(false) }
    var details by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    SheetDialog(w["title"], close) {
        Text(w["line"], style = T.body.copy(color = C.ink2))
        Text("What's the concern?", style = T.label)
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 52.dp).background(C.panel, RoundedCornerShape(Shape.field))
                    .clickable(role = Role.DropdownList) { picking = true }.padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(kind, style = T.body, modifier = Modifier.weight(1f))
                Glyph(Ico.Chevron, size = 16.dp, color = C.muted)
            }
            DropdownMenu(picking, { picking = false }) {
                kinds.forEach { k -> DropdownMenuItem({ Text(k, style = T.body) }, { kind = k; picking = false }) }
            }
        }
        Text("Details", style = T.label)
        WriteBox(details, { details = it }, "Details", minLines = 4)
        error?.let { Notice(it) }
        PillButton(if (busy) "Sending…" else "Send report", {
            busy = true
            error = null
            scope.launch {
                try {
                    member.api.report(lotId, kind, details)
                    done()
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    error = member.words(x)
                } finally {
                    busy = false
                }
            }
        }, Modifier.fillMaxWidth(), enabled = !busy)
        PillButton("Cancel", close, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** A favourite seller's state, read once for a member's page (on a listing it comes with the member's side of it). */
@Composable
fun rememberFavouriteState(name: String): FavouriteState? {
    val member = LocalMember.current
    var state by remember(name, member.signedIn) { mutableStateOf<FavouriteState?>(null) }
    LaunchedEffect(name, member.signedIn) {
        if (!member.signedIn) return@LaunchedEffect
        state = try {
            member.api.favouriteState(name) ?: FavouriteState()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            null
        }
    }
    return state
}
