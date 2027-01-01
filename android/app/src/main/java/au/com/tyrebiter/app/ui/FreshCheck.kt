package au.com.tyrebiter.app.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.LifecycleStartEffect
import au.com.tyrebiter.app.data.SecondStepCheck
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.freshCheck
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Showing it's them again, before something that matters is changed: how they log in, where their money goes, who can act for them
 * (the website's FreshCheck). The API says when, whichever screen or dialog the press was on, so the check opens over all of them;
 * once they have, the same press is made again by itself (TyrebiterApi.callBody).
 */
@Stable
class FreshAsk {
    var open by mutableStateOf(false)
        private set

    /** Somebody has the app in front of them. */
    internal var seen = false
    private val waiting = mutableListOf<CompletableDeferred<Boolean>>()

    /** Whether they showed it's them. Two presses at once are one check. Nobody looking at the app: no, and the API's refusal says
     *  what there is to do. */
    suspend fun ask(): Boolean = withContext(Dispatchers.Main.immediate) {
        if (!seen) return@withContext false
        val done = CompletableDeferred<Boolean>()
        waiting += done
        open = true
        try {
            done.await()
        } finally {
            // (the screen that asked has gone, and nothing else is waiting)
            waiting -= done
            if (waiting.isEmpty()) open = false
        }
    }

    fun over(ok: Boolean) {
        open = false
        waiting.toList().forEach { it.complete(ok) }
    }
}

/**
 * Their own second step, or a code to their email when they haven't one (POST /api/auth/fresh), over whatever's on screen. Closed
 * without it, and whatever they pressed isn't done.
 */
@Composable
fun FreshCheck(ask: FreshAsk, shared: Shared) {
    LifecycleStartEffect(ask) {
        ask.seen = true
        onStopOrDispose { ask.seen = false }
    }
    if (ask.open) FreshDialog(ask::over, shared)
}

@Composable
private fun FreshDialog(over: (Boolean) -> Unit, shared: Shared) {
    val member = LocalMember.current
    var check by remember { mutableStateOf<SecondStepCheck?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var start by remember { mutableIntStateOf(0) }
    // the ways they have, and a code sent when that's the first of them
    LaunchedEffect(start) {
        error = null
        check = null
        try {
            val asked = member.api.freshCheck()
            if (asked == null) over(true) else check = asked
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            error = member.words(x)
        }
    }
    SheetDialog("${shared.words.label("checkTitle")}.", close = { over(false) }) {
        FreshCheckBody(check, error, shared, start = { start++ }, restart = { why -> check = null; error = why }, over = over)
    }
}

/** The check as it's drawn (the screenshots draw it on its own). */
@Composable
fun FreshCheckBody(check: SecondStepCheck?, error: String?, shared: Shared, start: () -> Unit, restart: (String) -> Unit, over: (Boolean) -> Unit) {
    val w = shared.words
    Text(w.auth("freshLede"), style = T.body.copy(color = C.ink2))
    error?.let { Notice(it) }
    when {
        check != null -> SecondStep(check, shared, done = { over(true) }, restart = restart, bare = true)
        error != null -> PillButton(w.label("sendCode"), start, Modifier.fillMaxWidth(), kind = ButtonKind.Dark)
        else -> Loading()
    }
    PillButton(w.label("cancel"), { over(false) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
}
