package au.com.tyrebiter.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.MessageWarning
import au.com.tyrebiter.app.data.ScamWords
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** What a message's warning is made of: its words, what "Report it" and "It's fine" do, and what's said when that doesn't go through. */
class Warnings(val words: ScamWords, val answer: suspend (id: Long, report: Boolean) -> String, val error: (Exception) -> String)

/** The app's own (TyrebiterApp); none in the screenshots unless one gives its own. */
val LocalWarnings = staticCompositionLocalOf<Warnings?> { null }

/**
 * Under a message that reads like a known scam (migration 186; register section 135), for whoever it was written to and nobody else: what it reads like, what
 * to do, and "Report it" or "It's fine". Whoever wrote it never hears of any of it. What they said stays in its place, and is read out as it changes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ScamWarning(warning: MessageWarning, modifier: Modifier = Modifier) {
    val at = LocalWarnings.current ?: return
    val w = at.words
    val lines = w.lines(warning.signs)
    if (lines.isEmpty()) return
    val scope = rememberCoroutineScope()
    var said by remember(warning.id) { mutableStateOf(if (warning.reported) "reported" else null) }
    var busy by remember(warning.id) { mutableStateOf(false) }
    var problem by remember(warning.id) { mutableStateOf<String?>(null) }
    val answer = { report: Boolean ->
        busy = true
        problem = null
        scope.launch {
            try {
                said = at.answer(warning.id, report)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                problem = at.error(e)
            }
            busy = false
        }
        Unit
    }
    if (said == "fine") {
        Said(w.saidFine, T.small.copy(color = C.muted), modifier)
        return
    }
    Filled(C.sunSoft, modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(14.dp), gap = 8.dp) {
        Text(w.head, style = T.strong, modifier = Modifier.semantics { heading() })
        lines.forEach { Text(it, style = T.body) }
        if (said == "reported") {
            Said(w.reported, T.strong)
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                PillButton(w.report, { answer(true) }, kind = ButtonKind.Dark, enabled = !busy, height = 48.dp)
                PillButton(w.fine, { answer(false) }, kind = ButtonKind.White, enabled = !busy, height = 48.dp)
            }
            Text(w.why, style = T.small)
        }
        problem?.let { Notice(it) }
    }
}
