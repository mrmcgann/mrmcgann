package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.FeeRefund
import au.com.tyrebiter.app.data.FellThrough
import au.com.tyrebiter.app.data.FellThroughView
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Refunds
import au.com.tyrebiter.app.data.WordSet
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The seller says the sale isn't going ahead (migration 142, the reference site's way), on the buyer's purchase: what the seller
 * says and what happens next, and the buyer's answer: "That's right, cancel it" (asked here first: it's cancelled
 * straight away) or "I still want it" ("I haven't agreed" for a sale the seller says they both agreed to cancel), in a few
 * words for our team. Once it's settled, how it ended. The website's purchase page and the iPhone app do the same.
 */
@Composable
fun FellThroughBox(problem: FellThroughView, total: Double, w: WordSet, answer: suspend (agree: Boolean, note: String) -> Unit) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val lines = FellThrough.buyerLines(problem, total, LocalNow.current(), w) ?: return
    var answering by remember(problem.id) { mutableStateOf<String?>(null) }
    var note by remember(problem.id) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun send(agree: Boolean) {
        if (busy) return
        if (!agree) FellThrough.noteProblem(note, FellThrough.ANSWER_MIN, w)?.let { error = it; return }
        busy = true
        error = null
        scope.launch {
            try {
                answer(agree, if (agree) "" else note.trim())
                answering = null
                note = ""
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                error = member.words(x)
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier.fillMaxWidth().background(if (lines.ask) C.sun else C.panel, RoundedCornerShape(Shape.soft)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(lines.title, style = T.title, modifier = Modifier.semantics { heading() })
        lines.lines.forEach { Text(it, style = T.body) }
        if (lines.ask) {
            when (answering) {
                "agree" -> Column(
                    Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(Shape.field)).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(w["agreeTitle"], style = T.strong)
                    Text(w["agreeLead"], style = T.body)
                    PillButton(if (busy) w["sending"] else w["agreeYes"], { send(true) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
                    PillButton(w["back"], { answering = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
                }
                "ahead" -> {
                    LongField(w["noteLabel"], note, { note = it.take(FellThrough.NOTE_MAX) })
                    PillButton(if (busy) w["sending"] else w["send"], { send(false) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !busy)
                    PillButton(w["back"], { answering = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !busy)
                }
                else -> {
                    PillButton(w["agree"], { error = null; answering = "agree" }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark)
                    PillButton(if (problem.reason == "agreed") w["notAgreed"] else w["stillWant"], { error = null; answering = "ahead" }, Modifier.fillMaxWidth(), kind = ButtonKind.White)
                }
            }
            error?.let { Notice(it) }
        }
    }
}

/** The member's refunds of our fees (migration 142), on the balance: where each went, why, and where it's written down
 *  (its adjustment note and the month's GST receipt are on the website, as the receipts are). */
@Composable
fun RefundsList(refunds: List<FeeRefund>, w: WordSet, web: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("${w["title"]}.", style = T.d3, modifier = Modifier.semantics { heading() })
        Text(w["lede"], style = T.muted)
        refunds.forEach { r ->
            Row(Modifier.fillMaxWidth()) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(r.what, style = T.strong)
                    Text("${Refunds.whereLine(r.to, r.status, w)} · ${MemberWords.day(r.at)}", style = if (r.status == "failed") T.small.copy(color = C.badInk) else T.small)
                    Text(Refunds.why(r.why, w), style = T.small)
                    Refunds.paper(r.note, r.receipt, r.invoice, w)?.let { Text(it.label, style = T.small.copy(color = C.ink)) }
                }
                Spacer(Modifier.width(8.dp))
                Text(MemberWords.money(r.amount, cents = true), style = T.strong)
            }
        }
        TextLink("See them on the website ›", { web("/account/balance#refunds") })
    }
}
