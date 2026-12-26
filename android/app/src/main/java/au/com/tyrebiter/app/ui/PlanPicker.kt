package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import au.com.tyrebiter.app.data.ListingPlan
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.PlanView
import au.com.tyrebiter.app.data.PriceTestLines
import au.com.tyrebiter.app.data.Plans
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.SellWords
import au.com.tyrebiter.app.data.payPlan
import au.com.tyrebiter.app.data.planView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.max

/**
 * How a listing is shown and paying for it from the balance (migrations 47 and 50), the website's ListingPlanPicker in
 * the app: a package and extras on the listing's own prices from the API, the subtitle, what's due, and paying. Before
 * it's live it goes live straight after paying; once it's live, a better package or more extras cost the difference.
 * The screen that holds it reads it again when it's back on screen (after topping up, say), so the balance is current.
 */
class PlanState(private val member: MemberSession, val w: SellWords, val lotId: Long, private val scope: CoroutineScope) {
    var view by mutableStateOf<PlanView?>(null)
        private set
    var loadProblem by mutableStateOf<String?>(null)
    var pkg by mutableStateOf("basic")
    var extras by mutableStateOf<List<String>>(emptyList())
    var subtitle by mutableStateOf("")
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)

    private val included: (String) -> List<String> = { w.included(it) }

    /** Shows the listing's view; the first time, what it already has is what's chosen. */
    fun show(v: PlanView) {
        if (view == null) {
            pkg = v.current.pkg
            extras = v.current.extras
            subtitle = v.subtitle.orEmpty()
        }
        view = v
        loadProblem = null
    }

    suspend fun load() {
        try {
            show(member.api.planView(lotId))
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            if (view == null) loadProblem = member.words(e)
        }
    }

    /** What they've chosen: on top of what it has once it's paid for or live (never less), else as chosen. */
    fun plan(v: PlanView): ListingPlan {
        val chosen = ListingPlan(pkg, extras)
        return if (v.status == "live" || v.hasPaid) Plans.merge(v.current, chosen, included) else Plans.clean(chosen, included)
    }

    fun price(v: PlanView): Double = Plans.price(plan(v), v.packagePrices, v.extraPrices, included)
    fun due(v: PlanView): Double = max(MemberWords.jsRound((price(v) - v.paid) * 100) / 100, 0.0)
    /** What the balance can't cover: while Autobiller's on (migration 133), a fee can take it below zero, as far as its room. */
    fun short(v: PlanView): Double = max(MemberWords.jsRound((due(v) - v.spendable) * 100) / 100, 0.0)
    fun showSub(v: PlanView): Boolean = Plans.has(plan(v), "subtitle", included)
    fun includes(pkg: String, extra: String): Boolean = extra in included(pkg)

    fun pick(key: String) {
        pkg = key
        problem = null
    }

    fun toggle(extra: String) {
        extras = if (extra in extras) extras - extra else extras + extra
        problem = null
    }

    /** Pays from the balance (how long it runs and the subtitle go with it), or saves only a live listing's new subtitle. */
    fun pay(onDone: (live: Boolean, message: String) -> Unit) {
        val v = view ?: return
        if (busy || !v.authenticated || short(v) > 0) return
        val live = v.status == "live"
        val plan = plan(v)
        val showSub = showSub(v)
        val subChanged = showSub && subtitle.trim() != v.subtitle.orEmpty().trim()
        val more = Plans.more(v.current, plan, included)
        if (live && !more && !subChanged) {
            problem = w.plan["nothingNew"]
            return
        }
        busy = true
        problem = null
        scope.launch {
            try {
                if (live && !more) {
                    member.api.call("POST", "/api/listing-fee/options", buildJsonObject { put("lotId", lotId); put("subtitle", subtitle) })
                    onDone(true, w.plan["subtitleSaved"])
                    return@launch
                }
                val sub: JsonElement = if (showSub) JsonPrimitive(subtitle) else JsonNull
                val options: JsonObject? = when {
                    live -> if (subChanged) buildJsonObject { put("subtitle", subtitle) } else null
                    v.asking -> buildJsonObject { put("subtitle", sub) }
                    else -> buildJsonObject { put("run_days", v.runDays ?: w.defaultRunDays); put("end_hour", v.endHour ?: w.defaultEndHour); put("subtitle", sub) }
                }
                val paid = member.api.payPlan(lotId, plan, options)
                when {
                    live -> onDone(true, w.plan["promoted"])
                    paid.live -> onDone(true, if (v.asking) w.done["liveLineAsking"] else w.done["liveLine"])
                    else -> onDone(false, SellLines.notLive(paid.liveError.orEmpty()))
                }
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
                load()
            } finally {
                busy = false
            }
        }
    }
}

/** The plan picker: draws [plan] and passes the taps back (the screen holding it reads it from the API). */
@Composable
fun PlanPicker(plan: PlanState, nav: Nav, covers: String = "", onDone: (live: Boolean, message: String) -> Unit) {
    val v = plan.view
    val problem = plan.loadProblem
    when {
        v != null -> PlanBody(plan, v, nav, covers, onDone)
        problem != null -> Notice(problem)
        else -> Loading()
    }
}

@Composable
private fun PlanBody(plan: PlanState, v: PlanView, nav: Nav, covers: String, onDone: (Boolean, String) -> Unit) {
    val w = plan.w
    val live = v.status == "live"
    val locked = live || v.hasPaid
    val chosen = plan.plan(v)
    val due = plan.due(v)
    val short = plan.short(v)
    val rank = { k: String -> Plans.packageKeys.indexOf(k).coerceAtLeast(0) }
    val packageName = w.packages.firstOrNull { it.key == chosen.pkg }?.name ?: chosen.pkg
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (!live && v.asking) Text(SellLines.planAskingLine(v.classifiedDays), style = T.small)
        Text(
            buildAnnotatedString {
                withStyle(T.title.toSpanStyle()) { append(w.plan["shown"]) }
                withStyle(T.muted.toSpanStyle()) { append(" " + SellLines.pricedFor(v.bandText.lowercase())) }
            },
        )
        // a price test (migration 145): the member's own prices, and why they differ
        PriceTestLines.line(v.test, w.priceTest)?.let { line ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(line, style = T.small.copy(color = C.ink))
                TextLink(w.priceTest["why"], { nav.go(Route.Help(PriceTestLines.helpAnchor(w.priceTest))) })
            }
        }
        w.packages.forEach { p ->
            val off = locked && rank(p.key) < rank(v.current.pkg)
            val on = chosen.pkg == p.key
            Column(
                Modifier.fillMaxWidth()
                    .background(if (on) C.blue.copy(alpha = 0.08f) else C.panel, RoundedCornerShape(18.dp))
                    .border(2.dp, if (on) C.blue else Color.Transparent, RoundedCornerShape(18.dp))
                    .clickable(enabled = !off, role = Role.RadioButton) { plan.pick(p.key) }
                    .semantics { selected = on }
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val alpha = if (off) 0.45f else 1f
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(p.name, style = T.title.copy(color = C.ink.copy(alpha = alpha)), modifier = Modifier.weight(1f))
                    Column(horizontalAlignment = Alignment.End) {
                        Text(MemberWords.moneyAuto(v.packagePrices[p.key] ?: 0.0), style = T.price.copy(color = C.ink.copy(alpha = alpha)))
                        PriceTestLines.usual(v.packagePrices[p.key] ?: 0.0, v.usualPackagePrices?.get(p.key), w.priceTest)?.let {
                            Text(it, style = T.small.copy(color = C.muted.copy(alpha = alpha)))
                        }
                    }
                }
                p.does.forEach { d -> Text("• $d", style = T.small.copy(color = C.muted.copy(alpha = alpha))) }
                if (v.current.pkg == p.key && v.hasPaid) Text(w.plan["yours"], style = T.label)
            }
        }
        Text(w.plan["extras"], style = T.title)
        w.extras.forEach { e ->
            val inPackage = plan.includes(chosen.pkg, e.key)
            val had = locked && Plans.has(v.current, e.key) { plan.w.included(it) }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                when {
                    inPackage -> Text("${e.name} · ${SellLines.included(packageName)}", style = T.strong.copy(color = C.muted))
                    had -> Text("${e.name} · ${w.plan["had"]}", style = T.strong.copy(color = C.muted))
                    else -> CheckRow("${e.name} · ${MemberWords.moneyAuto(v.extraPrices[e.key] ?: 0.0)}", e.key in plan.extras) { plan.toggle(e.key) }
                }
                if (!inPackage && !had) {
                    PriceTestLines.usual(v.extraPrices[e.key] ?: 0.0, v.usualExtraPrices?.get(e.key), w.priceTest)?.let {
                        Text(it, style = T.small.copy(color = C.ink), modifier = Modifier.padding(start = 34.dp))
                    }
                }
                Text(e.does, style = T.small, modifier = Modifier.padding(start = if (inPackage || had) 0.dp else 34.dp))
            }
        }
        if (plan.showSub(v)) {
            Field(
                w.plan["subtitle"], plan.subtitle, { plan.subtitle = it.take(w.subtitleMax) },
                hint = SellLines.subtitleHint(w.subtitleMax), placeholder = w.plan["subtitleExample"],
            )
        }
        Text(w.plan["noPromise"], style = T.small)
        Column(Modifier.fillMaxWidth().background(C.panel, RoundedCornerShape(18.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (v.paid > 0) {
                Row {
                    Text(w.plan["paid"], style = T.body.copy(color = C.muted), modifier = Modifier.weight(1f))
                    Text(MemberWords.moneyAuto(v.paid), style = T.body.copy(color = C.muted))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(SellLines.due(due), style = T.title, modifier = Modifier.weight(1f))
                Text(MemberWords.moneyAuto(due), style = T.price)
            }
            Text(w.plan["gst"], style = T.small)
        }
        if (!v.authenticated) {
            Text(w.plan["authenticate"], style = T.muted.copy(color = C.ink))
            PillButton(w.plan["topUp"], { nav.push(Route.Balance) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        } else if (short > 0) {
            Text("${SellLines.balanceShort(MemberWords.moneyAuto(v.balance))} ${w.plan["short"]}", style = T.muted.copy(color = C.ink))
            PillButton(w.plan["topItUp"], { nav.push(Route.Balance) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        } else if (due > v.balance && covers.isNotEmpty()) {
            // Autobiller (migration 133) lets this take the balance below zero: say so
            Text(covers, style = T.muted.copy(color = C.ink))
        }
        plan.problem?.let { Notice(it) }
        PillButton(
            if (plan.busy) w.plan["busy"] else SellLines.go(due, fromBalance = true, live = live), { plan.pay(onDone) }, Modifier.fillMaxWidth(),
            enabled = v.authenticated && short <= 0,
        )
        Spacer(Modifier.padding(bottom = 4.dp))
    }
}
