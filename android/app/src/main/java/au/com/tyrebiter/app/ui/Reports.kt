package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.BackgroundWords
import au.com.tyrebiter.app.data.ReportDoc
import au.com.tyrebiter.app.data.ReportRow
import au.com.tyrebiter.app.data.ReportSection
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.confirmReport
import au.com.tyrebiter.app.data.report
import au.com.tyrebiter.app.data.reportCertificate
import au.com.tyrebiter.app.data.reportPdf
import au.com.tyrebiter.app.data.reports
import au.com.tyrebiter.app.data.serviceInvoice
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The vehicle history reports a member has bought (migration 160; register section 114). One's bought on the website, in the
// phone's browser; it's read there or here, in the API's own words, the same as its PDF's. The rest of the words are the
// website's (shared.json "words.beforeYouBuy").

/** Every one they've bought, newest first. Back from Stripe's page in the phone's browser, the one that's just been paid for
 *  is recorded and opened. */
@Composable
fun ReportsScreen(route: Route.Reports, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val scope = rememberCoroutineScope()
    val w = shared.words.beforeYouBuy.reports
    var mine by remember { mutableStateOf<List<ReportRow>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var checking by rememberSaveable { mutableStateOf(route.session != null) }
    var problem by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            mine = member.api.reports()
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (x: Exception) {
            if (mine == null) failed = true
            member.words(x)
        }
    }
    LaunchedEffect(Unit) {
        val session = route.session
        if (session != null && checking) {
            val id = try {
                untilItsIn { member.api.confirmReport(session) }
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                problem = member.words(x)
                null
            }
            checking = false
            if (id != null) nav.push(Route.Report(id))
        }
        load()
    }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w["mine"], nav)
        Refreshable(::load) {
            ReportsContent(mine, failed, checking, problem, LocalAppConfig.current?.vehicle?.report != null, shared, nav) { scope.launch { load() } }
        }
    }
}

/** The list as it's drawn. */
@Composable
fun ReportsContent(mine: List<ReportRow>?, failed: Boolean, checking: Boolean, problem: String?, sold: Boolean, shared: Shared, nav: Nav, retry: () -> Unit = {}) {
    val w = shared.words.beforeYouBuy.reports
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        ScreenHead("${w["mine"]}.", w["mineLede"])
        if (checking) Filled(C.panel, Modifier.fillMaxWidth()) { Text(w["waiting"], style = T.body) }
        problem?.let { Notice(it) }
        when {
            mine == null && failed -> CantReach(retry)
            mine == null -> Loading()
            mine.isEmpty() -> if (!checking) Text(w["empty"], style = T.muted)
            else -> Column {
                mine.forEach { r ->
                    HorizontalDivider(color = C.line)
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button) { nav.push(Route.Report(r.id)) }.semantics(mergeDescendants = true) {}.padding(vertical = 14.dp)
                            .testTag("report-${r.id}"),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(r.what, style = T.strong)
                            BackgroundWords.day(r.at).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
                            if (r.sale.refunded) Text(shared.words.services["refunded"], style = T.small)
                        }
                        Tag(w.map("status")[r.status].orEmpty(), if (r.status == "ready") C.mint else C.panel)
                    }
                }
            }
        }
        if (sold) PillButton(w["emptyGo"], { nav.web("/history-report") }, Modifier.testTag("reports-buy"), kind = ButtonKind.Soft, height = 46.dp)
    }
}

/** One of them: while it's on its way it says so and looks again by itself, as long as it's on screen; one that couldn't be
 *  read says their money's been given back. */
@Composable
fun ReportScreen(id: String, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val w = shared.words.beforeYouBuy
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var doc by remember(id) { mutableStateOf<ReportDoc?>(null) }
    var missing by remember(id) { mutableStateOf(false) }
    var failed by remember(id) { mutableStateOf(false) }
    var asks by remember(id) { mutableIntStateOf(0) }
    /** How long it's been waited for here, in seconds. */
    var waited by rememberSaveable(id) { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(id, asks) {
        failed = false
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (doc == null || doc?.status == "waiting") {
                try {
                    doc = member.api.report(id)
                } catch (c: CancellationException) {
                    throw c
                } catch (x: Exception) {
                    // while one's on its way, an answer that didn't come is asked for again
                    if (x is ApiFailure && x.status == 404) missing = true else if (doc == null) { failed = true; member.words(x) }
                    if (missing || failed) return@repeatOnLifecycle
                }
                if (doc?.status != "waiting") break
                val pause = if (waited >= w.waitSeconds) 15 else 2
                delay(pause * 1_000L)
                waited += pause
            }
        }
    }

    /** One of its papers, in the phone's PDF viewer. */
    fun paper(name: String, get: suspend () -> ByteArray) {
        if (busy) return
        busy = true
        problem = null
        scope.launch {
            try {
                openPdf(context, get(), name)
            } catch (c: CancellationException) {
                throw c
            } catch (x: Exception) {
                problem = member.words(x)
            } finally {
                busy = false
            }
        }
    }
    val d = doc
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.reports["title"], nav)
        when {
            missing -> Empty(w.reports["notFound"], "", Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            d != null -> ReportContent(
                d, waited >= w.waitSeconds, busy, problem, shared, nav,
                pdf = { paper("tyrebiter-history-report-${id.take(8)}") { member.api.reportPdf(id) } },
                certificate = { paper("tyrebiter-ppsr-certificate-${id.take(8)}") { member.api.reportCertificate(id) } },
                invoice = { paper("tyrebiter-tax-invoice-${d.sale.ref}") { member.api.serviceInvoice(d.sale.id) } },
            )
            failed -> CantReach({ asks++ }, Modifier.padding(horizontal = Shape.gutter, vertical = 20.dp))
            else -> Loading()
        }
    }
}

/** A report as it's drawn (the screenshots draw one from the API's own answer). */
@Composable
fun ReportContent(
    d: ReportDoc, slow: Boolean, busy: Boolean, problem: String?, shared: Shared, nav: Nav, pdf: () -> Unit = {}, certificate: () -> Unit = {}, invoice: () -> Unit = {},
) {
    val w = shared.words.beforeYouBuy.reports
    val pay = shared.words.services
    val ready = d.status == "ready"
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(d.what, style = T.d3, modifier = Modifier.semantics { heading() })
            val day = if (ready) BackgroundWords.day(d.at) else ""
            Text(w["title"] + if (day.isEmpty()) "" else ", $day", style = T.muted)
        }
        if (ready) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(w["pdf"], pdf, Modifier.fillMaxWidth().testTag("report-pdf"), kind = ButtonKind.Dark, enabled = !busy, height = 48.dp)
                if (d.certificate) PillButton(w["certificate"], certificate, Modifier.fillMaxWidth().testTag("report-certificate"), kind = ButtonKind.Soft, enabled = !busy, height = 48.dp)
            }
            Column { d.sections.forEachIndexed { i, s -> ReportPart(s, first = i == 0) } }
            if (d.foot.isNotEmpty()) Text(d.foot, style = T.small)
        } else {
            Filled(C.panel, Modifier.fillMaxWidth().testTag("report-${d.status}")) { Text(w[if (d.status != "waiting") "failed" else if (slow) "slow" else "waiting"], style = T.body) }
        }
        problem?.let { Notice(it) }
        Column {
            d.lot?.let { lot -> TextLink(w["listing"], { nav.go(Route.Listing(lot)) }) }
            // one on a business's account is on its monthly invoice
            if (d.sale.how != "account") TextLink("${w["invoice"]} ${d.sale.ref}", { if (!busy) invoice() })
            if (d.sale.refunded) Text(pay["refunded"], style = T.muted)
        }
    }
}

/** One part of it: how it looks, what it's about and what it says, its details, and what to do about it. */
@Composable
private fun ReportPart(s: ReportSection, first: Boolean) {
    if (!first) HorizontalDivider(color = C.line)
    Row(Modifier.fillMaxWidth().padding(vertical = 18.dp).testTag("report-${s.key}"), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
        RecordMark(s.mark, Modifier.padding(top = 2.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(Modifier.semantics(mergeDescendants = true) { heading() }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(s.title, style = T.small)
                Text(s.says, style = T.title)
            }
            if (s.rows.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) { s.rows.forEach { r -> DetailLine(r.label, r.value) } }
            s.notes.forEach { Text(it, style = T.muted.copy(color = C.ink)) }
        }
    }
}
