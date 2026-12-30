package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CarValue
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.ListingStart
import au.com.tyrebiter.app.data.PlateValue
import au.com.tyrebiter.app.data.SearchWords
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ValueAsk
import au.com.tyrebiter.app.data.ValueView
import au.com.tyrebiter.app.data.ValueWords
import au.com.tyrebiter.app.data.carValue
import au.com.tyrebiter.app.data.valuePlate
import java.time.ZoneOffset
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// Value my car (migration 161; register section 115), as the website's /value-my-car has it: selling or buying, what it is,
// and what ones like it are worth, as a lower, middle and higher price, with where they come from; then what changes it and
// what to do next. By make, model, year and kilometres it's anyone's to ask; by number plate, while a valuer's connected, a
// member's who's authenticated.

/** What's asked and what came back, kept while the phone turns. */
class ValueModel(private val member: MemberSession, private val words: ValueWords) : ViewModel() {
    private var opened: String? = null
    var ask by mutableStateOf(ValueAsk())
    var byPlate by mutableStateOf(false)
    var plate by mutableStateOf("")
    var state by mutableStateOf("")
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    /** What was asked by its make and model, and what came back; and a number plate's answer. */
    var worth by mutableStateOf<Pair<ValueAsk, CarValue>?>(null)
    var valued by mutableStateOf<PlateValue?>(null)
    var failed by mutableStateOf(false)
    var off by mutableStateOf(false)
    /** Goes up with each answer they asked for, so it's gone to. */
    var answers by mutableIntStateOf(0)

    /** Opens what the link asks for, once: answered straight away when it says enough. */
    fun open(route: Route.Value, search: SearchWords, year: Int) {
        if (opened == route.key) return
        opened = route.key
        ask = ValueAsk.from(route.query, words, search, year)
        if (ask.ready) look(told = false)
    }

    fun change(next: ValueAsk) {
        ask = next
        problem = null
    }

    fun go() {
        if (busy) return
        problem = null
        if (byPlate) lookUp() else if (ask.ready) look(told = true) else problem = words.page["need"]
    }

    /** The answer they asked for, asked for again (never a number plate's: each of those costs us). */
    fun again() { if (!busy && !byPlate && (worth != null || failed) && ask.ready) look(told = false) }

    private fun look(told: Boolean) {
        val asked = ask.copy(km = ValueWords.km(ask.km))
        busy = true
        failed = false
        viewModelScope.launch {
            try {
                worth = asked to member.api.carValue(asked)
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                worth = null
                // switched off (404), or it didn't come back
                if ((e as? ApiFailure)?.status == 404) off = true else failed = true
            }
            busy = false
            if (told) answers++
        }
    }

    /** One by its number plate: asked in the request, never an address. */
    private fun lookUp() {
        busy = true
        viewModelScope.launch {
            try {
                valued = member.api.valuePlate(plate, state, ask.km)
                answers++
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                valued = null
                problem = member.words(e)
            }
            busy = false
        }
    }
}

@Composable
fun ValueScreen(route: Route.Value, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val model = viewModel(key = "value") { ValueModel(member, shared.words.value) }
    val year = LocalNow.current().atOffset(ZoneOffset.ofHours(10)).year
    LaunchedEffect(route.key) { model.open(route, shared.words.search, year) }
    OnRefresh(model::again)
    ValueContent(model, shared, nav)
}

/** Value my car as it's drawn (the screenshots draw it from the API's own answers). */
@Composable
fun ValueContent(model: ValueModel, shared: Shared, nav: Nav) {
    val w = shared.words.value
    val member = LocalMember.current
    val config = LocalAppConfig.current?.value
    val year = LocalNow.current().atOffset(ZoneOffset.ofHours(10)).year
    val kind = w.kind(model.ask.cat)
    val off = model.off || config?.on == false
    val answer = remember { BringIntoViewRequester() }
    // on to the answer once it's there: a phone has it under the form
    LaunchedEffect(model.answers) { if (model.answers > 0) runCatching { answer.bringIntoView() } }
    val inside = Modifier.padding(horizontal = Shape.gutter)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.page["name"], nav)
        TwoColumns(
            rememberScrollState(), gap = 24.dp, modifier = Modifier.padding(top = 4.dp),
            first = {
                Column(inside, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        buildAnnotatedString {
                            append(kind.title.removeSuffix(w.page["worth"]))
                            withStyle(SpanStyle(fontFamily = Fraunces, color = C.blue)) { append(w.page["worth"]) }
                        },
                        style = T.d2, modifier = Modifier.semantics { heading() },
                    )
                    // by number plate it takes a member, and its prices aren't ours
                    Text(if (model.byPlate) w.plate["lede"] else w.page["lede"], style = T.muted)
                }
                if (off) Empty(w.page["off"], "", inside.testTag("value-off")) else ValueForm(model, w, kind, config?.plates == true, year, shared, nav, inside)
            },
            side = {
                val shown = if (off) null else if (model.byPlate) model.valued?.let { Shown(w.view(it), it.start, it.search(false), it.search(true)) }
                    else model.worth?.takeIf { it.second.why == null }?.let { (ask, v) -> Shown(w.view(v, ask, year), ask.start, v.search, v.closed) }
                when {
                    shown != null -> {
                        Worth(shown.view, w, w.plate["isnt"].takeIf { model.byPlate } ?: w.page["isnt"], inside.bringIntoViewRequester(answer))
                        Next(shown, model.ask.buying, w, nav, inside)
                    }
                    !off && !model.byPlate && model.failed -> Empty(w.page["failed"], "", inside.bringIntoViewRequester(answer).testTag("value-failed"))
                    // before anything's asked, beside the form: the kind of thing it is, on its own colour
                    LocalAppWindow.current.paired -> shared.category(kind.key)?.let { c ->
                        Box(inside.fillMaxWidth().background(backdrop(c.backdrop), RoundedCornerShape(Shape.card)).padding(horizontal = 26.dp, vertical = 72.dp), contentAlignment = Alignment.Center) {
                            CarArt(c.silhouette, Modifier.fillMaxWidth().aspectRatio(ART))
                        }
                    }
                }
            },
            rest = {
                Column(inside.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text(w.page["changes"], style = T.d3, modifier = Modifier.semantics { heading() })
                    CardGrid(min = 250.dp, gap = 28.dp, most = 2) {
                        Points(w.page["more"], w.more)
                        Points(w.page["less"], w.less)
                    }
                }
            },
        )
    }
}

/** What's shown, and where to go from it: a listing started with it, ones like it for sale, and what they sold for. */
private class Shown(val view: ValueView, val start: ListingStart, val search: String?, val closed: String?)

/** What it is: selling or buying, by its make and model or its number plate, then the button. */
@Composable
private fun ValueForm(model: ValueModel, w: ValueWords, kind: ValueWords.Kind, plates: Boolean, year: Int, shared: Shared, nav: Nav, modifier: Modifier) {
    val p = w.page
    val ask = model.ask
    val search = shared.words.search
    Filled(C.panel, modifier.fillMaxWidth(), round = Shape.card, pad = PaddingValues(18.dp), gap = 18.dp) {
        Choice(p["why"]) { ChipWrap(listOf(false to p["selling"], true to p["buying"]), ask.buying) { model.change(ask.copy(buying = it)) } }
        if (plates) ChipWrap(listOf(false to w.plate["byDetails"], true to w.plate["byPlate"]), model.byPlate, Modifier.testTag("value-by")) { model.byPlate = it; model.problem = null }
        if (model.byPlate) {
            PlateForm(model, w, shared, nav)
        } else {
            Choice(p["what"]) {
                ChipWrap(w.kinds.map { it.key to it.label }, kind.key) { k -> if (k != ask.cat) model.change(ValueAsk(k, year = ask.year, km = if (w.kind(k).km) ask.km else "", buying = ask.buying)) }
            }
            CardGrid(min = 180.dp, gap = 14.dp, rows = 14.dp, most = 2) {
                Pick(p["make"], ValueWords.makes(kind.key, search), ask.make, "value-make") { m ->
                    model.change(ask.copy(make = m, model = ask.model.takeIf { it in ValueWords.models(m, kind.key, search) }.orEmpty()))
                }
                Pick(p["model"], ValueWords.models(ask.make, kind.key, search), ask.model, "value-model") { model.change(ask.copy(model = it)) }
                Pick(p["year"], ValueWords.years(year), ask.year, "value-year") { model.change(ask.copy(year = it)) }
                if (kind.km) Kilometres(model, p["km"], p["kmHint"])
            }
        }
        model.problem?.let { Notice(it, Modifier.testTag("value-problem").semantics { liveRegion = LiveRegionMode.Assertive }) }
        if (!model.byPlate || LocalMember.current.profile?.authenticated == true) {
            PillButton(
                if (model.busy) (if (model.byPlate) w.plate["loading"] else p["loading"]) else if (model.byPlate) w.plate["go"] else p["go"],
                model::go, Modifier.fillMaxWidth().testTag("value-go"), enabled = !model.busy,
            )
        }
    }
}

/** By its number plate: for a member who's authenticated; it costs us each time, so they have a few each. */
@Composable
private fun PlateForm(model: ValueModel, w: ValueWords, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    when {
        !member.signedIn -> PillButton(w.plate["logIn"], { nav.signIn(null) }, Modifier.fillMaxWidth().testTag("value-login"))
        member.profile?.authenticated != true -> Filled(C.sun, Modifier.fillMaxWidth().testTag("value-topup"), round = 18.dp, pad = PaddingValues(16.dp), gap = 6.dp) {
            Text(w.topUp(member.minTopup), style = T.body)
            TextLink(w.plate["topUpGo"], { nav.go(Route.Balance) }, colour = C.brightLink)
        }
        else -> {
            CardGrid(min = 180.dp, gap = 14.dp, rows = 14.dp, most = 2) {
                Field(w.plate["plate"], model.plate, { model.plate = it.take(12) }, kind = FieldKind.Plate)
                Choice(w.plate["state"], 6.dp) {
                    SelectBox(w.plate["state"], STATES.map { FilterOption(it, shared.words.background.place(it).removePrefix("the ")) }, model.state) { model.state = it }
                }
            }
            Kilometres(model, w.page["km"], w.page["kmHint"])
            Text(w.notes.joinToString(" "), style = T.small)
        }
    }
}

private val STATES = listOf("QLD", "NSW", "VIC", "SA", "WA", "TAS", "ACT", "NT")

@Composable
private fun Choice(label: String, gap: Dp = 8.dp, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
        Text(label, style = T.label)
        content()
    }
}

@Composable
private fun Pick(label: String, options: List<String>, chosen: String, tag: String, pick: (String) -> Unit) =
    Choice(label, 6.dp) { SelectBox(label, options.map { FilterOption(it, it) }, chosen, Modifier.testTag(tag), pick = pick) }

@Composable
private fun Kilometres(model: ValueModel, label: String, hint: String) =
    Field(label, model.ask.km, { model.change(model.ask.copy(km = it.take(10))) }, hint = hint, kind = FieldKind.Number)

/** What it's worth: the middle price big, the other two at the ends of a line with the middle marked on it, and where they
 *  come from; or that too few have sold to say. */
@Composable
private fun Worth(v: ValueView, w: ValueWords, isnt: String, modifier: Modifier) {
    val prices = v.prices
    Filled(if (prices == null) C.panel else C.sun, modifier.fillMaxWidth().testTag("value-answer").semantics { liveRegion = LiveRegionMode.Polite }, round = Shape.card, pad = PaddingValues(24.dp), gap = 14.dp) {
        // "84,000 km" stays on one line
        Text(v.what.replace(" km", "\u00a0km"), style = T.h, modifier = Modifier.semantics { heading() })
        if (prices != null) {
            Column(Modifier.semantics(mergeDescendants = true) {}) {
                // a boat's can be a longer one: smaller, never cut
                Text(prices.mid, style = T.d2.copy(lineHeight = 62.sp, letterSpacing = (-0.05).em), autoSize = TextAutoSize.StepBased(30.sp, 60.sp, 2.sp), maxLines = 1)
                Text(w.page["mid"], style = T.label)
            }
            BoxWithConstraints(Modifier.fillMaxWidth().height(26.dp).clearAndSetSemantics {}, contentAlignment = Alignment.CenterStart) {
                Box(Modifier.fillMaxWidth().height(12.dp).background(C.ink.copy(alpha = 0.16f), RoundedCornerShape(50)))
                Box(Modifier.offset(x = maxWidth * (prices.mark / 100f) - 13.dp).size(26.dp).background(C.sun, CircleShape), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(16.dp).background(C.ink, CircleShape))
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                End(prices.low, w.page["low"], TextAlign.Start)
                End(prices.high, w.page["high"], TextAlign.End)
            }
        }
        v.lines.forEach { Text(it, style = T.body) }
        if (prices != null) Text(isnt, style = T.small.copy(color = C.ink2))
    }
}

@Composable
private fun End(price: String, label: String, align: TextAlign) {
    Column(Modifier.semantics(mergeDescendants = true) {}, horizontalAlignment = if (align == TextAlign.End) Alignment.End else Alignment.Start) {
        Text(price, style = T.h.copy(fontSize = 24.sp, lineHeight = 28.sp), textAlign = align)
        Text(label, style = T.label, textAlign = align)
    }
}

/** What to do next: start a listing with it, or look at ones like it and have one checked. */
@Composable
private fun Next(s: Shown, buying: Boolean, w: ValueWords, nav: Nav, modifier: Modifier) {
    val p = w.page
    val vehicle = LocalAppConfig.current?.vehicle
    Filled(C.panel, modifier.fillMaxWidth().testTag("value-next"), round = Shape.card, pad = PaddingValues(20.dp), gap = 10.dp) {
        Text(p[if (buying) "buyTitle" else "sellTitle"], style = T.h, modifier = Modifier.semantics { heading() })
        Text(p[if (buying) "buyLine" else "sellLine"], style = T.body)
        if (buying) s.search?.let { PillButton(p["buyGo"], { nav.open(it) }, Modifier.padding(top = 4.dp)) }
        else PillButton(p["sellGo"], { nav.go(Route.ListItem(start = s.start.query)) }, Modifier.padding(top = 4.dp).testTag("value-start"))
        // each as tall as a finger already, so they sit against each other
        Column {
            if (!buying) {
                TextLink("${p["fees"]} ›", { nav.web("/sell#fees") })
                s.search?.let { TextLink("${p["buyGo"]} ›", { nav.open(it) }) }
            }
            s.closed?.let { TextLink("${p["closed"]} ›", { nav.open(it) }) }
            if (buying && vehicle?.inspections == true) TextLink("${p["inspect"]} ›", { nav.go(Route.Inspections()) })
            if (buying && vehicle?.report != null) TextLink("${p["report"]} ›", { nav.web("/history-report") })
        }
    }
}

@Composable
private fun Points(title: String, points: List<String>) {
    Column {
        Text(title, style = T.title, modifier = Modifier.padding(bottom = 8.dp).semantics { heading() })
        points.forEach {
            HorizontalDivider(color = C.line)
            Text(it, style = T.body, modifier = Modifier.padding(vertical = 12.dp))
        }
    }
}
