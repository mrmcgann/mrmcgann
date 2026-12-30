package au.com.tyrebiter.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.CardLot
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.FinanceLines
import au.com.tyrebiter.app.data.FinanceWords
import au.com.tyrebiter.app.data.Listing
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.Partner
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.TyrebiterApi
import au.com.tyrebiter.app.data.linkLot
import au.com.tyrebiter.app.data.partners
import au.com.tyrebiter.app.data.priceOf
import au.com.tyrebiter.app.data.sendLead
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The website's num(): the digits and points in what's typed, as a number (nothing usable is 0). */
fun typedNumber(s: String): Double = s.filter { it in '0'..'9' || it == '.' }.toDoubleOrNull() ?: 0.0

/** The website's shown(): what's typed as the number it is, grouped the Australian way ("25,000"). */
fun shownNumber(s: String): String {
    var out = MemberWords.localeNumber(typedNumber(s), 3)
    if (!out.contains('.')) return out
    out = out.trimEnd('0')
    return out.trimEnd('.')
}

/** What's typed, digits only, at most [most] of them (a year, a postcode). */
fun digitsOnly(s: String, most: Int = 4): String = s.filter { it in '0'..'9' }.take(most)

private fun money(n: Double) = MemberWords.money(n, cents = false)

/**
 * The finance calculator's figures and the insurance form's, kept while the screen is on the stack (a ViewModel, so a
 * listing opened from it and back keeps them). Each starts once: the price from the listing or the link, the rate at the
 * lowest advertised one, the make, model and year from the listing or the link.
 */
class PartnerForm : ViewModel() {
    var price by mutableStateOf("25000")
    var deposit by mutableStateOf("0")
    var years by mutableIntStateOf(5)
    var balloonPct by mutableIntStateOf(0)
    var freq by mutableStateOf("weekly")
    var rate by mutableStateOf("9")
    var make by mutableStateOf("")
    var model by mutableStateOf("")
    var year by mutableStateOf("")
    var postcode by mutableStateOf("")
    var cover by mutableStateOf("")
    private var priced = false
    private var rated = false
    private var named = false

    fun seedPrice(lot: CardLot?, link: String?) {
        if (priced) return
        priced = true
        price = MemberWords.plain(FinanceLines.startPrice(lot?.priceOf(), link))
    }

    fun seedRate(lowest: Double?) {
        if (rated || lowest == null) return
        rated = true
        rate = MemberWords.plain(lowest)
    }

    fun seedVehicle(lot: CardLot?, make: String?, model: String?, year: String?) {
        if (named) return
        named = true
        this.make = lot?.make?.ifEmpty { null } ?: make.orEmpty()
        this.model = lot?.model?.ifEmpty { null } ?: model.orEmpty()
        this.year = lot?.year?.takeIf { it != 0 }?.toString() ?: year.orEmpty()
    }

    val amount: Double get() = maxOf(0.0, typedNumber(price) - typedNumber(deposit))
    val balloon: Double get() = MemberWords.jsRound(amount * balloonPct / 100)
    val months: Double get() = years * 12.0
}

/** The lowest advertised rate among the lenders, which the calculator starts at. */
private fun lowest(list: List<Partner>): Partner? = list.filter { it.rateFrom != null }.minByOrNull { it.rateFrom ?: 0.0 }

/**
 * Finance (the website's /finance): a repayment calculator, then the lenders we compare side by side, each with its
 * comparison rate beside its rate and the law's warning, a link to check your rate (their site, through /go) and "Ask
 * them to call me". From a listing it starts at the listing's asking price, Buy Now price or current bid; else at the
 * link's price or $25,000. The lenders are the API's; the words are the websites' (shared.json "finance").
 */
@Composable
fun FinanceScreen(route: Route.Finance, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val form = viewModel(key = route.key) { PartnerForm() }
    val partners = viewModel(key = "partners:finance") { LoadModel { api.partners().filter { it.kind == "finance" } } }
    val lotLoad = viewModel(key = "lot-card:${route.lot}") { LoadModel { route.lot?.let { api.lot(it).bundle.lot } } }
    val list by partners.state.collectAsState()
    val lotState by lotLoad.state.collectAsState()
    val lot = (lotState as? Load.Ready)?.value
    OnRefresh {
        partners.reload()
        lotLoad.reload()
    }
    LaunchedEffect(lotState) { if (lotState !is Load.Loading) form.seedPrice(lot, route.price) }
    LaunchedEffect(list) { (list as? Load.Ready)?.value?.let { form.seedRate(lowest(it)?.rateFrom) } }
    FinanceContent(lot, (list as? Load.Ready)?.value, list is Load.Failed || list is Load.Missing, form, shared.words.finance, nav, partners::reload)
}

/** Finance as it's drawn (the screenshots draw it from the API's own partners). */
@Composable
fun FinanceContent(lot: CardLot?, lenders: List<Partner>?, failed: Boolean, form: PartnerForm, w: FinanceWords, nav: Nav, retry: () -> Unit = {}) {
    var asking by remember { mutableStateOf<Partner?>(null) }
    val r = FinanceLines.loan(form.amount, typedNumber(form.rate), form.months, form.freq, form.balloon)
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.page("title"), nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(w.page("eyebrow"), style = T.eyebrow.copy(color = C.blue))
                Text(w.page("heading"), style = T.d2, modifier = Modifier.semantics { heading() })
                Text(w.page("lede"), style = T.muted)
            }
            if (lot != null) ListingNotice(w.page("listingLabel"), lot, FinanceLines.listing(lot.id, (lot.buyNowPrice ?: 0.0) != 0.0, lot.isAsking, lot.priceType), nav)
            Panel {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    MoneyField(w.page("price"), w.page("priceLabel"), form.price) { form.price = it }
                    MoneyField(w.page("deposit"), w.page("depositLabel"), form.deposit) { form.deposit = it }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(w.page("term"), style = T.label)
                        ChipWrap(w.terms.map { it to FinanceLines.years(it) }, form.years) { form.years = it }
                    }
                    Field(w.page("rate"), form.rate, { form.rate = it }, hint = FinanceLines.rateHint(lenders?.let(::lowest) != null), kind = FieldKind.Decimal)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(w.page("balloon"), style = T.label)
                        SelectBox(
                            w.page("balloon"),
                            w.balloons.map { b -> FilterOption(b.toString(), if (b == 0) w.page("balloonNone") else "$b% (${money(MemberWords.jsRound(form.amount * b / 100))})") },
                            form.balloonPct.toString(),
                        ) { form.balloonPct = it.toIntOrNull() ?: 0 }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(w.page("repayments"), style = T.label)
                        ChipWrap(w.freqs.map { it to it.replaceFirstChar { c -> c.uppercaseChar() } }, form.freq) { form.freq = it }
                    }
                }
            }
            // the estimate, on the dark box: the repayment big, then what's borrowed, the interest, any balloon and the total
            Filled(C.night, Modifier.fillMaxWidth(), pad = PaddingValues(22.dp), gap = 8.dp) {
                Text(w.page("result"), style = T.label.copy(color = Color.White.copy(alpha = 0.7f)))
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(money(MemberWords.jsRound(r.perPeriod)), style = T.d2.copy(fontSize = 48.sp, lineHeight = 50.sp, letterSpacing = (-2).sp, color = Color.White))
                    Text("/${w.freqLabel[form.freq].orEmpty()}", style = T.title.copy(color = Color.White.copy(alpha = 0.75f)), modifier = Modifier.padding(bottom = 6.dp))
                }
                Column {
                    ResultRow(w.page("borrowed"), money(form.amount))
                    ResultRow(FinanceLines.interest(form.years), money(MemberWords.jsRound(r.totalInterest)))
                    if (form.balloon > 0) ResultRow(w.page("balloonEnd"), money(form.balloon))
                    ResultRow(w.page("total"), money(MemberWords.jsRound(r.totalPaid)), last = true)
                }
                Text(w.page("estimate"), style = T.small.copy(color = Color.White.copy(alpha = 0.7f)))
            }
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(w.page("compare"), style = T.d3, modifier = Modifier.semantics { heading() })
                when {
                    lenders == null && failed -> CantReach(retry)
                    lenders == null -> Loading()
                    lenders.isEmpty() -> Empty(w.page("empty"), w.page("emptySub"))
                    else -> lenders.forEach { p -> Lender(p, lot, form, w, nav) { asking = p } }
                }
            }
            Important(w.page("importantTitle")) {
                w.important.getOrNull(0)?.let { Text(it, style = T.small) }
                w.important.getOrNull(1)?.let { line ->
                    Text(buildAnnotatedString {
                        append("$line ")
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(w.warning) }
                    }, style = T.small)
                }
                Text("${w.referrer["finance"].orEmpty()} ${w.page("notEvery")}", style = T.small)
            }
        }
    }
    asking?.let { p ->
        LeadDialog(p, "finance", lot?.id, financeDetails(form), lot?.let { FinanceLines.listingFor(it.id, it.title) }, w = w, nav = nav) { asking = null }
    }
}

/** What's sent with "Ask them to call me": the loan, as the calculator has it. */
private fun financeDetails(form: PartnerForm) = JsonObject(
    mapOf(
        "amount" to JsonPrimitive(form.amount), "deposit" to JsonPrimitive(typedNumber(form.deposit)), "term_months" to JsonPrimitive(form.months),
        "balloon" to JsonPrimitive(form.balloon), "frequency" to JsonPrimitive(form.freq),
    ),
)

@Composable
private fun ResultRow(label: String, value: String, last: Boolean = false) {
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, style = T.muted.copy(color = Color.White.copy(alpha = 0.7f)), modifier = Modifier.padding(end = 12.dp))
            Text(value, style = T.strong.copy(color = Color.White))
        }
        if (!last) HorizontalDivider(color = Color.White.copy(alpha = 0.14f))
    }
}

/** A money box: its label, then "$" and the amount, grouped as it's typed. */
@Composable
private fun MoneyField(label: String, description: String, value: String, onChange: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = T.label)
        TextField(
            value = shownNumber(value), onValueChange = onChange, singleLine = true,
            prefix = { Text("$", style = T.strong.copy(color = C.muted)) },
            textStyle = T.body, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            shape = RoundedCornerShape(Shape.field),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = C.soft, unfocusedContainerColor = C.soft, focusedIndicatorColor = Color.Transparent,
                unfocusedIndicatorColor = Color.Transparent, cursorColor = C.blue, focusedTextColor = C.ink, unfocusedTextColor = C.ink,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).semantics { contentDescription = description },
        )
    }
}

/** The listing a page is for: its title a link back to it, and what the page does with it. */
@Composable
private fun ListingNotice(label: String, lot: CardLot, line: String, nav: Nav) {
    Filled(C.sun, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(horizontal = 18.dp, vertical = 14.dp)) {
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("$label ") }
                withLink(LinkAnnotation.Clickable("lot", TextLinkStyles(SpanStyle(color = C.brightLink, fontWeight = FontWeight.Bold))) { nav.go(Route.Listing(lot.id)) }) { append(lot.title) }
                append(" $line")
            },
            style = T.muted.copy(color = C.ink),
        )
    }
}

/** A partner's card: its name, what it says about itself, and whether it pays to be shown first. */
@Composable
private fun PartnerHead(p: Partner, sponsored: String) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(p.name, style = T.h, modifier = Modifier.semantics { heading() })
            FinanceLines.about(p).takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small) }
        }
        if (p.sponsored) Tag(sponsored, C.panel)
    }
}

/** A partner's card, white with a soft grey edge. */
@Composable
fun PartnerCard(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, C.line, RoundedCornerShape(Shape.card)).padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) { content() }
}

/** Check your rate or get a quote (their own site, through /go), and "Ask them to call me": one above the other on a phone. */
@Composable
private fun PartnerActions(p: Partner, quote: String, call: String, link: () -> String, nav: Nav, ask: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (p.referralUrl != null) PillButton(quote, { nav.web(link()) }, Modifier.fillMaxWidth(), height = 46.dp)
        if (p.acceptsLeads) PillButton(call, ask, Modifier.fillMaxWidth(), kind = if (p.referralUrl != null) ButtonKind.Soft else ButtonKind.Blue, height = 46.dp)
    }
}

@Composable
private fun Lender(p: Partner, lot: CardLot?, form: PartnerForm, w: FinanceWords, nav: Nav, ask: () -> Unit) {
    val na = w.page("na")
    val est = p.rateFrom?.let { FinanceLines.loan(form.amount, it, form.months, form.freq, form.balloon, p.establishmentFee ?: 0.0, p.monthlyFee ?: 0.0) }
    val cells = listOf(
        w.page("rateFrom") to (p.rateFrom?.let { "${MemberWords.plain(it)}% p.a." } ?: na),
        w.page("comparison") to (p.comparisonRate?.let { "${MemberWords.plain(it)}% p.a.*" } ?: na),
        FinanceLines.perPeriod(form.freq) to (est?.let { money(MemberWords.jsRound(it.perPeriod)) } ?: na),
        w.page("fees") to FinanceLines.fees(p),
    )
    PartnerCard {
        PartnerHead(p, w.page("sponsored"))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            cells.chunked(2).forEach { pair ->
                EqualRow(across = 2) {
                    pair.forEach { (label, value) ->
                        Filled(
                            C.panel, Modifier.heightIn(min = 58.dp).semantics(mergeDescendants = true) {},
                            round = 16.dp, pad = PaddingValues(horizontal = 14.dp, vertical = 10.dp), gap = 2.dp,
                        ) {
                            Text(label, style = T.label.copy(fontSize = 12.sp, color = C.muted))
                            Text(value, style = T.price)
                        }
                    }
                }
            }
        }
        if (!FinanceLines.fits(p, form.amount, form.months)) Text(FinanceLines.outside(FinanceLines.range(p)), style = T.small)
        PartnerActions(p, w.page("check"), w.page("call"), { FinanceLines.financeLink(p.slug, form.amount, form.months, lot?.linkLot()) }, nav, ask)
        val small = (if (p.comparisonRate != null) FinanceLines.basis(p.comparisonBasis) else "") + p.commissionNote.orEmpty()
        if (small.isNotEmpty()) Text(small, style = T.small)
    }
}

/** A page's "Important information": its lines, small. */
@Composable
private fun Important(title: String, lines: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HorizontalDivider(color = C.line)
        Text(title, style = T.title, modifier = Modifier.padding(top = 8.dp).semantics { heading() })
        lines()
    }
}

/**
 * Insurance (the website's /insurance): what's being insured (a listing's make, model and year, or what's typed), then
 * the insurers we compare, feature by feature as each publishes them, with their PDS and TMD, a quote (their own site,
 * through /go) and "Ask them to call me"; the types of cover; and the general advice warning.
 */
@Composable
fun InsuranceScreen(route: Route.Insurance, api: TyrebiterApi, shared: Shared, nav: Nav) {
    val form = viewModel(key = route.key) { PartnerForm() }
    val partners = viewModel(key = "partners:insurance") { LoadModel { api.partners().filter { it.kind == "insurance" } } }
    val lotLoad = viewModel(key = "lot-card:${route.lot}") { LoadModel { route.lot?.let { api.lot(it).bundle.lot } } }
    val list by partners.state.collectAsState()
    val lotState by lotLoad.state.collectAsState()
    val lot = (lotState as? Load.Ready)?.value
    OnRefresh {
        partners.reload()
        lotLoad.reload()
    }
    val w = shared.words.finance
    LaunchedEffect(Unit) { if (form.cover.isEmpty()) form.cover = w.covers.firstOrNull().orEmpty() }
    LaunchedEffect(lotState) { if (lotState !is Load.Loading) form.seedVehicle(lot, route.make, route.model, route.year) }
    InsuranceContent(lot, (list as? Load.Ready)?.value, list is Load.Failed || list is Load.Missing, form, w, nav, partners::reload)
}

/** Insurance as it's drawn (the screenshots draw it from the API's own partners). */
@Composable
fun InsuranceContent(lot: CardLot?, insurers: List<Partner>?, failed: Boolean, form: PartnerForm, w: FinanceWords, nav: Nav, retry: () -> Unit = {}) {
    var asking by remember { mutableStateOf<Partner?>(null) }
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(w.insurance("title"), nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = Shape.gutter, end = Shape.gutter, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(28.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(w.insurance("eyebrow"), style = T.eyebrow.copy(color = C.grapeInk))
                Text(w.insurance("heading"), style = T.d2, modifier = Modifier.semantics { heading() })
                Text(w.insurance("lede"), style = T.muted)
            }
            if (lot != null) ListingNotice(w.insurance("listingLabel"), lot, FinanceLines.insuranceListing(lot.id), nav)
            Panel {
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Field(w.insurance("make"), form.make, { form.make = it }, placeholder = w.insurance("makeHint"))
                    Field(w.insurance("model"), form.model, { form.model = it }, placeholder = w.insurance("modelHint"))
                    Field(w.insurance("year"), form.year, { form.year = digitsOnly(it) }, kind = FieldKind.Number)
                    Field(w.insurance("postcode"), form.postcode, { form.postcode = digitsOnly(it) }, kind = FieldKind.Postcode)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(w.insurance("cover"), style = T.label)
                        SelectBox(w.insurance("cover"), w.covers.map { FilterOption(it, it) }, form.cover) { form.cover = it }
                    }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(w.insurance("compare"), style = T.d3, modifier = Modifier.semantics { heading() })
                when {
                    insurers == null && failed -> CantReach(retry)
                    insurers == null -> Loading()
                    insurers.isEmpty() -> Empty(w.insurance("empty"), w.insurance("emptySub"))
                    else -> insurers.forEach { p -> Insurer(p, lot, form, w, nav) { asking = p } }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(w.insurance("typesTitle"), style = T.d3, modifier = Modifier.semantics { heading() })
                Column {
                    w.types.forEachIndexed { i, t ->
                        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(t.firstOrNull().orEmpty(), style = T.strong)
                            Text(t.lastOrNull().orEmpty(), style = T.muted)
                        }
                        if (i < w.types.size - 1) HorizontalDivider(color = C.line)
                    }
                }
            }
            Important(w.insurance("importantTitle")) {
                Text(w.referrer["insurance"].orEmpty(), style = T.small)
                Text(w.insurance("important"), style = T.small)
            }
        }
    }
    asking?.let { p ->
        val details = buildMap {
            put("cover", JsonPrimitive(form.cover))
            if (form.year.isNotEmpty()) put("vehicle", JsonPrimitive("${form.year} ${form.make} ${form.model}".trim()))
        }
        LeadDialog(
            p, "insurance", lot?.id, JsonObject(details), FinanceLines.insuranceFor(lot?.let { it.id to it.title }, form.year, form.make, form.model),
            needPostcode = true, w = w, nav = nav,
        ) { asking = null }
    }
}

@Composable
private fun Insurer(p: Partner, lot: CardLot?, form: PartnerForm, w: FinanceWords, nav: Nav, ask: () -> Unit) {
    val context = LocalContext.current
    PartnerCard {
        PartnerHead(p, w.insurance("sponsored"))
        Column {
            w.features.forEachIndexed { i, f ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 9.dp).semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top,
                ) {
                    Text(f.label, style = T.muted, modifier = Modifier.weight(1f))
                    Text(FinanceLines.feature(p.features[f.key], f.key, w), style = T.strong.copy(fontSize = 15.sp), textAlign = androidx.compose.ui.text.style.TextAlign.End, modifier = Modifier.weight(1f))
                }
                if (i < w.features.size - 1) HorizontalDivider(color = C.line)
            }
        }
        PartnerActions(
            p, w.insurance("quote"), w.insurance("call"),
            { FinanceLines.insuranceLink(p.slug, form.make, form.model, form.year, form.postcode, lot?.id) }, nav, ask,
        )
        // the insurer's PDS and TMD (their own documents, in the browser), then what we may receive from them
        val pds = p.pdsUrl?.takeIf { it.isNotEmpty() }
        val tmd = p.tmdUrl?.takeIf { it.isNotEmpty() }
        Text(
            buildAnnotatedString {
                val style = TextLinkStyles(SpanStyle(color = C.blue, fontWeight = FontWeight.Bold))
                if (pds != null) withLink(LinkAnnotation.Clickable("pds", style) { Browser.open(context, pds) }) { append(w.insurance("pds")) }
                if (pds != null && tmd != null) append(" · ")
                if (tmd != null) withLink(LinkAnnotation.Clickable("tmd", style) { Browser.open(context, tmd) }) { append(w.insurance("tmd")) }
                if (pds != null || tmd != null) append(". ")
                append(p.commissionNote.orEmpty())
            },
            style = T.small,
        )
    }
}

/**
 * "Ask them to call me" (the website's LeadForm): a signed-in member with a verified mobile agrees, in so many words, to
 * us passing their verified details to one named partner (POST /api/leads: the API sends their own verified name, mobile
 * and email, never what the app says, and keeps the consent's exact words). Signed out: sign in or join first; details
 * or mobile still to do: finish joining first.
 */
@Composable
fun LeadDialog(
    partner: Partner, kind: String, lotId: Long?, details: JsonObject, about: String?, needPostcode: Boolean = false,
    w: FinanceWords, nav: Nav, close: () -> Unit,
) {
    val member = LocalMember.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lead = w.lead
    var ready by remember { mutableStateOf(false) }
    var postcode by remember { mutableStateOf("") }
    var agree by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var ref by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        member.load()
        if (postcode.isEmpty()) postcode = digitsOnly(member.profile?.postcode.orEmpty())
        ready = true
    }
    val missing = member.me?.missing.orEmpty()
    SheetDialog(if (ref != null) lead["sentTitle"].orEmpty() else FinanceLines.leadTitle(kind, partner.name), close) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            val done = ref
            when {
                !ready -> Loading()
                !member.signedIn -> {
                    Text(lead["signIn"].orEmpty(), style = T.body.copy(color = C.ink2))
                    PillButton(lead["signInButton"].orEmpty(), { close(); nav.signIn(null) }, Modifier.fillMaxWidth())
                    PillButton(lead["joinButton"].orEmpty(), { close(); nav.go(Route.Join(1)) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                    if (partner.referralUrl != null) Text(FinanceLines.leadDirect(partner.name), style = T.small)
                }
                2 in missing || 3 in missing -> {
                    Text(FinanceLines.leadMobile(partner.name), style = T.body.copy(color = C.ink2))
                    PillButton(lead["continueButton"].orEmpty(), { close(); nav.go(Route.Join(missing.firstOrNull() ?: 2)) }, Modifier.fillMaxWidth())
                    if (partner.referralUrl != null) Text(FinanceLines.leadDirect(partner.name), style = T.small)
                }
                done != null -> {
                    SelectionContainer {
                        Text(
                            buildAnnotatedString {
                                append("${FinanceLines.leadSent(partner.name, kind)} ${lead["reference"].orEmpty()} ")
                                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(done) }
                                append(". ${lead["emailed"].orEmpty()}")
                            },
                            style = T.body,
                        )
                    }
                    PillButton(lead["done"].orEmpty(), close, Modifier.fillMaxWidth())
                }
                else -> {
                    val profile = member.profile
                    if (!about.isNullOrEmpty()) {
                        Filled(C.sun, Modifier.fillMaxWidth(), round = 16.dp, pad = PaddingValues(14.dp)) {
                            Text(
                                buildAnnotatedString {
                                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("${lead["about"].orEmpty()} ") }
                                    append(about)
                                },
                                style = T.muted.copy(color = C.ink),
                            )
                        }
                    }
                    Column {
                        LeadRow(lead["name"].orEmpty(), listOfNotNull(profile?.firstName, profile?.lastName).filter { it.isNotEmpty() }.joinToString(" "))
                        LeadRow(lead["mobileLabel"].orEmpty(), profile?.mobile.orEmpty())
                        LeadRow(lead["email"].orEmpty(), member.me?.user?.email.orEmpty(), last = true)
                    }
                    Field(FinanceLines.leadPostcode(kind, needPostcode), postcode, { postcode = digitsOnly(it) }, kind = FieldKind.Postcode)
                    TickRow(agree, { agree = it }, androidx.compose.ui.text.AnnotatedString(FinanceLines.consent(partner, !about.isNullOrEmpty() || lotId != null, w.kindNoun)))
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        TextLink(lead["ourPrivacy"].orEmpty(), { nav.web("/privacy") })
                        partner.privacyUrl?.takeIf { it.isNotEmpty() }?.let { u -> TextLink(FinanceLines.theirPrivacy(partner.name), { Browser.open(context, u) }) }
                    }
                    error?.let { Notice(it) }
                    PillButton(if (busy) lead["sending"].orEmpty() else FinanceLines.leadSend(kind), {
                        val pc = postcode.trim()
                        when {
                            (needPostcode || pc.isNotEmpty()) && !FinanceLines.isPostcode(pc) -> error = lead["badPostcode"]
                            !agree -> error = lead["tick"]
                            else -> scope.launch {
                                busy = true
                                error = null
                                val sent = if (!about.isNullOrEmpty() && lotId == null) JsonObject(details + ("vehicle" to JsonPrimitive(about))) else details
                                try {
                                    ref = member.api.sendLead(partner.id, kind, lotId, pc, sent)
                                } catch (e: ApiFailure) {
                                    error = e.message.ifEmpty { lead["failed"].orEmpty() }
                                }
                                busy = false
                            }
                        }
                    }, Modifier.fillMaxWidth(), enabled = !busy)
                    Text(w.referrer[kind].orEmpty(), style = T.small)
                }
            }
        }
    }
}

@Composable
private fun LeadRow(label: String, value: String, last: Boolean = false) {
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(label, style = T.muted)
            Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) { Text(value, style = T.strong) }
        }
        if (!last) HorizontalDivider(color = C.line)
    }
}

/**
 * A listing's "Before you buy." box (the website's finbox): while it's for sale and isn't parts, what it'd cost a
 * week at the lowest advertised rate with its comparison rate and the law's warning (the API's estimate), then the way to
 * compare lenders and insurers for it. While its business shows a finance offer of its own (migration 163) that's here instead
 * of the estimate; [ask] opens a finance enquiry to the business, while it can be emailed.
 */
@Composable
fun FinanceBox(listing: Listing, w: FinanceWords, nav: Nav, modifier: Modifier = Modifier, ask: (() -> Unit)? = null) {
    val lot = listing.bundle.lot
    Filled(C.panel, modifier.fillMaxWidth(), gap = 12.dp) {
        Text(w.box["title"].orEmpty(), style = T.title, modifier = Modifier.semantics { heading() })
        val est = listing.bundle.finance
        val offer = listing.bundle.offers?.finance
        if (offer != null) {
            FinanceOfferPart(offer, ask)
        } else if (est != null) {
            EqualRow(gap = 10.dp) {
                Figure(w.box["repayments"].orEmpty(), "${money(est.weekly)} ${w.box["weekly"].orEmpty()}*")
                Figure(w.box["comparisonFrom"].orEmpty(), "${MemberWords.plain(est.comparisonRate)}% p.a.*")
            }
            Text(FinanceLines.boxNote(est, (lot.buyNowPrice ?: 0.0) != 0.0, lot.isAsking, w.warning, lot.priceType), style = T.small)
        } else {
            Text(w.box["none"].orEmpty(), style = T.muted)
        }
        PillButton(offer?.compare ?: w.box["compare"].orEmpty(), { nav.go(Route.Finance(lot.id)) }, Modifier.fillMaxWidth(), kind = if (offer != null) ButtonKind.White else ButtonKind.Dark, height = 46.dp)
        PillButton(w.box["insurance"].orEmpty(), { nav.go(Route.Insurance(lot.id)) }, Modifier.fillMaxWidth(), kind = ButtonKind.White, height = 46.dp)
    }
}

@Composable
private fun Figure(label: String, value: String) {
    Filled(C.card, Modifier.semantics(mergeDescendants = true) {}, round = 18.dp, pad = PaddingValues(horizontal = 16.dp, vertical = 14.dp), gap = 2.dp) {
        Text(label, style = T.small.copy(fontWeight = FontWeight.SemiBold))
        Spacer(Modifier.weight(1f))
        // on to a second line when it doesn't fit: how often a repayment comes is never left off
        Text(value, style = T.h.copy(fontSize = 22.sp, lineHeight = 26.sp, letterSpacing = (-0.6).sp))
    }
}
