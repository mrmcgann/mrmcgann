package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.FavouriteState
import au.com.tyrebiter.app.data.FeedbackRow
import au.com.tyrebiter.app.data.FeedbackSummary
import au.com.tyrebiter.app.data.MemberProfile
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.NotFound
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.Words
import kotlinx.coroutines.CancellationException

/**
 * A member's page: who they are on Tyrebiter (their member name), their feedback from the people they've traded with,
 * 20 at a time, and what they're selling now.
 */
@Composable
fun MemberProfileScreen(name: String, api: TyrebiterApi, shared: Shared, nav: Nav) {
    var page by remember(name) { mutableIntStateOf(1) }
    var state by remember(name) { mutableStateOf<Load<MemberProfile>>(Load.Loading) }
    var asks by remember { mutableIntStateOf(0) }
    LaunchedEffect(name, page, asks) {
        val clean = name.trim()
        state = if (clean.isEmpty() || clean.length > 40) Load.Missing else try {
            Load.Ready(api.member(clean, page))
        } catch (c: CancellationException) {
            throw c
        } catch (_: NotFound) {
            (state as? Load.Ready) ?: Load.Missing
        } catch (_: Exception) {
            (state as? Load.Ready) ?: Load.Failed
        }
    }
    OnRefresh { asks++ }
    val favourite = rememberFavouriteState(name)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar("", nav)
        when (val s = state) {
            Load.Loading -> Loading()
            Load.Failed -> CantReach({ asks++ }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            Load.Missing -> Empty("We can't find that member.", "They may have changed their member name, or it's spelt differently.", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp)) {
                PillButton("Go back", nav.back)
            }
            is Load.Ready<MemberProfile> -> MemberProfileContent(s.value, page, favourite, shared, nav) { page = it }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MemberProfileContent(m: MemberProfile, page: Int, favourite: FavouriteState?, shared: Shared, nav: Nav, turn: (Int) -> Unit) {
    val words = shared.words.feedback
    TwoColumns(
        rememberScrollState(), gap = 22.dp, modifier = Modifier.padding(top = 20.dp),
        first = {
            Column(Modifier.padding(horizontal = Shape.gutter), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Member", style = T.eyebrow.copy(color = C.grapeInk))
                Text(m.name, style = T.d2, modifier = Modifier.semantics { heading() })
                val facts = listOfNotNull(Words.sinceLine(m.since).ifEmpty { null }, shared.words.account.membership.label.takeIf { m.business },
                    "ID verified".takeIf { m.idVerified }, "Mobile verified".takeIf { m.mobileVerified })
                Text(facts.joinToString(" · "), style = T.muted)
                if (m.suspended) Notice("This member's account is suspended.") else FavouriteSellerButton(m.name, favourite, shared, nav, hint = true)
            }
        },
        side = {
            Filled(C.panel, Modifier.padding(horizontal = Shape.gutter).fillMaxWidth(), pad = PaddingValues(20.dp), gap = 12.dp) {
                Text(Words.feedbackLine(m.summary), style = T.h)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    words.ratings.forEach { r -> Tag("${r.label} ${count(m.summary, r.key)}", Tone.of(r.tone), ink = Tone.on(r.tone)) }
                }
                Text("Feedback is left by the other person after a sale on Tyrebiter, and anyone can reply once.", style = T.small)
                TextLink("How feedback works", { nav.open("/help#h-feedback") })
            }
            Column(Modifier.padding(horizontal = Shape.gutter), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (m.feedback.isEmpty()) Text(if (page > 1) "No feedback on this page." else "No feedback yet.", style = T.strong)
                m.feedback.forEach { f -> FeedbackCard(f, m.name, shared) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (page > 1) PillButton("Newer", { turn(page - 1) }, kind = ButtonKind.Soft, height = 44.dp)
                    if (m.feedback.size == 20) PillButton("Older", { turn(page + 1) }, kind = ButtonKind.Soft, height = 44.dp)
                }
            }
        },
        rest = {
            if (m.lots.isNotEmpty()) {
                Column(Modifier.padding(horizontal = Shape.gutter), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text("Selling now.", style = T.d3, modifier = Modifier.semantics { heading() })
                    CardGrid(rows = if (LocalAppWindow.current.side) 26.dp else 14.dp) { m.lots.forEach { lot -> LotCard(lot, shared, { nav.go(Route.Listing(it)) }, brand = false) } }
                }
            }
            Box(Modifier.heightIn(min = 40.dp))
        },
    )
}

private fun count(s: FeedbackSummary, key: String): Int = when (key) {
    "positive" -> s.positive
    "neutral" -> s.neutral
    "negative" -> s.negative
    else -> 0
}

@Composable
private fun FeedbackCard(f: FeedbackRow, name: String, shared: Shared) {
    val r = shared.words.feedback.rating(f.rating)
    val tone = r?.tone ?: "var(--panel2)"
    val from = if (f.fromRole == "buyer") "their buyer" else "their seller"
    val parts = listOfNotNull("From $from ${f.fromName.orEmpty()}", f.lotTitle, MemberWords.dateLong(f.createdAt))
    Filled(C.bg, Modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.soft)), pad = PaddingValues(16.dp), gap = 6.dp) {
        Tag(r?.label ?: f.rating, Tone.of(tone), ink = Tone.on(tone))
        Text(f.comment, style = T.body)
        Text(parts.joinToString(" · ") + if (f.editedAt != null) " (changed)" else "", style = T.small)
        f.reply?.let { reply ->
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("$name replied: ") }
                    append(reply)
                },
                style = T.muted.copy(color = C.ink),
            )
        }
    }
}
