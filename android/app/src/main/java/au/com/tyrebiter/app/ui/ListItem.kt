package au.com.tyrebiter.app.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.core.graphics.scale
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import au.com.tyrebiter.app.data.ApiFailure
import au.com.tyrebiter.app.data.Category
import au.com.tyrebiter.app.data.CategoryIdea
import au.com.tyrebiter.app.data.CourierParty
import au.com.tyrebiter.app.data.FilterOption
import au.com.tyrebiter.app.data.ListField
import au.com.tyrebiter.app.data.ListingConfirm
import au.com.tyrebiter.app.data.ListingForm
import au.com.tyrebiter.app.data.ListingPhoto
import au.com.tyrebiter.app.data.ListingStart
import au.com.tyrebiter.app.data.MemberWords
import au.com.tyrebiter.app.data.ParcelDraft
import au.com.tyrebiter.app.data.PriceWays
import au.com.tyrebiter.app.data.Profile
import au.com.tyrebiter.app.data.SellLines
import au.com.tyrebiter.app.data.SellWords
import au.com.tyrebiter.app.data.SellerBank
import au.com.tyrebiter.app.data.Shared
import au.com.tyrebiter.app.data.ShipRow
import au.com.tyrebiter.app.data.ShippingTemplate
import au.com.tyrebiter.app.data.TitleSays
import au.com.tyrebiter.app.data.VideoWords
import au.com.tyrebiter.app.data.Words
import au.com.tyrebiter.app.data.addListingPhoto
import au.com.tyrebiter.app.data.classifiedDays
import au.com.tyrebiter.app.data.confirmListing
import au.com.tyrebiter.app.data.filledFrom
import au.com.tyrebiter.app.data.filledIn
import au.com.tyrebiter.app.data.listingDraft
import au.com.tyrebiter.app.data.offerTitle
import au.com.tyrebiter.app.data.orderListingPhotos
import au.com.tyrebiter.app.data.removeListingPhoto
import au.com.tyrebiter.app.data.saveEdit
import au.com.tyrebiter.app.data.saveListing
import au.com.tyrebiter.app.data.setVideo
import au.com.tyrebiter.app.data.shippingTemplates
import au.com.tyrebiter.app.data.titleCategory
import au.com.tyrebiter.app.data.withEstimate
import coil3.compose.AsyncImage
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement

// List an item, the reference site's way, in the app (migration 52; phase 3, part 3), the iPhone app's in Kotlin: what it is
// (its title, with the categories it could go in: register section 105) and its kind, the details, photos, the price (an auction, or an asking price: migration 64), pick-up and payment, then the
// seller's promises and how it's shown, paid from the balance; it goes live straight away. Each step is saved as a draft
// as it's done and the API checks it in the website's words, so a draft can be finished here or on the website. And
// (migration 57) a change to their live listing until the first bid: every part in one place, saved together, what stays
// once it's live shown as it is. Every word is the website's (shared.json "words.sell", and "words.mine" for editing).

/** What List an item ended with: live, or paid but not live yet (and why). */
data class ListDone(val live: Boolean, val message: String)

/** A live listing's change into a higher price band: what it costs, asked before it comes off the balance or goes on a
 *  business's monthly account. */
data class EditFee(val due: Double, val text: String, val account: Boolean = false)

/** The parts of a live listing that can change, each its own tab (the website's EDIT_STEPS). */
val EDIT_STEPS = listOf("details", "photos", "price", "delivery")

/**
 * List an item's state, kept while the phone turns or the balance is topped up on the way: the draft as the website
 * keeps it, the step they're on, the seller's answers on the last step, and the calls (photos keep going up meanwhile).
 */
class ListItemModel(private val member: MemberSession, val w: SellWords) : ViewModel() {
    private val api get() = member.api
    /** Which opening of List an item this is (Route.ListItem's key): another opening starts afresh. */
    private var opened: String? = null

    var id by mutableStateOf<Long?>(null)
    var form by mutableStateOf(ListingForm())
    var photos by mutableStateOf<List<ListingPhoto>>(emptyList())
    var mediaMax by mutableIntStateOf(10)
    var confirmed by mutableStateOf(false)
    var address by mutableStateOf("")
    var addressNotes by mutableStateOf("")
    var bank by mutableStateOf(SellerBank())
    var step by mutableStateOf("category")
    var loaded by mutableStateOf(false)
    /** A listing that's already live (opened from an old link): there's nothing left to do here. */
    var listed by mutableStateOf(false)
    var busy by mutableStateOf(false)
    var problem by mutableStateOf<String?>(null)
    var done by mutableStateOf<ListDone?>(null)
    var askingDays by mutableIntStateOf(90)
    /** Photos still on their way up, and what went wrong with one. */
    var adding by mutableIntStateOf(0)
    var photoProblem by mutableStateOf<String?>(null)
    /** Its YouTube video (migration 124): its id, whether a car part's can have one, the link typed, and how it went. */
    var video by mutableStateOf<String?>(null)
    var videoStore by mutableStateOf(false)
    /** The ways its price can show (migration 164): more than one for a dealer with a package. */
    var priceWays by mutableStateOf(listOf("asking"))
    var videoText by mutableStateOf("")
    var videoBusy by mutableStateOf<String?>(null)
    var videoProblem by mutableStateOf<String?>(null)
    var videoSaid by mutableStateOf<String?>(null)
    // the last step's answers
    var memberName by mutableStateOf("")
    var acks by mutableStateOf<Set<String>>(emptySet())
    var agree by mutableStateOf(false)
    /** How it's shown and paying, once the promises are made. */
    var plan by mutableStateOf<PlanState?>(null)
    /**
     * A live listing until its first bid (migration 57): "open" to change it, "bids" or "closed" once it can't be; null
     * for a draft. What stays once it's live, and when it closes.
     */
    var editState by mutableStateOf<String?>(null)
    var locks by mutableStateOf<List<String>>(emptyList())
    var closes by mutableStateOf<String?>(null)
    var fee by mutableStateOf<EditFee?>(null)
    var saved by mutableStateOf<String?>(null)
    /**
     * What its title says (register section 105): the categories offered for it, and its year, make and model; whether the
     * whole list of categories is open (folded away once one of those is picked); and the details filled in from the
     * title, so another title can change them (never what they typed).
     */
    var says by mutableStateOf<TitleSays?>(null)
    var listOpen by mutableStateOf(true)
    var filled by mutableStateOf<Map<String, String>>(emptyMap())
    val folded: Boolean get() = !listOpen && says?.ideas.orEmpty().any { it.category == form.category }
    val typedTitle: String get() = form.text("title").trim()

    /** It had a VIN when it was opened (a stock file or dealer software gave it), so there's a place to change it (migration 157). */
    var cameWithVin by mutableStateOf(false)

    /** Their shipping templates (migration 92), and the one it's on: its pick-up and shipping, until they change either. */
    var templates by mutableStateOf<List<ShippingTemplate>>(emptyList())
    var template by mutableStateOf<Long?>(null)

    /** What a courier would cost, for what they send it in (migration 162), and what's kept of that: the screen's to say. */
    val costs = CourierCosts(member, viewModelScope)
    var sentIn: () -> JsonElement? = { null }

    val editing: Boolean get() = editState == "open"
    fun isLocked(key: String): Boolean = editing && key in locks

    val order: List<String> get() = w.steps.map { it.id }.ifEmpty { listOf("category", "details", "photos", "price", "delivery", "confirm") }
    val at: Int get() = order.indexOf(step).coerceAtLeast(0)
    fun parts(shared: Shared): Boolean = shared.category(form.category)?.parts == true
    fun asking(shared: Shared): Boolean = form.text("sale") == "classified" && !parts(shared)
    /** Buy Now only (migration 89): parts and accessories, one or several the same. */
    fun buyOnly(shared: Shared): Boolean = form.text("sale") == "buynow" && parts(shared)

    /** Opens this opening of List an item, once: a draft of theirs, or the website's blank form with where they live. */
    fun open(key: String, draftId: Long?, profile: Profile?, start: String = "") {
        if (opened == key) return
        opened = key
        reset(profile)
        viewModelScope.launch { askingDays = api.classifiedDays() }
        if (draftId == null) {
            // one from Value my car starts with its details filled in (migration 161): typed text like any other
            ListingStart.from(start)?.let { s ->
                form = listOf("title" to s.title, "make" to s.make, "model" to s.model, "variant" to s.variant, "year" to s.year, "odometer" to s.odometer)
                    .fold(form) { f, (k, v) -> f.with(k, v) }
            }
            loaded = true
            return
        }
        loaded = false
        viewModelScope.launch {
            try {
                val d = api.listingDraft(draftId)
                id = d.id
                form = d.form
                cameWithVin = d.form.text("vin").isNotEmpty()
                photos = d.photos
                mediaMax = d.mediaMax
                video = d.video
                videoStore = d.videoStore
                priceWays = d.priceWays
                template = d.shipTemplate
                costs.start(d.parcel)
                confirmed = d.confirmed
                address = d.address
                addressNotes = d.addressNotes
                bank = d.bank ?: SellerBank()
                editState = d.edit?.state
                locks = d.edit?.locks ?: emptyList()
                closes = d.edit?.closes
                listed = d.status != "draft" && d.edit == null
                // a live listing opens on its details (its category stays, and it's listed already)
                step = if (d.confirmed && d.edit == null) "confirm" else "details"
                if (d.confirmed && d.edit == null) plan = PlanState(member, w, d.id, viewModelScope)
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
            }
            fillAddress(profile)
            loaded = true
        }
    }

    private fun reset(profile: Profile?) {
        id = null
        form = blank(profile)
        cameWithVin = false
        photos = emptyList()
        mediaMax = 10
        video = null
        videoStore = false
        priceWays = listOf("asking")
        template = null
        costs.start(null)
        videoText = ""
        videoBusy = null
        videoProblem = null
        videoSaid = null
        confirmed = false
        address = ""
        addressNotes = ""
        bank = SellerBank()
        step = "category"
        listed = false
        busy = false
        problem = null
        done = null
        adding = 0
        photoProblem = null
        memberName = ""
        acks = emptySet()
        agree = false
        plan = null
        editState = null
        locks = emptyList()
        closes = null
        fee = null
        saved = null
        says = null
        listOpen = true
        filled = emptyMap()
        fillAddress(profile)
    }

    /** List another: the blank form again, where they live as where it is. */
    fun startAgain(profile: Profile?) {
        reset(profile)
        loaded = true
    }

    private fun blank(p: Profile?): ListingForm {
        var f = ListingForm(w.blank)
        // a private seller's new listing takes offers unless they say otherwise (migration 150), as the reference site's does
        if (p?.isBusiness != true) f = f.with("takes_offers", true)
        if (p != null) {
            p.suburb?.takeIf { it.isNotEmpty() }?.let { f = f.with("suburb", it) }
            p.state?.takeIf { it.isNotEmpty() && it in w.states }?.let { f = f.with("state", it) }
            p.postcode?.takeIf { it.isNotEmpty() }?.let { f = f.with("postcode", it) }
        }
        return f
    }

    private fun fillAddress(p: Profile?) {
        val street = p?.street
        if (address.isEmpty() && !street.isNullOrEmpty()) {
            address = listOf(street, listOfNotNull(p.suburb, p.state, p.postcode).joinToString(" ")).joinToString(", ")
        }
    }

    fun pickCategory(key: String, parts: Boolean) {
        // its kind, and whether it's new, a demonstrator or used (migration 168), are asked afresh: a vehicle starts as used
        if (form.category != key) form = form.with("kind", "").with("condition", w.fields[key]?.firstOrNull { it.key == "condition" }?.start.orEmpty())
        // a price it can't show the way it does (migration 164) goes back to the full one
        form = w.priceStep.keep(form, key).with("category", key)
        // a way of selling it doesn't have (Buy Now only is parts': migration 89) goes back to an auction
        if (w.saleKinds(parts).none { it.key == form.text("sale") }) form = form.with("sale", "auction")
        problem = null
    }

    /** One from the whole list, which stays open. */
    fun pickListed(key: String, parts: Boolean) {
        listOpen = true
        pickCategory(key, parts)
    }

    /** One its title could go in: its kind with it when the title says, and the list folds away. */
    fun pickIdea(idea: CategoryIdea, parts: Boolean) {
        pickCategory(idea.category, parts)
        if (idea.kind.isNotEmpty()) form = form.with("kind", idea.kind)
        listOpen = false
    }

    /** What the title says, a moment after they stop typing it (cancelled as they type more, so only the latest shows). */
    suspend fun titleTyped() {
        val title = typedTitle
        if (title.length < TitleSays.LEAST) {
            says = null
            return
        }
        if (says?.title == title) return
        delay(TitleSays.WAIT_MS)
        readTitle(title)
    }

    /** An answer that doesn't come changes nothing: the list of categories is right there. */
    private suspend fun readTitle(title: String) {
        try {
            says = api.titleCategory(title)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            return
        }
    }

    /**
     * Step one saved: the year, make and model its title says go in the details it leaves empty (read first, if Next was
     * tapped straight after typing).
     */
    fun saveCategory() = save("details", first = {
        val title = typedTitle
        if (title.length >= TitleSays.LEAST && says?.title != title) readTitle(title)
        says?.takeIf { it.title == title }?.let {
            val (now, from) = form.filledFrom(it, filled, w.fields[form.category].orEmpty().map { f -> f.key }.toSet())
            form = now
            filled = from
        }
    })

    /** Back a step (from the first, out of List an item). */
    fun back(out: () -> Unit) {
        problem = null
        if (at > 0) step = order[at - 1] else out()
    }

    /** On a step without saving (photos are saved as they're added). */
    fun go(next: String) {
        problem = null
        step = next
    }

    /**
     * Saves the step (a new draft the first time), after anything to do [first], checked by the API; then on to [next]
     * (none: they'll finish later).
     */
    fun save(next: String?, first: suspend () -> Unit = {}, then: () -> Unit = {}) {
        if (busy) return
        busy = true
        problem = null
        viewModelScope.launch {
            try {
                first()
                val fresh = id == null
                id = api.saveListing(id, step, form, template, sentIn())
                if (fresh) media()
                if (next != null) step = next
                then()
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    /** What a new draft can have: how many photos, whether its seller has a store on show (a part's video is a store's), and
     *  the ways its price can show. */
    private suspend fun media() {
        val draft = try {
            api.listingDraft(id ?: return)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            return
        }
        mediaMax = draft.mediaMax
        videoStore = draft.videoStore
        priceWays = draft.priceWays
    }

    /**
     * Their templates, read as the Shipping step opens and again once they're back from changing them: the one it's on may
     * have changed (it takes what's in it now), or gone (it keeps its shipping). Without them, the step's as it was. What
     * it's sent in is taken again only when that's what changed: they may have typed this one's own since.
     */
    suspend fun loadTemplates() {
        val was = templates.firstOrNull { it.id == template }
        try {
            templates = api.shippingTemplates().templates
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            return
        }
        if (template != null) useTemplate(template, sentIn = was != null && templates.firstOrNull { it.id == template }?.parcel != was.parcel)
    }

    /**
     * On one of their templates: its pick-up and shipping filled in, and what it's [sentIn] when it says (migration 162).
     * None: what's there stays, off any template.
     */
    fun useTemplate(to: Long?, sentIn: Boolean = true) {
        val t = templates.firstOrNull { it.id == to }
        template = t?.id
        if (t != null) {
            form = form.with(t)
            if (sentIn && t.parcel != null) costs.parcel = ParcelDraft.of(t.parcel)
        }
        problem = null
    }

    /** Pick-up or shipping changed here: it comes off its template. */
    fun ship(change: (ListingForm) -> ListingForm) {
        form = change(form)
        template = null
    }

    /** The photos it has room for: its photos and video together are the listing's most (migration 124). */
    val photoMax: Int get() = (mediaMax - (if (video != null) 1 else 0)).coerceAtLeast(0)

    /** The link pasted: read here first (only YouTube's), then the API asks YouTube and the database keeps it. */
    fun addVideo(words: VideoWords) {
        val lotId = id ?: return
        videoProblem = null
        videoSaid = null
        if (words.id(videoText) == null) {
            videoProblem = words["notYouTube"]
            return
        }
        saveVideo(lotId, videoText.trim(), "add")
    }

    fun removeVideo() {
        val lotId = id ?: return
        videoProblem = null
        videoSaid = null
        saveVideo(lotId, "", "remove")
    }

    private fun saveVideo(lotId: Long, link: String, doing: String) {
        if (videoBusy != null) return
        videoBusy = doing
        viewModelScope.launch {
            try {
                val d = api.setVideo(lotId, link)
                video = VideoWords.checked(d.video)
                if (video != null) videoText = ""
                videoSaid = d.said
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                videoProblem = member.words(e)
            } finally {
                videoBusy = null
            }
        }
    }

    /** Adds photos, each redrawn on the phone first (which leaves out where and when it was taken), one at a time. */
    fun addPhotos(uris: List<Uri>, redraw: (Uri) -> ByteArray?) {
        val lotId = id ?: return
        val todo = uris.take((photoMax - photos.size - adding).coerceAtLeast(0))
        if (todo.isEmpty()) return
        photoProblem = null
        adding += todo.size
        viewModelScope.launch {
            for (uri in todo) {
                val jpeg = withContext(Dispatchers.Default) { redraw(uri) }
                if (jpeg == null) {
                    photoProblem = w.list["photoUnreadable"]
                } else {
                    try {
                        photos = photos + api.addListingPhoto(lotId, jpeg)
                    } catch (c: CancellationException) {
                        throw c
                    } catch (e: Exception) {
                        photoProblem = member.words(e)
                        adding = 0
                        return@launch
                    }
                }
                adding = (adding - 1).coerceAtLeast(0)
            }
        }
    }

    fun removePhoto(p: ListingPhoto) {
        val lotId = id ?: return
        photoProblem = null
        viewModelScope.launch {
            try {
                api.removeListingPhoto(lotId, p.id)
                photos = photos.filter { it.id != p.id }
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                photoProblem = member.words(e)
            }
        }
    }

    fun makeCover(p: ListingPhoto) {
        val lotId = id ?: return
        val order = listOf(p) + photos.filter { it.id != p.id }
        photos = order.mapIndexed { i, x -> x.copy(sort = i) }
        viewModelScope.launch {
            try {
                api.orderListingPhotos(lotId, order.map { it.id })
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                photoProblem = member.words(e)
            }
        }
    }

    /** The promises, the terms, where it is and the account the buyer pays: then how it's shown. */
    fun confirm(asking: Boolean) {
        val lotId = id ?: return
        if (busy) return
        busy = true
        problem = null
        viewModelScope.launch {
            try {
                api.confirmListing(
                    lotId,
                    ListingConfirm(
                        acks.toList(), agree, address = if (asking) "" else address, addressNotes = if (asking) "" else addressNotes, bank = bank,
                        memberName = memberName,
                    ),
                )
                if (memberName.isNotEmpty()) member.load()
                confirmed = true
                plan = PlanState(member, w, lotId, viewModelScope)
            } catch (c: CancellationException) {
                throw c
            } catch (e: Exception) {
                problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    /** A part of a live listing, as a tab (nothing's saved until they save it all). */
    fun show(part: String) {
        problem = null
        step = part
    }

    /**
     * Saves a live listing's change, every part together, checked by the API in the website's words; a higher price band
     * asks to pay the difference first ([fee]), then [pay] is sent back to take it from the balance or put it on the account.
     */
    fun saveEdit(pay: Double? = null, closeLabel: (String?) -> String) {
        val lotId = id ?: return
        if (busy) return
        // agreed to on the screen: it says whether the difference comes off the balance or goes on the business's account
        val account = pay != null && fee?.account == true
        busy = true
        problem = null
        saved = null
        viewModelScope.launch {
            try {
                val d = api.saveEdit(lotId, form, template, sentIn(), pay)
                fee = null
                d.endsAt?.let { closes = it }
                saved = SellLines.saved(if (d.paid > 0) MemberWords.moneyAuto(d.paid) else null, if (d.extended && d.endsAt != null) closeLabel(d.endsAt) else null, account)
            } catch (c: CancellationException) {
                throw c
            } catch (e: ApiFailure) {
                if (e.code == "edit_fee") {
                    fee = EditFee(e.due ?: 0.0, e.message, e.account)
                } else {
                    fee = null
                    problem = member.words(e)
                }
            } catch (e: Exception) {
                fee = null
                problem = member.words(e)
            } finally {
                busy = false
            }
        }
    }

    /** Paid for: live, or why not yet. */
    fun finish(live: Boolean, message: String) {
        done = ListDone(live, message)
        viewModelScope.launch { member.load() }
    }
}

/** What the phone's photos and camera do (the screen runs them; the screenshots never press them). */
class PhotoActions(val choose: () -> Unit, val camera: (() -> Unit)?)

/** List an item: the screen runs the calls (and the photo picker and camera); [ListItemContent] only draws. */
@Composable
fun ListItemScreen(route: Route.ListItem, shared: Shared, nav: Nav) {
    val member = LocalMember.current
    val model = viewModel(key = "list-item") { ListItemModel(member, shared.words.sell) }
    val context = LocalContext.current
    val app = context.applicationContext
    LaunchedEffect(route.key) { model.open(route.key, route.id, member.profile, route.start) }
    // back on screen (from topping up, say): how it's shown is read again, with the balance as it is now
    val plan = model.plan
    LaunchedEffect(plan) { plan?.load() }
    // their shipping templates, for the Shipping step (and again once they're back from changing one)
    LaunchedEffect(model.step, model.loaded) { if (model.loaded && model.step == "delivery") model.loadTemplates() }
    // what it's sent in is kept with it while couriers are on (migration 162): for parts and gear
    val couriers = LocalAppConfig.current?.couriers == true
    SideEffect { model.sentIn = { model.costs.kept(couriers, shared.words.courier, carried = model.parts(shared)) } }
    // what its title says, as they type it on the first step (register section 105)
    LaunchedEffect(model.typedTitle, model.step, model.loaded) { if (model.loaded && model.step == "category" && !model.editing) model.titleTyped() }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(20)) { uris ->
        model.addPhotos(uris) { redrawn(app, it) }
    }
    val camera = rememberShot("shot.jpg", shared) { shot, _, ok -> if (ok) model.addPhotos(listOf(shot)) { redrawn(app, it) } }
    ListItemContent(
        model, shared, nav,
        PhotoActions(
            choose = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            camera = camera,
        ),
    )
}

/** List an item as it's drawn: the gate (details and mobile first), each step, and what happened at the end. */
@Composable
fun ListItemContent(model: ListItemModel, shared: Shared, nav: Nav, photos: PhotoActions) {
    val member = LocalMember.current
    val w = model.w
    val profile = member.profile
    val id = model.id
    val done = model.done
    Column(Modifier.fillMaxSize().background(C.bg)) {
        TopBar(if (model.editState == null) "List an item" else shared.words.mine.words["edit"], nav)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Shape.gutter, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            when {
                profile != null && (!profile.detailsDone || !profile.mobileVerified) ->
                    Empty(w.gate["detailsTitle"], w.gate["detailsSub"]) {
                        PillButton("Continue", { nav.go(Route.Join(if (profile.detailsDone) 3 else 2)) }, Modifier.fillMaxWidth())
                    }
                !model.loaded -> Loading()
                model.editState != null && !model.editing && id != null -> LockedView(model, id, model.editState ?: "closed", shared, nav, photos)
                model.editing && id != null -> EditView(model, id, shared, nav, photos)
                model.listed && id != null -> Empty(w.done["live"], "") {
                    PillButton(w.done["see"], { nav.push(Route.Listing(id)) }, Modifier.fillMaxWidth())
                }
                done != null -> DoneView(model, done, nav)
                else -> {
                    if (profile?.authenticated == false) {
                        Filled(C.panel, Modifier.fillMaxWidth(), round = Shape.field, pad = PaddingValues(14.dp), gap = 6.dp) {
                            Text(w.gate["authNote"], style = T.muted.copy(color = C.ink))
                            TextLink(w.gate["authLink"], { nav.push(Route.Balance) })
                        }
                    }
                    Progress(model)
                    when (model.step) {
                        "category" -> CategoryStep(model, shared, nav)
                        "details" -> DetailsStep(model, shared, nav)
                        "photos" -> PhotosStep(model, shared, nav, photos)
                        "price" -> PriceStep(model, shared, nav)
                        "delivery" -> DeliveryStep(model, shared, nav)
                        else -> ConfirmStep(model, shared, nav)
                    }
                }
            }
        }
    }
}

/** Where they are: the step and how far along. */
@Composable
private fun Progress(model: ListItemModel) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("${model.at + 1} of ${model.order.size} · ${model.w.step(model.step)}", style = T.label.copy(color = C.muted))
        LinearProgressIndicator(
            progress = { (model.at + 1f) / max(model.order.size, 1) },
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(50)),
            color = C.blue, trackColor = C.panel, gapSize = 0.dp, drawStopIndicator = {},
        )
    }
}

@Composable
private fun StepHead(text: String) {
    Text(text, style = T.d3, modifier = Modifier.semantics { heading() })
}

/**
 * Continue (the API checks the step as it's saved), back a step, and "Save and finish later" once there's a draft. A live
 * listing's change is saved all together instead ([EditView]).
 */
@Composable
private fun StepNav(model: ListItemModel, next: String, nav: Nav, onNext: () -> Unit) {
    val w = model.w
    if (model.editing) return
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        model.problem?.let { Notice(it) }
        PillButton(if (model.busy) w.list["saving"] else next, { if (!model.busy) onNext() }, Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextLink(if (model.at > 0) "‹ ${w.list["back"]}" else w.done["cancel"], { model.back { nav.back() } })
            Spacer(Modifier.weight(1f))
            if (model.id != null && model.at > 0) TextLink(w.done["later"], { model.save(null) { nav.back() } }, colour = C.muted)
        }
    }
}

/**
 * The categories its title could go in, the likeliest first (register section 105): one tapped sets its category, and its
 * kind when the title says; or that the title doesn't say. TalkBack says them as they come.
 */
@Composable
private fun Ideas(model: ListItemModel, shared: Shared) {
    val w = model.w
    val says = model.says ?: return
    val ideas = says.ideas.mapNotNull { x -> shared.category(x.category)?.let { x to it } }
    if (ideas.isEmpty()) {
        if (model.form.category.isEmpty()) Said(w.list["ideasNone"], T.small)
        return
    }
    Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(w.list["ideas"], style = T.label, modifier = Modifier.spoken("${w.list["ideas"]}: ${ideas.joinToString { it.second.label }}"))
        ideas.forEach { (x, c) ->
            val on = model.form.category == c.key
            val shape = RoundedCornerShape(22.dp)
            Row(
                Modifier.fillMaxWidth().clip(shape).background(C.panel).border(3.dp, if (on) C.ink else Color.Transparent, shape)
                    .selectable(selected = on, role = Role.Button) { model.pickIdea(x, c.parts) }.testTag("idea-${c.key}").padding(8.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                // a ute's own picture for a ute, not a car's
                Box(Modifier.size(104.dp, 70.dp).clip(RoundedCornerShape(16.dp)).background(backdrop(c.backdrop)).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                    CarArt(w.kindArt[x.kind] ?: c.silhouette, Modifier.fillMaxWidth())
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(c.label, style = T.strong)
                    w.kinds[c.key].orEmpty().firstOrNull { it.id == x.kind }?.let { Text(it.label, style = T.muted) }
                }
            }
        }
    }
}

/** Every category, three across on a phone and more on a tablet, so all sixteen are nearly in sight. */
@Composable
private fun CategoryGrid(categories: List<Category>, chosen: String, pick: (Category) -> Unit) {
    BoxWithConstraints {
        val across = maxOf(3, ((maxWidth + 10.dp) / 110.dp).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            categories.chunked(across).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    row.forEach { c ->
                        val on = chosen == c.key
                        Box(Modifier.weight(1f).border(3.dp, if (on) C.ink else Color.Transparent, RoundedCornerShape(22.dp)).semantics { selected = on }) {
                            CategoryTile(c.short, c.backdrop, c.silhouette, null, fills = true) { pick(c) }
                        }
                    }
                    repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/**
 * Its title first, and up to three categories it could go in (register section 105): they choose one, or pick from the
 * whole list. Nothing's picked for them: a category can't change once it's live.
 */
@Composable
private fun CategoryStep(model: ListItemModel, shared: Shared, nav: Nav) {
    val w = model.w
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        StepHead(w.list["category"])
        Field(w.list["title"], model.form.text("title"), { model.form = model.form.with("title", it) }, Modifier.testTag("list-title"), hint = w.list["whatHint"], placeholder = w.list["whatExample"])
        Ideas(model, shared)
        if (!model.folded) {
            Text(w.list["orChoose"], style = T.label, modifier = Modifier.padding(top = 4.dp))
            CategoryGrid(shared.categories, model.form.category) { c -> model.pickListed(c.key, c.parts) }
        }
        val kinds = w.kinds[model.form.category].orEmpty()
        if (kinds.isNotEmpty()) {
            Text(SellLines.kind(w.ones[model.form.category] ?: "item"), style = T.label)
            ChipWrap(kinds.map { it.id to it.label }, model.form.text("kind")) { model.form = model.form.with("kind", it) }
        }
        if (model.folded) TextLink(w.list["chooseOther"], { model.listOpen = true })
        StepNav(model, w.list["next"], nav) { model.saveCategory() }
    }
}

@Composable
private fun DetailsStep(model: ListItemModel, shared: Shared, nav: Nav) {
    val w = model.w
    val form = model.form
    val parts = model.parts(shared)
    val suggestion = SellLines.suggestTitle(form.text("year"), form.text("make"), form.text("model"), form.text("variant"), parts)
    // the title from the details, while theirs leaves some of it out
    val offered = SellLines.offerTitle(form.text("title"), form.text("year"), form.text("make"), form.text("model"), form.text("variant"), parts)
    fun set(key: String) = { v: String -> model.form = model.form.with(key, v) }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StepHead(w.list["details"])
        if (!model.editing && form.filledIn(model.filled)) Text(w.list["fromTitle"], style = T.muted)
        val kinds = w.kinds[form.category].orEmpty()
        if (model.editing && kinds.isNotEmpty()) {
            // its category stays once it's live; its kind can change until it's been live a week
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(SellLines.kindLive(shared.category(form.category)?.label.orEmpty(), w.ones[form.category] ?: "item"), style = T.label)
                ChipRow(kinds.map { it.id to it.label }, form.text("kind"), enabled = !model.isLocked("kind"), edges = true) { model.form = model.form.with("kind", it) }
                Text(if (model.isLocked("kind")) lockHint(shared, "kind") else w.list["categoryStays"], style = T.small)
            }
        }
        w.fields[form.category].orEmpty().forEach { f -> DetailField(model, f, shared) }
        // background checks (migration 157), while they're on for what it is: a registered one gives its number plate, an
        // unregistered one its VIN, which are looked up for its buyers
        val checks = shared.words.background.takeIf { LocalAppConfig.current?.background?.on == true && it.covers(form.category) }
        if (form.text("registration") == "registered") {
            Field(
                checks?.identity("plate") ?: w.list["plate"], form.text("rego_plate"), set("rego_plate"), Modifier.testTag("list-plate"),
                hint = checks?.identity("plateHint"), kind = FieldKind.Plate,
            )
            if (checks != null) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(checks.identity("plateState"), style = T.label)
                ChipRow(w.states.map { it to it }, form.text("rego_state").ifEmpty { form.text("state") }, edges = true) { model.form = model.form.with("rego_state", it) }
            }
            Field(w.list["regoExpiry"], form.text("rego_expiry"), set("rego_expiry"), placeholder = "YYYY-MM-DD")
        }
        // its VIN when it has no plate to look it up by, or when it came with one
        if (checks != null && (form.text("registration") == "unregistered" || model.cameWithVin)) {
            Field(checks.identity("vin"), form.text("vin"), set("vin"), Modifier.testTag("list-vin"), hint = checks.identity("vinHint"), kind = FieldKind.Plate)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Field(w.list["title"], form.text("title"), set("title"), hint = w.list["titleHint"], placeholder = SellLines.titleExample(w.titleExamples[form.category], suggestion))
            if (offered.isNotEmpty()) TextLink(SellLines.takeTitle(offered), { model.form = model.form.with("title", offered) })
        }
        LongField(w.list["description"], form.text("description"), set("description"), hint = w.list["descriptionHint"])
        // "Write it for me" (register section 92): Claude writes one from what's picked, for the seller to check
        DescribeBox(form, shared, nav) { model.form = model.form.with("description", it) }
        Field(w.list["suburb"], form.text("suburb"), set("suburb"), kind = FieldKind.Suburb)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(w.list["state"], style = T.label)
            ChipRow(w.states.map { it to it }, form.text("state"), enabled = !model.isLocked("state"), edges = true) { model.form = model.form.with("state", it) }
            if (model.isLocked("state")) Text(lockHint(shared, "state"), style = T.small)
        }
        Field(w.list["postcode"], form.text("postcode"), set("postcode"), kind = FieldKind.Postcode)
        Text(w.list["where"], style = T.small)
        StepNav(model, w.list["next"], nav) { model.save("photos") }
    }
}

/** What stays once it's live, in words ("The state can't change once it's live: …"). */
private fun lockHint(shared: Shared, key: String) = shared.words.mine.editLocks[key].orEmpty()

/**
 * One of a category's details: typed, or picked from its choices. Once it's been live a week, a vehicle's make, model and
 * year stay as they are (the hint says so).
 */
@Composable
private fun DetailField(model: ListItemModel, f: ListField, shared: Shared) {
    val value = model.form.text(f.key).ifEmpty { f.start }
    val locked = model.isLocked(f.key)
    if (f.input == "choice") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(f.label, style = T.label)
            // only a business has a demonstrator (migration 168)
            ChipRow(f.choices(LocalMember.current.profile?.isBusiness == true).map { it.id to it.label }, value, enabled = !locked, edges = true) {
                model.form = if (f.key == "condition") model.form.picked(it, model.w.fields[model.form.category].orEmpty()) else model.form.with(f.key, it)
                // registered after all: the VIN they'd typed is out of sight now, so it isn't kept
                if (f.key == "registration" && it == "registered" && !model.cameWithVin) model.form = model.form.with("vin", "")
            }
            if (locked) Text(lockHint(shared, f.key), style = T.small)
            else f.hints[value]?.takeIf { it.isNotEmpty() }?.let { Text(it, style = T.small, modifier = Modifier.testTag("list-${f.key}-hint")) }
        }
    } else {
        Field(
            f.label, value, { model.form = model.form.with(f.key, it) }, hint = if (locked) lockHint(shared, f.key) else f.hint.ifEmpty { null },
            kind = when (f.input) {
                "number" -> FieldKind.Number
                "decimal" -> FieldKind.Decimal
                else -> FieldKind.Text
            },
            placeholder = f.placeholder, enabled = !locked,
        )
    }
}

@Composable
private fun PhotosStep(model: ListItemModel, shared: Shared, nav: Nav, actions: PhotoActions) {
    val w = model.w
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StepHead(w.list["photos"])
        PhotosPart(model, shared, actions)
        StepNav(model, w.list["next"], nav) { model.go("price") }
    }
}

/** Its photos and its video: on the photos step, and once there's a bid or one has sold (they can still change). */
@Composable
private fun PhotosPart(model: ListItemModel, shared: Shared, actions: PhotoActions) {
    val w = model.w
    val room = (model.photoMax - model.photos.size).coerceAtLeast(0)
    // each one's said as it's added, or taken away
    val count = model.photos.size
    val was = remember { intArrayOf(count) }
    val said = remember(count) {
        val more = count > was[0]
        (if (count == was[0]) "" else if (more) "Photo $count added." else "Photo removed. ${if (count == 0) "None" else "$count"} left.").also { was[0] = count }
    }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Box {
            Text(SellLines.photosLine(model.mediaMax, w.ones[model.form.category] ?: "item", model.parts(shared)), style = T.muted)
            Aloud(said)
        }
        model.photos.chunked(3).forEachIndexed { row, three ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                three.forEachIndexed { i, p -> Thumb(model, p, row * 3 + i, Modifier.weight(1f)) }
                repeat(3 - three.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        if (model.adding > 0) Text(SellLines.adding(model.adding), style = T.strong)
        model.photoProblem?.let { Notice(it) }
        when {
            model.id == null -> Text(w.list["photosFirst"], style = T.small)
            room == 0 -> Text(if (model.video != null) shared.words.video.noRoom(model.mediaMax) else SellLines.photosMost(model.mediaMax), style = T.small)
            else -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(w.photos["choose"], actions.choose, Modifier.weight(1f), kind = ButtonKind.Blue, enabled = model.adding == 0)
                actions.camera?.let { PillButton(w.photos["camera"], it, Modifier.weight(1f), kind = ButtonKind.Soft, icon = Ico.Camera, enabled = model.adding == 0) }
            }
        }
        Text(w.list["photosPrivacy"], style = T.small)
        if (model.id != null) VideoPart(model, shared)
    }
}

/**
 * Its YouTube video (migration 124), the reference site's Photos & video: a link pasted and checked (the API asks YouTube), the
 * video then opened on YouTube or taken off. It counts as one of its photos and videos; a car part's is a store's.
 */
@Composable
private fun VideoPart(model: ListItemModel, shared: Shared) {
    val v = shared.words.video
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.testTag("li-video")) {
        Text(v["title"], style = T.h, modifier = Modifier.semantics { heading() })
        Text(v["lede"], style = T.muted)
        val id = model.video
        when {
            id != null -> Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                TextLink("▶ " + v["open"], { openVideo(context, id) }, Modifier.weight(1f))
                PillButton(if (model.videoBusy == "remove") v["removing"] else v["remove"], { model.removeVideo() }, kind = ButtonKind.Soft, enabled = model.videoBusy == null, height = 44.dp)
            }
            !VideoWords.open(model.parts(shared), model.videoStore) -> Text(v["parts"], style = T.small)
            model.photos.size >= model.mediaMax -> Text(v.noRoom(model.mediaMax), style = T.small)
            else -> {
                Field(v["field"], model.videoText, { model.videoText = it }, hint = v["hint"], kind = FieldKind.Url, placeholder = v["placeholder"])
                PillButton(
                    if (model.videoBusy == "add") v["adding"] else v["add"], { model.addVideo(v) }, Modifier.fillMaxWidth(), kind = ButtonKind.Dark,
                    enabled = model.videoText.isNotBlank() && model.videoBusy == null,
                )
                Text(v["rules"], style = T.small)
            }
        }
        model.videoProblem?.let { Notice(it) }
        model.videoSaid?.let { Notice(it, ok = true) }
    }
}


@Composable
private fun Thumb(model: ListItemModel, p: ListingPhoto, n: Int, modifier: Modifier) {
    val w = model.w
    val cover = n == 0
    val api = LocalMember.current.api
    Box(modifier.aspectRatio(1f).clip(RoundedCornerShape(14.dp)).background(C.panel)) {
        AsyncImage(model = api.address(p.url), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        Box(
            Modifier.align(Alignment.TopEnd).padding(6.dp).size(28.dp).background(C.night.copy(alpha = 0.8f), CircleShape)
                .clickable(role = Role.Button) { model.removePhoto(p) }.semantics { contentDescription = "${w.photos["remove"]} ${n + 1}" },
            contentAlignment = Alignment.Center,
        ) { Glyph(Ico.Close, size = 14.dp, color = Color.White) }
        val label = if (cover) w.list["cover"] else w.photos["makeCover"]
        Text(
            label, style = T.small.copy(color = if (cover) C.onInk else C.ink),
            modifier = Modifier.align(Alignment.BottomStart).padding(6.dp).background(if (cover) C.ink else C.card, RoundedCornerShape(50))
                .then(if (cover) Modifier else Modifier.clickable(role = Role.Button) { model.makeCover(p) }.semantics { contentDescription = "$label, photo ${n + 1}" })
                .padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

/** Its asking price, and for a dealer with a package how it shows (migration 164): in full, plus GST, or on application. */
@Composable
private fun AskingPrice(model: ListItemModel, way: String, shared: Shared, nav: Nav) {
    val step = model.w.priceStep
    val form = model.form
    val can = step.ways(form.category, model.priceWays)
    if (can.size > 1) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(step.words["title"], style = T.label)
            ChipWrap(step.kinds.filter { it.key in can }.map { it.key to it.label }, way, Modifier.testTag("list-price-ways")) { model.form = step.pick(model.form, it) }
            Text(step.kinds.firstOrNull { it.key == way }?.detail.orEmpty(), style = T.small)
            if (step.gstHint(form.category, model.priceWays)) {
                Text(step.words["gstHint"], style = T.small)
                TextLink("${step.words["gstLink"]} ›", { nav.go(Route.Details) })
            }
        }
    }
    when (way) {
        "poa" -> {
            SwitchRow(step.words["isNew"], form.text("condition") == "new") { model.form = model.form.picked(if (it) "new" else "used", model.w.fields[form.category].orEmpty()) }
            Text(step.words["isNewHint"], style = T.small)
        }
        "plus_gst" -> {
            Field(step.words["before"], form.text("price_before_gst"), { model.form = model.form.with("price_before_gst", it) }, hint = step.words["beforeHint"], kind = FieldKind.Number)
            step.shows(form.text("price_before_gst").toDoubleOrNull(), form.text("asking_price").toDoubleOrNull(), shared.words.buy)?.let { Notice(it, ok = true) }
        }
        else -> Field(model.w.list["asking"], form.text("asking_price"), { model.form = model.form.with("asking_price", it) }, hint = model.w.list["askingHint"], kind = FieldKind.Number)
    }
    if (way != "poa") SwitchRow(model.w.list["nearOffer"], form.flag("near_offer")) { model.form = model.form.with("near_offer", it) }
}

@Composable
private fun PriceStep(model: ListItemModel, shared: Shared, nav: Nav) {
    val w = model.w
    val form = model.form
    val member = LocalMember.current
    val now = LocalNow.current
    val parts = model.parts(shared)
    val asking = model.asking(shared)
    val buyOnly = model.buyOnly(shared)
    val state = form.text("state")
    val zone = shared.zone(state.ifEmpty { null })
    val days = form.text("run_days").toIntOrNull() ?: w.defaultRunDays
    val hour = form.text("end_hour").toIntOrNull() ?: w.defaultEndHour
    fun set(key: String) = { v: String -> model.form = model.form.with(key, v) }
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StepHead(if (model.editing) w.list["priceLive"] else w.list["price"])
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(w.list["saleHow"], style = T.label)
            // the ways its category sells (saleKindsFor()): parts by auction or Buy Now only, the rest by auction or an
            // asking price; how it's sold stays once it's live (migration 64)
            val kinds = w.saleKinds(parts)
            val kind = if (asking) "classified" else if (buyOnly) "buynow" else "auction"
            val locked = model.isLocked("sale")
            ChipRow(kinds.map { it.key to it.label }, kind, enabled = !locked, edges = true) { model.form = model.form.with("sale", it) }
            Text(if (locked) w.list["saleStays"] else kinds.firstOrNull { it.key == kind }?.detail.orEmpty(), style = T.small)
        }
        // how an asking price shows (migration 164)
        val way = if (asking) w.priceStep.way(form) else "asking"
        if (!model.editing && way != "poa") {
            // the price guide (register section 92): what similar listings sold for, and the price it suggests
            val sale = if (asking) "classified" else if (buyOnly) "buynow" else "auction"
            PriceGuideBox(form, model.id, sale, shared, nav) { u ->
                model.form = model.form.with(u.key, MemberWords.plain(u.amount)).let {
                    // it's the full price: one that shows plus GST has what's before it too
                    if (u.key == "asking_price") it.with("price_before_gst", MemberWords.plain(PriceWays.beforeGst(u.amount))) else it
                }
            }
        }
        if (buyOnly) {
            // Buy Now only (migration 89): its price each, and how many (the reference site's "Add a quantity to the listing")
            Field(w.list["buyOnlyPrice"], form.text("buy_now"), set("buy_now"), hint = w.list["buyOnlyHint"], kind = FieldKind.Number)
            Field(w.list["quantity"], form.text("quantity"), set("quantity"), hint = w.list[if (model.editing) "quantityHintLive" else "quantityHint"], kind = FieldKind.Number)
            if (model.editing) {
                Text(SellLines.closesLive(Words.closeLabel(model.closes, zone)), style = T.small)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(w.list["runs"], style = T.label)
                    ChipRow((w.dayChips + days).distinct().sorted().map { it to SellLines.days(it, w.defaultRunDays) }, days, edges = true) {
                        model.form = model.form.with("run_days", it.toString())
                    }
                    Text(w.list["closesAt"], style = T.label)
                    ChipRow((w.hourChips + hour).distinct().sorted().map { it to SellLines.hourLabel(it) }, hour, edges = true) {
                        model.form = model.form.with("end_hour", it.toString())
                    }
                    Text(SellLines.closesBuy(Words.closeLabel(SellLines.closeAt(now(), days, hour, zone).toString(), zone)), style = T.small)
                }
            }
        } else if (asking) {
            AskingPrice(model, way, shared, nav)
            SwitchRow(w.list["showPhone"], form.flag("show_phone")) { model.form = model.form.with("show_phone", it) }
            Text(SellLines.showPhoneHint(SellLines.phoneShown(member.profile?.mobile.orEmpty())), style = T.small)
            if (!model.editing) Text(SellLines.askingRuns(model.askingDays), style = T.small)
        } else if (model.editing) {
            Field(w.list["start"], form.text("start_price"), set("start_price"), hint = w.list["startHint"], kind = FieldKind.Number)
            Field(w.list["reserve"], form.text("reserve"), set("reserve"), hint = w.list["reserveHintLive"], kind = FieldKind.Number)
            // a Buy Now price can be changed or taken off once it's live, never added
            val locked = model.isLocked("buy_now")
            Field(
                w.list["buyNow"], form.text("buy_now"), set("buy_now"), hint = if (locked) lockHint(shared, "buy_now") else w.list["buyNowHintLive"],
                kind = FieldKind.Number, enabled = !locked,
            )
            Text(SellLines.closesLive(Words.closeLabel(model.closes, zone)), style = T.small)
        } else {
            Field(w.list["start"], form.text("start_price"), set("start_price"), hint = w.list["startHint"], kind = FieldKind.Number)
            Field(w.list["reserve"], form.text("reserve"), set("reserve"), hint = w.list["reserveHint"], kind = FieldKind.Number)
            Field(w.list["buyNow"], form.text("buy_now"), set("buy_now"), hint = w.list["buyNowHint"], kind = FieldKind.Number)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(w.list["runs"], style = T.label)
                ChipRow((w.dayChips + days).distinct().sorted().map { it to SellLines.days(it, w.defaultRunDays) }, days, edges = true) {
                    model.form = model.form.with("run_days", it.toString())
                }
                Text(w.list["closesAt"], style = T.label)
                ChipRow((w.hourChips + hour).distinct().sorted().map { it to SellLines.hourLabel(it) }, hour, edges = true) {
                    model.form = model.form.with("end_hour", it.toString())
                }
                Text(SellLines.closesLine(Words.closeLabel(SellLines.closeAt(now(), days, hour, zone).toString(), zone)), style = T.small)
            }
        }
        // buyers can make an offer (migration 150): a private seller's choice, on unless they take it off
        if (member.profile?.isBusiness != true) {
            val offers = shared.words.mine.offers
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SwitchRow(offers["take"], form.flag("takes_offers")) { model.form = model.form.with("takes_offers", it) }
                Text(if (asking || buyOnly) offers["takeHint"] else "${offers["takeHint"]} ${offers["takeAuction"]}", style = T.small)
            }
        }
        StepNav(model, w.list["next"], nav) { model.save("delivery") }
    }
}

/** A live listing, changed until the first bid (migration 57): every part in one place, each a tab, saved together. */
@Composable
private fun EditView(model: ListItemModel, id: Long, shared: Shared, nav: Nav, photos: PhotoActions) {
    val w = model.w
    val mine = shared.words.mine
    val closeLabel = { ends: String? -> Words.closeLabel(ends, shared.zone(model.form.text("state").ifEmpty { null })) }
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Text(w.page["edit"], style = T.d2, modifier = Modifier.semantics { heading() })
        Text(if (model.asking(shared)) mine.editNoteAsking else if (model.buyOnly(shared)) mine.editNoteBuy else mine.editNote, style = T.muted)
        ChipRow(EDIT_STEPS.map { it to w.step(it) }, model.step, edges = true) { model.show(it) }
        when (model.step) {
            "photos" -> PhotosStep(model, shared, nav, photos)
            "price" -> PriceStep(model, shared, nav)
            "delivery" -> DeliveryStep(model, shared, nav)
            else -> DetailsStep(model, shared, nav)
        }
        model.problem?.let { Notice(it) }
        model.fee?.let { fee ->
            Filled(C.sunSoft, Modifier.fillMaxWidth(), round = 18.dp, pad = PaddingValues(16.dp)) {
                Text(fee.text, style = T.body)
                PillButton(if (model.busy) w.list["saving"] else if (fee.account) shared.words.invoicing.edit(fee.due) else SellLines.payAndSave(fee.due), { model.saveEdit(fee.due, closeLabel) }, Modifier.fillMaxWidth(), enabled = !model.busy)
                PillButton(w.list["keepPrice"], { model.fee = null }, Modifier.fillMaxWidth(), kind = ButtonKind.White, enabled = !model.busy)
            }
        }
        model.saved?.let { saved ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Notice(saved, ok = true)
                TextLink(w.list["seeIt"], { nav.push(Route.Listing(id)) })
            }
        }
        PillButton(if (model.busy) w.list["saving"] else w.list["save"], { model.saveEdit(null, closeLabel) }, Modifier.fillMaxWidth(), enabled = !model.busy)
        PillButton(w.page["mine"].removeSuffix(" ›"), { nav.go(Route.MyListings("active")) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** It has a bid (or has closed), so it stays as bidders saw it: what they can still do, and where. */
@Composable
private fun LockedView(model: ListItemModel, id: Long, state: String, shared: Shared, nav: Nav, photos: PhotoActions? = null) {
    val w = model.w
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(w.page["yours"], style = T.d2, modifier = Modifier.semantics { heading() })
        Text(
            // a bid, one sold (Buy Now only: migration 89), or it's closed
            shared.words.mine.edit[when (state) { "bids" -> "edit_bids"; "sold" -> "edit_sold"; else -> "edit_closed" }].orEmpty(), style = T.body,
            modifier = Modifier.fillMaxWidth().background(C.sunSoft, RoundedCornerShape(18.dp)).padding(16.dp),
        )
        TextLink(w.page["seeListing"], { nav.push(Route.Listing(id)) })
        TextLink(w.page["mine"], { nav.go(Route.MyListings()) })
        // its photos and video can still change once there's a bid or one has sold (the seller terms, section 3)
        if ((state == "bids" || state == "sold") && photos != null) PhotosPart(model, shared, photos)
    }
}

/**
 * One of their shipping templates (migration 92), its pick-up and shipping filled in below; changing either takes it off.
 * And on to their templates, to make one or change one.
 */
@Composable
private fun TemplateChoice(model: ListItemModel, shared: Shared, nav: Nav) {
    val tw = shared.words.templates
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(tw["pick"], style = T.label)
        if (model.templates.isNotEmpty()) {
            val options = listOf(FilterOption("", tw["pickNone"])) + model.templates.map { FilterOption("${it.id}", it.name) }
            SelectBox(tw["pick"], options, model.template?.toString().orEmpty(), Modifier.fillMaxWidth()) { model.useTemplate(it.toLongOrNull()) }
            model.templates.firstOrNull { it.id == model.template }?.let { Text(tw["pickOn", mapOf("name" to it.name)], style = T.small) }
        }
        TextLink(tw["manage"], { nav.push(Route.ShippingTemplates) })
    }
}

@Composable
private fun DeliveryStep(model: ListItemModel, shared: Shared, nav: Nav) {
    val w = model.w
    val form = model.form
    val methods = form.list("pay_methods")
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StepHead(w.list["delivery"])
        TemplateChoice(model, shared, nav)
        // what a courier would cost to each state from where it is (migration 162), for something a courier can carry
        val courier: (@Composable () -> Unit)? = if (LocalAppConfig.current?.couriers != true || !model.parts(shared)) null else {
            {
                CourierEstimateBox(model.costs, CourierParty(suburb = form.text("suburb"), state = form.text("state"), postcode = form.text("postcode")), template = false, shared) { options ->
                    model.ship { it.withEstimate(options, w.shipMax) }
                }
            }
        }
        // a Buy Now only listing of several: each item's shipping, or the order's (the reference site's per item or per order)
        ShippingParts(
            form, w, shared.words.templates, several = model.buyOnly(shared) && (form.text("quantity").toIntOrNull() ?: 1) > 1,
            ShippingChanges(
                pickup = { p -> model.ship { it.with("pickup", p) } }, mode = { m -> model.ship { it.withShipMode(m) } }, rows = { r -> model.ship { it.withShipping(r) } },
                add = { model.ship { it.withShipping(it.shipping + ShipRow()) } }, remove = { i -> model.ship { it.withShipping(it.shipping.filterIndexed { j, _ -> j != i }) } },
                per = { p -> model.ship { it.with("ship_per", p) } },
            ),
            courier,
        )
        Text(w.list["payHow"], style = T.label)
        w.payMethods.forEach { m ->
            CheckRow(m.label, m.id in methods) { model.form = model.form.with("pay_methods", if (m.id in methods) methods - m.id else methods + m.id) }
        }
        if ("other" in methods) Field(w.list["payElse"], form.text("pay_note"), { model.form = model.form.with("pay_note", it) })
        Text(if (model.asking(shared)) w.list["payHintAsking"] else w.list["payHint"], style = T.small)
        StepNav(model, w.list["review"], nav) { model.save("confirm") }
    }
}

/**
 * The last step: a member name (if they haven't one), where it is and the account their buyer pays (an auction only:
 * with an asking price the seller gives them to the buyer they agree a sale with), who's selling (their membership,
 * migration 87: never asked here), the seller's promises and the seller terms; then how it's shown and paying.
 */
@Composable
private fun ConfirmStep(model: ListItemModel, shared: Shared, nav: Nav) {
    val w = model.w
    val member = LocalMember.current
    val plan = model.plan
    if (model.confirmed && plan != null) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            StepHead(w.done["plan"])
            Text(w.done["planLine"], style = T.muted)
            TextLink(w.done["changeDetails"], { model.go("details") })
            PlanPicker(plan, shared, nav) { live, message -> model.finish(live, message) }
        }
        return
    }
    val asking = model.asking(shared)
    val methods = model.form.list("pay_methods")
    val needsBank = !asking && methods.any { it == "bank" || it == "payid" }
    val bank = model.bank
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        StepHead(w.list["confirm"])
        if (member.me?.memberName.isNullOrEmpty()) {
            Field(w.list["memberName"], model.memberName, { model.memberName = it }, hint = w.list["memberNameHint"], kind = FieldKind.Name)
        }
        if (asking) {
            Text(w.list["askingPrivate"], style = T.muted)
        } else {
            Field(w.list["address"], model.address, { model.address = it }, hint = w.list["addressHint"], kind = FieldKind.Street)
            Field(w.list["directions"], model.addressNotes, { model.addressNotes = it }, placeholder = w.list["directionsExample"])
        }
        if (needsBank) {
            Text(w.list["account"], style = T.title)
            Field(w.list["accountName"], bank.name, { model.bank = model.bank.copy(name = it) }, kind = FieldKind.Name)
            Field(w.list["bsb"], bank.bsb, { model.bank = model.bank.copy(bsb = it) }, kind = FieldKind.Number, placeholder = "000-000")
            Field(w.list["accountNumber"], bank.account, { model.bank = model.bank.copy(account = it) }, kind = FieldKind.Number)
            if ("payid" in methods) Field(w.list["payid"], bank.payid, { model.bank = model.bank.copy(payid = it) }, placeholder = w.list["payidExample"])
            Text(w.list["accountHint"], style = T.small)
        }
        val ms = shared.words.account.membership
        if (member.profile?.isBusiness == true) {
            Text(MemberWords.sellingAsLine(member.profile?.companyName, ms), style = T.small.copy(color = C.ink2))
        } else {
            Text(ms.sellingPrivate, style = T.small.copy(color = C.ink2))
            TextLink("${ms.sellingSwitch} ›", { nav.go(Route.Details) })
        }
        Text(w.list["promises"], style = T.title)
        w.acks.forEach { a -> CheckRow(a.text, a.key in model.acks) { model.acks = if (a.key in model.acks) model.acks - a.key else model.acks + a.key } }
        val terms = w.list.list("terms")
        CheckRow(terms.joinToString(""), model.agree) { model.agree = !model.agree }
        if (terms.size == 3) TextLink(terms[1], { nav.open("/seller-agreement") })
        model.problem?.let { Notice(it) }
        PillButton(if (model.busy) w.list["saving"] else w.list["confirmGo"], { model.confirm(asking) }, Modifier.fillMaxWidth())
        TextLink("‹ ${w.list["back"]}", { model.back { nav.back() } })
    }
}

@Composable
private fun DoneView(model: ListItemModel, done: ListDone, nav: Nav) {
    val w = model.w
    val member = LocalMember.current
    val id = model.id
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(Modifier.size(72.dp).background(if (done.live) C.mint else C.sun, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(if (done.live) Ico.Check else Ico.Clock, size = 34.dp, color = C.on(if (done.live) C.mint else C.sun))
        }
        Text(if (done.live) w.done["live"] else w.done["nearly"], style = T.d2, modifier = Modifier.semantics { heading() })
        Text(done.message, style = T.body.copy(color = C.muted))
        if (done.live && id != null) PillButton(w.done["see"], { nav.push(Route.Listing(id)) }, Modifier.fillMaxWidth())
        PillButton(w.done["mine"], { nav.go(Route.MyListings()) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
        PillButton(w.done["another"], { model.startAgain(member.profile) }, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
    }
}

/** A box of longer text (a description), in the website's style. */
@Composable
fun LongField(label: String, value: String, onChange: (String) -> Unit, hint: String? = null, lines: Int = 6) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel(label)
        TextField(
            value = value, onValueChange = onChange, minLines = lines, textStyle = T.body,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            shape = RoundedCornerShape(Shape.field),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = C.soft, unfocusedContainerColor = C.soft,
                focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                cursorColor = C.blue, focusedTextColor = C.ink, unfocusedTextColor = C.ink,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = if (lines < 6) 0.dp else 170.dp).fieldEdge().called(label),
        )
        if (!hint.isNullOrEmpty()) Text(hint, style = T.small)
    }
}

/** One choice of several (pick-up, how to pay), as a row with its circle: what it costs at its end ([detail]), or a line under it. */
@Composable
fun RadioRow(label: String, on: Boolean, detail: String? = null, enabled: Boolean = true, under: String? = null, pick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.6f).background(C.soft, RoundedCornerShape(Shape.field))
            .selectable(selected = on, enabled = enabled, role = Role.RadioButton, onClick = pick).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(22.dp).border(if (on) 7.dp else 2.dp, if (on) C.blue else C.muted, CircleShape))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = T.body)
            if (!under.isNullOrEmpty()) Text(under, style = T.small)
        }
        if (!detail.isNullOrEmpty()) Text(detail, style = T.strong)
    }
}

/** A box to tick (a way to pay, a promise, an extra), as a row; quiet while it can't be changed. */
@Composable
fun CheckRow(label: String, on: Boolean, enabled: Boolean = true, toggle: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.6f).toggleable(value = on, enabled = enabled, role = Role.Checkbox, onValueChange = { toggle() }).padding(vertical = 4.dp),
        verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(22.dp).background(if (on) C.blueFill else Color.Transparent, RoundedCornerShape(6.dp)).border(2.dp, if (on) C.blueFill else C.muted, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) { if (on) Glyph(Ico.Check, size = 14.dp, color = Color.White) }
        Text(label, style = T.body, modifier = Modifier.weight(1f))
    }
}

/** A setting that's on or off (near offer, showing the mobile), with its switch. */
@Composable
fun SwitchRow(label: String, on: Boolean, change: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(value = on, role = Role.Switch, onValueChange = change).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(label, style = T.body, modifier = Modifier.weight(1f))
        Switch(checked = on, onCheckedChange = null, colors = switchColours())
    }
}

/**
 * A picture redrawn on the phone (upright, at most [side] pixels across: 2,400 for a listing, 1,568 to search with) and
 * written as a JPEG, so where and when it was taken stays behind; null if it can't be read. (Android 8's own
 * ExifInterface reads the camera's turn: the fixed one, as the app starts at Android 8.)
 */
@SuppressLint("ExifInterface")
fun redrawn(context: Context, uri: Uri, side: Int = 2400): ByteArray? = try {
    val resolver = context.contentResolver
    val bitmap: Bitmap? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
            val longest = max(info.size.width, info.size.height)
            if (longest > side) {
                val s = side.toDouble() / longest
                decoder.setTargetSize((info.size.width * s).roundToInt().coerceAtLeast(1), (info.size.height * s).roundToInt().coerceAtLeast(1))
            }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } else {
        // older phones: read it a power of two smaller, then turn it the way the camera says
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
        val raw = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
        val turn = resolver.openInputStream(uri)?.use {
            val exif = android.media.ExifInterface(it)
            when (exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL)) {
                android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } ?: 0f
        if (raw == null || turn == 0f) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(turn) }, true)
    }
    bitmap?.let { b ->
        val longest = max(b.width, b.height)
        val sized = if (longest > side) {
            val s = side.toDouble() / longest
            b.scale((b.width * s).roundToInt().coerceAtLeast(1), (b.height * s).roundToInt().coerceAtLeast(1))
        } else b
        ByteArrayOutputStream().use { out ->
            sized.compress(Bitmap.CompressFormat.JPEG, 85, out)
            out.toByteArray()
        }
    }
} catch (_: Exception) {
    null
} catch (_: OutOfMemoryError) {
    null
}
