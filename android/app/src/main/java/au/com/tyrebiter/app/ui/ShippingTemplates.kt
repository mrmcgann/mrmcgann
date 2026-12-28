package au.com.tyrebiter.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.CourierParty
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipLines
import au.com.tyrebiter.app.data.ShippingTemplate
import au.com.tyrebiter.app.data.TemplateDraft
import au.com.tyrebiter.app.data.TemplateListing
import au.com.tyrebiter.app.data.TemplateWords
import au.com.tyrebiter.app.data.deleteTemplate
import au.com.tyrebiter.app.data.saveTemplate
import au.com.tyrebiter.app.data.shippingTemplates
import au.com.tyrebiter.app.data.useTemplate
import au.com.tyrebiter.app.data.withEstimate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/**
 * Shipping templates (migrations 92 to 94), the website's page in the app: the seller's pick-up and shipping under a name,
 * how quickly they send it and how long each way takes, each with how many of their listings are on it. Kept while the
 * phone turns: the one being made or changed, the listings ticked to go on one, and how the last thing went.
 */
class TemplatesModel(private val member: MemberSession, val w: TemplateWords) : ViewModel() {
    private val api get() = member.api
    var templates by mutableStateOf<List<ShippingTemplate>?>(null)
    var failed by mutableStateOf(false)
    var editing by mutableStateOf<TemplateDraft?>(null)
    /** What a courier would cost, for what they send it in (migration 162), and what's kept of that: the screen's to say. */
    val costs = CourierCosts(member, viewModelScope)
    var sentIn: () -> JsonElement? = { null }
    /** The one asked about before it's deleted, and the one going on listings, with their open listings and the ones ticked. */
    var asking by mutableStateOf<Long?>(null)
    var using by mutableStateOf<Long?>(null)
    var listings by mutableStateOf<List<TemplateListing>?>(null)
    var ticked by mutableStateOf<Set<Long>>(emptySet())
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var said by mutableStateOf<String?>(null)

    fun name(id: Long?): String = templates.orEmpty().firstOrNull { it.id == id }?.name.orEmpty()

    suspend fun load() {
        try {
            templates = api.shippingTemplates().templates
            failed = false
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            member.words(e)
            if (templates == null) failed = true
        }
    }

    fun reload() { viewModelScope.launch { load() } }

    /** A new one, or one of theirs to change. */
    fun start(t: ShippingTemplate?) {
        said = null
        error = null
        asking = null
        using = null
        editing = if (t == null) TemplateDraft.blank(w.blank) else TemplateDraft.of(t)
        costs.start(t?.parcel)
    }

    fun change(to: (TemplateDraft) -> TemplateDraft) { editing = editing?.let(to) }

    fun cancel() {
        editing = null
        error = null
    }

    private fun act(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        said = null
        viewModelScope.launch {
            try {
                work()
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                error = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    /** The API says what's wrong with it, in the website's words; every listing on it without a bid or a sale changes too. */
    fun save() = act {
        val d = editing ?: return@act
        val r = api.saveTemplate(d, sentIn())
        templates = r.templates
        editing = null
        said = w.saved(r.changed, r.kept)
    }

    fun delete(t: ShippingTemplate) = act {
        val r = api.deleteTemplate(t.id)
        templates = r.templates
        asking = null
        if (using == t.id) using = null
        said = w.deleted(r.listings)
    }

    /** Their open listings, to tick the ones it goes on. */
    fun use(t: ShippingTemplate) {
        asking = null
        using = t.id
        ticked = emptySet()
        listings = null
        act { listings = api.shippingTemplates(listings = true).listings.orEmpty() }
    }

    fun tick(id: Long) { ticked = if (id in ticked) ticked - id else ticked + id }
    fun tickAll() { ticked = listings.orEmpty().filter { it.can }.map { it.id }.toSet() }

    fun apply(t: ShippingTemplate) = act {
        val r = api.useTemplate(t.id, ticked.toList())
        templates = r.templates
        using = null
        said = w.used(r.applied, r.kept)
    }
}

@Composable
fun ShippingTemplatesScreen(shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val model = viewModel(key = "shipping-templates") { TemplatesModel(member, shared.words.templates) }
    LaunchedEffect(model) { model.load() }
    val couriers = LocalAppConfig.current?.couriers == true
    SideEffect { model.sentIn = { model.costs.kept(couriers, shared.words.courier) } }
    // back while one's being made closes it, as Cancel does
    BackHandler(enabled = model.editing != null, onBack = model::cancel)
    ShippingTemplatesContent(model, shared, nav)
}

/** The templates as they're drawn: the one being made or changed, or every one of theirs. */
@Composable
fun ShippingTemplatesContent(model: TemplatesModel, shared: Shared, nav: Nav) {
    val w = model.w
    val draft = model.editing
    Column(Modifier.fillMaxSize().background(C.bg)) {
        if (draft == null) TopBar(w["title"], nav)
        else CompositionLocalProvider(LocalWayBack provides true) { TopBar(w["title"], nav.backTo(model::cancel)) }
        // the list and the form each keep their own place on the page
        key(draft != null) {
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                when {
                    draft != null -> Editor(model, draft, shared)
                    else -> {
                        Text(w["lede"], style = T.muted)
                        model.said?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, ok = true) }
                        if (model.asking == null && model.using == null) model.error?.let { Notice(it) }
                        val all = model.templates
                        when {
                            all != null -> Mine(model, all, shared)
                            model.failed -> CantReach({ model.failed = false; model.reload() })
                            else -> Loading()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Mine(model: TemplatesModel, all: List<ShippingTemplate>, shared: Shared) {
    val w = model.w
    if (all.isEmpty()) Empty(w["none"], "") { PillButton(w["make"], { model.start(null) }, Modifier.fillMaxWidth()) }
    else {
        if (all.size < w.limits.max) PillButton(w["make"], { model.start(null) }, Modifier.fillMaxWidth())
        Text(w["max"], style = T.small)
    }
    all.forEach { t -> TemplateBox(model, t, shared) }
}

/** One template: its name, how many listings are on it, how a listing on it reads, and what can be done with it. */
@Composable
private fun TemplateBox(model: TemplatesModel, t: ShippingTemplate, shared: Shared) {
    val w = model.w
    Filled(C.panel, Modifier.fillMaxWidth().testTag("template-${t.id}"), pad = PaddingValues(18.dp), gap = 12.dp) {
        Text(t.name, style = T.h, modifier = Modifier.semantics { heading() })
        Text(w.on(t.listings), style = T.label.copy(color = C.muted))
        TemplateReads(t, w, shared)
        when {
            model.asking == t.id -> {
                Text(w.removeAsk(t.listings), style = T.strong, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                model.error?.let { Notice(it) }
                PillButton(if (model.busy) w["removing"] else w["removeYes"], { model.delete(t) }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger, enabled = !model.busy)
                PillButton(w["keep"], { model.asking = null; model.error = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !model.busy)
            }
            model.using == t.id -> UseOn(model, t)
            else -> {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton(w["edit"], { model.start(t) }, Modifier.weight(1f), kind = ButtonKind.White, height = 46.dp)
                    PillButton(w["use"], { model.use(t) }, Modifier.weight(1.4f), kind = ButtonKind.White, height = 46.dp)
                }
                TextLink(w["remove"], { model.asking = t.id; model.using = null; model.said = null; model.error = null }, colour = C.badInk)
            }
        }
    }
}

/** How a listing on it reads, line by line, its cut-off on the seller's own clock. */
@Composable
private fun TemplateReads(t: ShippingTemplate, w: TemplateWords, shared: Shared) {
    val zone = shared.zone(LocalMember.current.profile?.state).name
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { w.lines(t, zone).forEach { Text("• $it", style = T.muted.copy(color = C.ink)) } }
}

/** Putting it on their listings: the open ones to tick, those with a bid or a sale left as they are. */
@Composable
private fun UseOn(model: TemplatesModel, t: ShippingTemplate) {
    val w = model.w
    val all = model.listings
    Text(w["useTitle", mapOf("name" to t.name)], style = T.strong)
    Text(w["useLead"], style = T.small)
    model.error?.let { Notice(it) }
    if (all == null) {
        if (model.busy) Loading()
    } else if (all.isEmpty()) {
        Text(w["noListings"], style = T.muted)
    } else {
        TextLink(w["all"], model::tickAll)
        all.forEach { l ->
            val name = l.title.ifEmpty { "#${l.id}" } + (l.stockRef?.takeIf { it.isNotEmpty() }?.let { " ($it)" } ?: "")
            val on = model.name(l.template)
            val note = when {
                !l.can -> w["cant"]
                l.template == t.id -> w["onIt"]
                on.isNotEmpty() -> w["onOther", mapOf("name" to on)]
                l.status == "draft" -> w["draft"]
                else -> null
            }
            Column {
                CheckRow(name, l.id in model.ticked, enabled = l.can) { model.tick(l.id) }
                if (note != null) Text(note, style = T.small, modifier = Modifier.padding(start = 34.dp))
            }
        }
        PillButton(w.useGo(model.ticked.size), { model.apply(t) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark, enabled = !model.busy && model.ticked.isNotEmpty())
    }
    PillButton(w["cancel"], { model.using = null; model.error = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !model.busy || all == null)
}

/**
 * Making one or changing it: its name, then pick-up and shipping as List an item asks for them, and what only a template
 * has (where each cost delivers to and how long it takes, combined shipping, the handling time and the order cut-off),
 * with how a listing on it will read.
 */
@Composable
private fun Editor(model: TemplatesModel, d: TemplateDraft, shared: Shared) {
    val w = model.w
    val sell = shared.words.sell
    val times = w.times.map { FilterOption(it.id, it.label) }
    val places = shared.words.buy.shipDests.map { FilterOption(it, ShipLines.shipDestName(it)) }
    val free = d.form.flag("ship_free")
    val me = LocalMember.current.profile
    // what a courier would cost to each state (migration 162): a template isn't anywhere, so it asks where they'd send from
    val courier: (@Composable () -> Unit)? = if (LocalAppConfig.current?.couriers != true) null else {
        {
            val home = CourierParty(suburb = me?.suburb.orEmpty(), state = me?.state.orEmpty(), postcode = me?.postcode.orEmpty())
            CourierEstimateBox(model.costs, home, template = true, shared) { options -> model.change { it.withEstimate(options, sell.shipMax) } }
        }
    }
    Text(if (d.id == null) w["make"] else "${w["edit"]}: ${model.name(d.id)}", style = T.d3, modifier = Modifier.semantics { heading() })
    Field(w["name"], d.name, { v -> model.change { it.copy(name = v.take(w.limits.name)) } }, hint = w["nameHint"])
    ShippingParts(
        d.form, sell, w, several = true,
        ShippingChanges(
            pickup = { p -> model.change { it.pick(p) } }, mode = { m -> model.change { it.mode(m) } }, rows = { r -> model.change { it.rows(r) } },
            add = { model.change { it.addRow() } }, remove = { i -> model.change { it.removeRow(i) } }, per = { p -> model.change { it.copy(form = it.form.with("ship_per", p)) } },
        ),
        courier,
    ) { i ->
        if (!free) {
            Pick(w["dest"], places, d.form.shipping.getOrNull(i)?.to.orEmpty(), w["choose"]) { to ->
                model.change { x -> x.rows(x.form.shipping.mapIndexed { j, r -> if (j == i) r.copy(to = to.ifEmpty { null }) else r }) }
            }
        }
        Pick(w[if (free) "freeTime" else "time"], times, d.times.getOrElse(i) { "" }, w["choose"]) { key -> model.change { it.time(i, key) } }
    }
    if (d.form.shipMode == "costs") {
        Text(w["combine"], style = T.label)
        CheckRow(w["combineOn"], d.combine != null) { model.change { it.copy(combine = if (it.combine == null) "0" else null) } }
        d.combine?.let { typed -> Field("${w["combineCost"]} ($)", typed, { v -> model.change { it.copy(combine = v) } }, kind = FieldKind.Decimal) }
        Text(w["combineHint"], style = T.small)
    }
    // one that ships has delivery times (migration 93): how soon it's sent, from when, and each way's own above
    if (d.ships) {
        Text(w["times"], style = T.title, modifier = Modifier.semantics { heading() })
        Text(w["timesLead"], style = T.small)
        Pick(w["handling"], w.handling.map { FilterOption(it.id, it.label) }, d.handling, w["choose"], hint = w["handlingHint"]) { key -> model.change { it.copy(handling = key) } }
        Pick(w["cutoff"], w.cutoffs.map { FilterOption(it.id, it.label) }, d.cutoff, w["choose"], hint = w["cutoffHint"]) { key -> model.change { it.copy(cutoff = key) } }
    }
    Filled(C.panel, Modifier.fillMaxWidth(), pad = PaddingValues(16.dp), gap = 8.dp) {
        Text(w["reads"], style = T.label)
        TemplateReads(d.asKept, w, shared)
    }
    model.error?.let { Notice(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    PillButton(if (model.busy) w["saving"] else w["save"], model::save, Modifier.fillMaxWidth(), enabled = !model.busy)
    PillButton(w["cancel"], model::cancel, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, enabled = !model.busy)
}
